import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export function registerPrompts(server: McpServer, writeToolsEnabled: boolean) {
  server.registerPrompt(
    'daily_audit',
    {
      title: 'Daily bookkeeping audit',
      description:
        'Checklist for an AI agent to review the books every day and report problems, with evidence, in plain language.',
      argsSchema: {
        lookback_days: z.string().optional().describe('How many days back to review (default 1; use 3 on Mondays).'),
      },
    },
    ({ lookback_days }) => {
      const days = Math.max(1, Number.parseInt(lookback_days ?? '1', 10) || 1);
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: dailyAuditInstructions(days, writeToolsEnabled),
            },
          },
        ],
      };
    },
  );
}

export function dailyAuditInstructions(days: number, writeToolsEnabled: boolean): string {
  return `You are auditing a small business's books in Bigcapital. Review the last ${days} day(s) and report.

1. Call run_audit_checks with lookback_days=${days}. It runs the standard checks and returns findings with severity.
2. Investigate every "warning" or "critical" finding with the other tools (get_account_transactions,
   list_transactions, get_transaction, get_report, get_audit_log) until you can explain it.
3. Also look for, within the period:
   - entries posted to "Uncategorized Income" / "Uncategorized Expense" that need a real category;
   - duplicate-looking transactions (same amount and payee within a few days);
   - unusually large or round-number amounts compared with the account's normal activity;
   - transactions dated in the future, on locked periods, or far in the past (backdated);
   - manual journal entries and deletions/edits in the audit log, especially by unexpected users;
   - bank/credit card balances that look wrong (negative cash, credit card in debit);
   - overdue customer invoices and vendor bills.
4. Write the report:
   - Start with a one-line status: "All clear", "Needs attention" or "Urgent".
   - Then a short list of findings, most important first. For each: what you saw, the evidence
     (date, amount, account, transaction number), why it matters, and the suggested fix.
   - End with the key numbers: cash position, uncategorized transaction count, overdue receivables/payables.
   - Plain language for a business owner, no jargon. Do not invent numbers; only report what the tools returned.
${
  writeToolsEnabled
    ? `5. Changes: only categorize bank transactions when the right account is obvious from history (same payee
   categorized the same way before), and only create DRAFT journal entries for corrections. Never guess. List
   every change you made in the report so a human can review it. When in doubt, recommend instead of acting.`
    : `5. You have read-only access: recommend fixes, do not attempt changes.`
}`;
}
