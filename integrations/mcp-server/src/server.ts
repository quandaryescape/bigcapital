import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BigcapitalClient } from './bigcapital-client.js';
import type { McpConfig } from './config.js';
import { registerPrompts } from './prompts.js';
import { registerAuditTool } from './tools/audit-checks.js';
import { registerReadTools } from './tools/read-tools.js';
import { registerWriteTools } from './tools/write-tools.js';

export const SERVER_INFO = { name: 'bigcapital', version: '0.1.0' };

export function createMcpServer(client: BigcapitalClient, config: Pick<McpConfig, 'enableWriteTools' | 'maxResultChars'>) {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      'Bigcapital accounting data for one organization. Amounts are in the base currency unless a currency is shown. ' +
      'Start audits with run_audit_checks (or the daily_audit prompt). Never invent figures: report only what tools return. ' +
      (config.enableWriteTools
        ? 'Write tools are limited to categorizing bank lines and creating DRAFT journals; list every change you make.'
        : 'This connection is read-only.'),
  });
  registerReadTools(server, client, config.maxResultChars);
  registerAuditTool(server, client, config.maxResultChars);
  if (config.enableWriteTools) registerWriteTools(server, client, config.maxResultChars);
  registerPrompts(server, config.enableWriteTools);
  return server;
}
