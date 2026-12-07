import { createHash } from 'node:crypto';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { API_KEY_PATTERN, McpConfig } from './config.js';
import { BigcapitalApiError, BigcapitalClient } from './bigcapital-client.js';
import { createMcpServer } from './server.js';

const MAX_BODY_BYTES = 1_000_000;
const KEY_CACHE_TTL_MS = 5 * 60_000;

/**
 * Stateless Streamable HTTP endpoint at POST /mcp.
 *
 * Every request must carry the caller's own Bigcapital API key in
 * `Authorization: Bearer bc_...`. The key is checked against Bigcapital and
 * then used for every API call made while answering that request, so the
 * caller gets exactly the permissions of the user who created the key. This
 * server stores no credentials of its own.
 */
export function startHttpServer(config: McpConfig) {
  const validKeys = new Map<string, number>();

  const isKeyValid = async (apiKey: string): Promise<boolean> => {
    const digest = createHash('sha256').update(apiKey).digest('hex');
    const expiresAt = validKeys.get(digest);
    if (expiresAt && expiresAt > Date.now()) return true;
    try {
      await new BigcapitalClient(config.apiUrl, apiKey, config.requestTimeoutMs).get('/organization/current');
    } catch (error) {
      if (error instanceof BigcapitalApiError && (error.status === 401 || error.status === 403)) {
        validKeys.delete(digest);
        return false;
      }
      throw error;
    }
    if (validKeys.size > 500) validKeys.clear();
    validKeys.set(digest, Date.now() + KEY_CACHE_TTL_MS);
    return true;
  };

  const server = createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    try {
      if (path === '/healthz' && req.method === 'GET') {
        return sendJson(res, 200, { status: 'ok' });
      }
      if (path !== '/mcp') {
        return sendJson(res, 404, { error: 'Not found. The MCP endpoint is POST /mcp.' });
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return sendRpcError(res, 405, -32000, 'Method not allowed. This server is stateless: use POST /mcp.');
      }

      const apiKey = bearerToken(req);
      if (!apiKey || !API_KEY_PATTERN.test(apiKey)) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="bigcapital-mcp"');
        return sendRpcError(
          res,
          401,
          -32001,
          'Unauthorized: send a Bigcapital API key as "Authorization: Bearer bc_...". Create one in Bigcapital under Preferences > API Keys.',
        );
      }

      let body: unknown;
      try {
        body = JSON.parse(await readBody(req));
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'too_large';
        return sendRpcError(res, tooLarge ? 413 : 400, -32700, tooLarge ? 'Request body too large.' : 'Parse error: invalid JSON.');
      }

      let valid: boolean;
      try {
        valid = await isKeyValid(apiKey);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Bigcapital is not reachable.';
        return sendRpcError(res, 502, -32002, message);
      }
      if (!valid) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="bigcapital-mcp", error="invalid_token"');
        return sendRpcError(res, 401, -32001, 'Unauthorized: Bigcapital rejected this API key (invalid, expired or revoked).');
      }

      const client = new BigcapitalClient(config.apiUrl, apiKey, config.requestTimeoutMs);
      const mcpServer = createMcpServer(client, config);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on('close', () => {
        void transport.close();
        void mcpServer.close();
      });
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      console.error('[mcp] request failed:', error instanceof Error ? error.message : error);
      if (!res.headersSent) sendRpcError(res, 500, -32603, 'Internal server error.');
    }
  });

  server.requestTimeout = 5 * 60_000;
  server.listen(config.port, config.host, () => {
    console.log(
      `[mcp] Bigcapital MCP server listening on http://${config.host}:${config.port}/mcp ` +
        `(API: ${config.apiUrl}, write tools: ${config.enableWriteTools ? 'on' : 'off'})`,
    );
  });

  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}

function bearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1];
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function sendRpcError(res: ServerResponse, status: number, code: number, message: string) {
  sendJson(res, status, { jsonrpc: '2.0', error: { code, message }, id: null });
}
