import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BigcapitalApiError, type BigcapitalClient } from '../bigcapital-client.js';
import { compact, toolResult } from '../util.js';

const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/** MCP-facing names -> Bigcapital cashflow transaction types, and money direction. */
const CATEGORIZE_TYPES = {
  expense: { api: 'OtherExpense', direction: 'out', accounts: 'expense, other-expense or cost-of-goods-sold' },
  income: { api: 'OtherIncome', direction: 'in', accounts: 'income or other-income' },
  owner_drawing: { api: 'OwnerDrawing', direction: 'out', accounts: 'equity' },
  owner_contribution: { api: 'OwnerContribution', direction: 'in', accounts: 'equity' },
  transfer_to_account: { api: 'TransferToAccount', direction: 'out', accounts: 'bank, cash or credit-card' },
  transfer_from_account: { api: 'TransferFromAccount', direction: 'in', accounts: 'bank, cash or credit-card' },
} as const;
type CategorizeType = keyof typeof CATEGORIZE_TYPES;

const cents = (n: number) => Math.round(n * 100);

/**
 * Tools that change the books. They are only registered when
 * MCP_ENABLE_WRITE_TOOLS=true, and they are deliberately narrow:
 * categorizing imported bank lines (which a human can undo in one click) and
 * creating journal entries as DRAFTS that a human must review and publish.
 * Nothing here deletes, edits or publishes existing records.
 */
export function registerWriteTools(server: McpServer, client: BigcapitalClient, maxChars: number) {
  server.registerTool(
    'categorize_bank_transaction',
    {
      title: 'Categorize bank transaction(s)',
      description:
        'Posts one or more uncategorized bank/credit-card lines (from list_uncategorized_bank_transactions) to an ' +
        'account. All selected lines must belong to the same bank account and go the same direction. ' +
        'type: expense / owner_drawing / transfer_to_account for money out; income / owner_contribution / ' +
        'transfer_from_account for money in. Only use when the right account is clear (e.g. the same payee was ' +
        'categorized the same way before). A human can undo it from the bank account screen.',
      inputSchema: {
        uncategorized_transaction_ids: z.array(z.number().int()).min(1).max(25),
        type: z.enum(Object.keys(CATEGORIZE_TYPES) as [CategorizeType, ...CategorizeType[]]),
        account_id: z.number().int().describe('The account to post to (see list_accounts).'),
        description: z.string().max(500).optional(),
        reference: z.string().max(100).optional(),
        date: isoDate.optional().describe('Defaults to the date of the first bank line.'),
      },
      annotations: WRITE,
    },
    (args) =>
      toolResult(maxChars, async () => {
        const spec = CATEGORIZE_TYPES[args.type];
        const lines = await Promise.all(args.uncategorized_transaction_ids.map((id) => client.get(`/banking/uncategorized/${id}`)));
        const already = lines.filter((l: any) => l.categorized || l.is_excluded || l.excluded_at);
        if (already.length) {
          throw new Error(`Transaction(s) ${already.map((l: any) => l.id).join(', ')} are already categorized or excluded.`);
        }
        const bankAccounts = new Set(lines.map((l: any) => l.account_id));
        if (bankAccounts.size > 1) throw new Error('All lines must come from the same bank account.');
        const total = lines.reduce((sum: number, l: any) => sum + Number(l.amount ?? 0), 0);
        const direction = total > 0 ? 'in' : 'out';
        if (direction !== spec.direction) {
          throw new Error(
            `These lines are money ${direction} (total ${total.toFixed(2)}), but type "${args.type}" is for money ${spec.direction}.`,
          );
        }
        const target = await client.get(`/accounts/${args.account_id}`);
        await client.post('/banking/categorize', {
          uncategorized_transaction_ids: args.uncategorized_transaction_ids,
          transaction_type: spec.api,
          credit_account_id: args.account_id,
          date: args.date ?? String((lines[0] as any).date).slice(0, 10),
          description: args.description ?? (lines[0] as any).description ?? undefined,
          reference_no: args.reference,
        });
        return compact({
          status: 'categorized',
          lines: lines.map((l: any) => compact({ id: l.id, date: String(l.date).slice(0, 10), amount: l.amount, payee: l.payee, description: l.description })),
          posted_to: { id: target.id, name: target.name, type: target.account_type },
          type: args.type,
          undo: 'In Bigcapital: Banking > the bank account > Categorized tab > the transaction > Uncategorize.',
        });
      }).then((result) => withAccountTypeHint(result, args.type)),
  );

  server.registerTool(
    'create_draft_journal_entry',
    {
      title: 'Create a DRAFT journal entry',
      description:
        'Creates a manual journal entry as a DRAFT for a human to review and publish. Drafts do not affect any ' +
        'balance or report until published. Use it to propose corrections (reclassifications, accruals, fixes). ' +
        'Debits must equal credits; each line has either a debit or a credit. Lines on Accounts Receivable/Payable ' +
        'need contact_id (customer/vendor).',
      inputSchema: {
        date: isoDate,
        description: z.string().min(3).max(1000).describe('Why this entry is needed; shown to the reviewer.'),
        reference: z.string().max(100).optional(),
        entries: z
          .array(
            z.object({
              account_id: z.number().int(),
              debit: z.number().positive().optional(),
              credit: z.number().positive().optional(),
              note: z.string().max(500).optional(),
              contact_id: z.number().int().optional(),
            }),
          )
          .min(2)
          .max(50),
      },
      annotations: WRITE,
    },
    (args) =>
      toolResult(maxChars, async () => {
        let debit = 0;
        let credit = 0;
        args.entries.forEach((entry, i) => {
          const hasDebit = entry.debit !== undefined;
          const hasCredit = entry.credit !== undefined;
          if (hasDebit === hasCredit) throw new Error(`Line ${i + 1} must have either a debit or a credit (not both, not neither).`);
          debit += cents(entry.debit ?? 0);
          credit += cents(entry.credit ?? 0);
        });
        if (debit !== credit) throw new Error(`Debits (${debit / 100}) and credits (${credit / 100}) must be equal.`);

        const body = {
          date: args.date,
          description: `[Draft by AI agent] ${args.description}`,
          reference: args.reference,
          publish: false,
          entries: args.entries.map((entry, i) =>
            compact({
              index: i + 1,
              account_id: entry.account_id,
              debit: entry.debit,
              credit: entry.credit,
              note: entry.note,
              contact_id: entry.contact_id,
            }),
          ),
        };
        // The API requires a journal number; give drafts a recognizable one.
        for (let attempt = 0; attempt < 3; attempt++) {
          const journalNumber = `AI-${args.date.replaceAll('-', '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
          try {
            const created = await client.post('/manual-journals', { ...body, journal_number: journalNumber });
            return {
              status: 'draft_created',
              id: created?.id,
              journal_number: created?.journal_number ?? journalNumber,
              total: debit / 100,
              next_step: 'A human must review it in Bigcapital (Accounting > Manual Journals > Draft) and publish it, or delete it.',
            };
          } catch (error) {
            const types = error instanceof BigcapitalApiError ? JSON.stringify(error.details ?? '') : '';
            if (!types.includes('journal_number_exists')) throw error;
          }
        }
        throw new Error('Could not pick a unique journal number; try again.');
      }),
  );
}

/** Adds a hint about valid target account types when Bigcapital rejects one. */
function withAccountTypeHint<T extends { isError?: boolean; content: Array<{ type: string; text?: string }> }>(result: T, type: CategorizeType): T {
  const first = result.content[0];
  if (result.isError && first?.type === 'text' && first.text?.includes('CREDIT_ACCOUNTS_HAS_INVALID_TYPE')) {
    first.text += ` For "${type}" the account must be of type ${CATEGORIZE_TYPES[type].accounts}.`;
  }
  return result;
}
