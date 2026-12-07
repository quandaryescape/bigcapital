#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { API_KEY_PATTERN, loadConfig } from './config.js';
import { BigcapitalClient } from './bigcapital-client.js';
import { startHttpServer } from './http-server.js';
import { createMcpServer } from './server.js';

const config = loadConfig();
const useStdio = process.argv.includes('--stdio') || process.env.MCP_TRANSPORT === 'stdio';

if (useStdio) {
  // Local mode: the MCP client (Claude Desktop, etc.) starts this process and
  // talks over stdin/stdout. stdout is reserved for the protocol, so log to stderr.
  if (!config.apiKey || !API_KEY_PATTERN.test(config.apiKey)) {
    console.error('BIGCAPITAL_API_KEY must be set to a Bigcapital API key (bc_...) in stdio mode.');
    process.exit(1);
  }
  const client = new BigcapitalClient(config.apiUrl, config.apiKey, config.requestTimeoutMs);
  const server = createMcpServer(client, config);
  await server.connect(new StdioServerTransport());
  console.error(`[mcp] Bigcapital MCP server running on stdio (API: ${config.apiUrl}, write tools: ${config.enableWriteTools ? 'on' : 'off'})`);
} else {
  startHttpServer(config);
}
