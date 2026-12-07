export interface McpConfig {
  /** Bigcapital API base URL, ending with /api. */
  apiUrl: string;
  /** API key used in stdio mode only. HTTP callers must bring their own. */
  apiKey?: string;
  /** Register the tools that change data (categorize, draft journals). */
  enableWriteTools: boolean;
  host: string;
  port: number;
  /** Timeout for each call to the Bigcapital API. */
  requestTimeoutMs: number;
  /** Tool results longer than this are cut, to protect the model's context. */
  maxResultChars: number;
}

const parseBool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
};

const parseIntOr = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  let apiUrl = (env.BIGCAPITAL_API_URL || 'http://localhost:3000/api').trim();
  apiUrl = apiUrl.replace(/\/+$/, '');
  if (!/\/api$/.test(apiUrl)) apiUrl = `${apiUrl}/api`;

  return {
    apiUrl,
    apiKey: env.BIGCAPITAL_API_KEY?.trim() || undefined,
    enableWriteTools: parseBool(env.MCP_ENABLE_WRITE_TOOLS, false),
    host: env.HOST || '0.0.0.0',
    port: parseIntOr(env.PORT, 3100),
    requestTimeoutMs: parseIntOr(env.BIGCAPITAL_TIMEOUT_MS, 60_000),
    maxResultChars: parseIntOr(env.MCP_MAX_RESULT_CHARS, 80_000),
  };
}

/** Bigcapital API keys look like `bc_` followed by 96 hex characters. */
export const API_KEY_PATTERN = /^bc_[0-9a-f]{16,256}$/i;
