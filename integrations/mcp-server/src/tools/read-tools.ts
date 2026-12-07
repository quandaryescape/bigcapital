import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BigcapitalClient } from '../bigcapital-client.js';
import { compact, daysAgo, pick, today, toolResult } from '../util.js';
import { renderTable, stripFormatted } from './format.js';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/** Transaction lists: API path and the field that holds the document date. */
export const TRANSACTION_TYPES = {
  manual_journals: { path: '/manual-journals', dateField: 'date' },
  expenses: { path: '/expenses', dateField: 'payment_date' },
  sale_invoices: { path: '/sale-invoices', dateField: 'invoice_date' },
  sale_receipts: { path: '/sale-receipts', dateField: 'receipt_date' },
  payments_received: { path: '/payments-received', dateField: 'payment_date' },
  credit_notes: { path: '/credit-notes', dateField: 'credit_note_date' },
  bills: { path: '/bills', dateField: 'bill_date' },
  bill_payments: { path: '/bill-payments', dateField: 'payment_date' },
  vendor_credits: { path: '/vendor-credits', dateField: 'vendor_credit_date' },
} as const;
export type TransactionType = keyof typeof TRANSACTION_TYPES;
const transactionTypeSchema = z.enum(Object.keys(TRANSACTION_TYPES) as [TransactionType, ...TransactionType[]]);

/** Financial reports: API path, and whether it takes a single as-of date. */
const REPORTS = {
  trial_balance: { path: '/reports/trial-balance-sheet', asOf: false },
  balance_sheet: { path: '/reports/balance-sheet', asOf: false },
  profit_loss: { path: '/reports/profit-loss-sheet', asOf: false },
  cash_flow: { path: '/reports/cashflow-statement', asOf: false },
  general_ledger: { path: '/reports/general-ledger', asOf: false },
  journal: { path: '/reports/journal', asOf: false },
  ar_aging: { path: '/reports/receivable-aging-summary', asOf: true },
  ap_aging: { path: '/reports/payable-aging-summary', asOf: true },
  customer_balance_summary: { path: '/reports/customer-balance-summary', asOf: true },
  vendor_balance_summary: { path: '/reports/vendor-balance-summary', asOf: true },
  sales_by_items: { path: '/reports/sales-by-items', asOf: false },
  purchases_by_items: { path: '/reports/purchases-by-items', asOf: false },
  sales_tax_liability: { path: '/reports/sales-tax-liability-summary', asOf: false },
  inventory_valuation: { path: '/reports/inventory-valuation', asOf: false },
} as const;
type ReportName = keyof typeof REPORTS;

export function registerReadTools(server: McpServer, client: BigcapitalClient, maxChars: number) {
  server.registerTool(
    'get_organization',
    {
      title: 'Organization profile',
      description: 'Business name, base currency, fiscal year start month, timezone and date format.',
      annotations: READ_ONLY,
    },
    () =>
      toolResult(maxChars, async () => {
        const org = await client.get('/organization/current');
        return compact({
          organization_id: org.organization_id,
          is_ready: org.is_ready,
          ...pick(org.metadata ?? {}, ['name', 'base_currency', 'fiscal_year', 'timezone', 'date_format', 'industry', 'location', 'language']),
        });
      }),
  );

  server.registerTool(
    'list_accounts',
    {
      title: 'Chart of accounts',
      description:
        'All accounts with id, type and current balance (balance is positive in the account\'s normal direction: ' +
        'debit for assets/expenses, credit for liabilities/equity/income). Use the ids with the other tools.',
      inputSchema: {
        search: z.string().optional().describe('Match on account name or code.'),
        root_type: z.enum(['asset', 'liability', 'equity', 'income', 'expense']).optional(),
        account_type: z
          .string()
          .optional()
          .describe('Exact type, e.g. bank, cash, credit-card, expense, income, other-current-asset.'),
        include_inactive: z.boolean().optional().describe('Also list inactive accounts.'),
      },
      annotations: READ_ONLY,
    },
    ({ search, root_type, account_type, include_inactive }) =>
      toolResult(maxChars, async () => {
        const query = { structure: 'flat', search_keyword: search };
        const active = await client.get('/accounts', query);
        let rows: any[] = active.accounts ?? [];
        if (include_inactive) {
          const inactive = await client.get('/accounts', { ...query, only_inactive: true });
          rows = rows.concat(inactive.accounts ?? []);
        }
        if (root_type) rows = rows.filter((a) => a.account_root_type === root_type);
        if (account_type) rows = rows.filter((a) => a.account_type === account_type);
        return {
          count: rows.length,
          accounts: rows.map((a) =>
            compact({
              id: a.id,
              name: a.name,
              code: a.code,
              type: a.account_type,
              root_type: a.account_root_type,
              normal: a.account_normal,
              balance: a.amount,
              currency: a.currency_code,
              active: a.active ? undefined : false,
              parent_id: a.parent_account_id,
            }),
          ),
        };
      }),
  );

  server.registerTool(
    'get_account_activity',
    {
      title: 'Account activity (ledger)',
      description:
        'Every posting to one or more accounts in a date range, with opening/closing balance, running balance, ' +
        'transaction type/number, contact and memo. Defaults to the last 30 days.',
      inputSchema: {
        account_ids: z.array(z.number().int()).min(1).max(20),
        from_date: isoDate.optional(),
        to_date: isoDate.optional(),
      },
      annotations: READ_ONLY,
    },
    ({ account_ids, from_date, to_date }) =>
      toolResult(maxChars, async () => {
        const report = await client.get('/reports/general-ledger', {
          from_date: from_date ?? daysAgo(30),
          to_date: to_date ?? today(),
          accounts_ids: account_ids,
          none_transactions: false,
        });
        return stripFormatted({ query: pick(report.query ?? {}, ['from_date', 'to_date', 'basis']), accounts: report.data });
      }),
  );

  server.registerTool(
    'get_report',
    {
      title: 'Financial report',
      description:
        'Run a financial report and get it as a readable table. trial_balance and balance_sheet are cumulative up ' +
        'to to_date; profit_loss and cash_flow cover from_date..to_date; aging and balance summaries use as_of_date. ' +
        'Keep journal/general_ledger ranges short (they list every transaction).',
      inputSchema: {
        report: z.enum(Object.keys(REPORTS) as [ReportName, ...ReportName[]]),
        from_date: isoDate.optional().describe('Default: January 1 of the current year.'),
        to_date: isoDate.optional().describe('Default: today.'),
        as_of_date: isoDate.optional().describe('For aging/balance summaries. Default: today.'),
        basis: z.enum(['accrual', 'cash']).optional(),
        account_ids: z.array(z.number().int()).max(50).optional().describe('profit_loss, general_ledger, journal only.'),
        display_columns_by: z
          .enum(['day', 'week', 'month', 'quarter', 'year'])
          .optional()
          .describe('balance_sheet, profit_loss, cash_flow: one column per period instead of a total.'),
        hide_zero: z.boolean().optional().describe('Hide accounts with a zero balance (default true).'),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      toolResult(maxChars, async () => {
        const spec = REPORTS[args.report];
        const yearStart = `${new Date().getUTCFullYear()}-01-01`;
        const query: Record<string, any> = spec.asOf
          ? { as_date: args.as_of_date ?? today(), none_zero: args.hide_zero ?? true }
          : {
              from_date: args.from_date ?? yearStart,
              to_date: args.to_date ?? today(),
              none_zero: args.hide_zero ?? true,
            };
        if (args.basis) query.basis = args.basis;
        if (args.account_ids?.length) query.accounts_ids = args.account_ids;
        if (args.display_columns_by) {
          query.display_columns_type = 'date_periods';
          query.display_columns_by = args.display_columns_by;
        }
        const result = await client.get(spec.path, query, 'application/json+table');
        const meta = result.meta ?? {};
        return [
          `${meta.sheet_name ?? args.report} — ${meta.organization_name ?? ''} (${meta.base_currency ?? ''})`,
          `Query: ${JSON.stringify(compact(query))}`,
          '',
          result.table ? renderTable(result.table) : JSON.stringify(stripFormatted(result.data ?? result)),
        ].join('\n');
      }),
  );

  server.registerTool(
    'list_transactions',
    {
      title: 'List transactions',
      description:
        'List journals, expenses, invoices, receipts, payments, credit notes, bills, bill payments or vendor credits, ' +
        'newest first by when they were entered. Optional date range filters on the document date.',
      inputSchema: {
        type: transactionTypeSchema,
        search: z.string().optional().describe('Number, reference or amount.'),
        status: z
          .enum(['draft', 'published', 'unpaid', 'overdue', 'paid', 'partially-paid'])
          .optional()
          .describe('draft/published: journals, expenses. unpaid/overdue/paid/partially-paid: invoices, bills.'),
        from_date: isoDate.optional(),
        to_date: isoDate.optional(),
        page: z.number().int().min(1).optional(),
        page_size: z.number().int().min(1).max(100).optional().describe('Default 25.'),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      toolResult(maxChars, async () => {
        const spec = TRANSACTION_TYPES[args.type];
        const query: Record<string, any> = {
          page: args.page ?? 1,
          page_size: args.page_size ?? 25,
          search_keyword: args.search,
        };
        Object.assign(query, statusQuery(args.type, args.status));
        const result = await client.get(spec.path, query);
        let rows: any[] = result.data ?? result.sales_invoices ?? result.bills ?? [];
        if (args.from_date) rows = rows.filter((r) => String(r[spec.dateField] ?? '').slice(0, 10) >= args.from_date!);
        if (args.to_date) rows = rows.filter((r) => String(r[spec.dateField] ?? '').slice(0, 10) <= args.to_date!);
        return {
          pagination: result.pagination,
          note: args.from_date || args.to_date ? 'Date filter applied to this page only; request more pages for older entries.' : undefined,
          rows: stripFormatted(rows.map((r) => omit(r, ['attachments', 'pdf_template', 'branding_template']))),
        };
      }),
  );

  server.registerTool(
    'get_transaction',
    {
      title: 'Transaction details',
      description: 'Full details of one transaction (lines/entries, accounts, contact, status).',
      inputSchema: { type: transactionTypeSchema, id: z.number().int() },
      annotations: READ_ONLY,
    },
    ({ type, id }) => toolResult(maxChars, async () => stripFormatted(await client.get(`${TRANSACTION_TYPES[type].path}/${id}`))),
  );

  server.registerTool(
    'list_contacts',
    {
      title: 'Customers and vendors',
      description: 'Customers or vendors with their balances. view=overdue/unpaid narrows to those who owe or are owed.',
      inputSchema: {
        kind: z.enum(['customers', 'vendors']),
        search: z.string().optional(),
        view: z.enum(['overdue', 'unpaid']).optional(),
        page: z.number().int().min(1).optional(),
        page_size: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY,
    },
    ({ kind, search, view, page, page_size }) =>
      toolResult(maxChars, async () => {
        const result = await client.get(`/${kind}`, { search_keyword: search, view_slug: view, page: page ?? 1, page_size: page_size ?? 50 });
        const rows: any[] = result.data ?? result.customers ?? result.vendors ?? [];
        return {
          pagination: result.pagination,
          rows: rows.map((c) =>
            compact({
              id: c.id,
              name: c.display_name,
              company: c.company_name,
              email: c.email,
              balance: c.balance,
              currency: c.currency_code,
              active: c.active ? undefined : false,
            }),
          ),
        };
      }),
  );

  server.registerTool(
    'list_bank_accounts',
    {
      title: 'Bank, cash and credit card accounts',
      description: 'Book balance, bank-feed balance and how many bank transactions are waiting to be categorized.',
      annotations: READ_ONLY,
    },
    () =>
      toolResult(maxChars, async () => {
        const rows: any[] = await client.get('/banking/accounts');
        return rows.map((a) =>
          compact({
            id: a.id,
            name: a.name,
            code: a.code,
            type: a.account_type,
            book_balance: a.amount,
            bank_balance: a.bank_balance,
            currency: a.currency_code,
            uncategorized_count: a.uncategorized_transactions_count ?? a.uncategorized_transactions,
            bank_feed_active: a.is_feeds_active || undefined,
            last_feed_update: a.last_feeds_updated_at,
          }),
        );
      }),
  );

  server.registerTool(
    'list_uncategorized_bank_transactions',
    {
      title: 'Uncategorized bank transactions',
      description:
        'Imported bank/credit card lines that are not yet categorized, newest first. amount > 0 is money in, ' +
        '< 0 is money out. assigned_* fields are suggestions from bank rules.',
      inputSchema: {
        account_id: z.number().int().describe('Bank/cash/credit card account id (see list_bank_accounts).'),
        from_date: isoDate.optional(),
        to_date: isoDate.optional(),
        page: z.number().int().min(1).optional(),
        page_size: z.number().int().min(1).max(100).optional().describe('Default 50.'),
      },
      annotations: READ_ONLY,
    },
    ({ account_id, from_date, to_date, page, page_size }) =>
      toolResult(maxChars, async () => {
        const result = await client.get(`/banking/uncategorized/accounts/${account_id}`, {
          min_date: from_date,
          max_date: to_date,
          page: page ?? 1,
          page_size: page_size ?? 50,
        });
        return {
          pagination: result.pagination,
          rows: (result.data ?? []).map((t: any) =>
            compact({
              id: t.id,
              date: String(t.date ?? '').slice(0, 10),
              amount: t.amount,
              payee: t.payee,
              description: t.description,
              reference: t.reference_no,
              suggested_account_id: t.assigned_account_id,
              suggested_account: t.assigned_account_name,
              suggested_category: t.assigned_category,
              recognized_by_rule: t.is_recognized || undefined,
            }),
          ),
        };
      }),
  );

  server.registerTool(
    'get_audit_log',
    {
      title: 'Audit log',
      description:
        'Who created, edited, deleted, published or categorized what, newest first. Filter keys for subject: ' +
        'ManualJournal, Cashflow, Account, Bill, SaleInvoice, Expense, PaymentReceive, PaymentMade, Customer, Vendor, Item. ' +
        'Action keys: created, edited, deleted, published, categorized (call with list_filter_options=true for all).',
      inputSchema: {
        from_date: isoDate.optional().describe('Default: 7 days ago.'),
        to_date: isoDate.optional(),
        subject: z.array(z.string()).max(50).optional(),
        action: z.array(z.string()).max(20).optional(),
        user_id: z.number().int().optional(),
        page: z.number().int().min(1).optional(),
        page_size: z.number().int().min(1).max(100).optional(),
        list_filter_options: z.boolean().optional(),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      toolResult(maxChars, async () => {
        if (args.list_filter_options) return client.get('/audit-logs/filter-options');
        const result = await client.get('/audit-logs', {
          from: args.from_date ?? daysAgo(7),
          to: args.to_date,
          subject: args.subject,
          action: args.action,
          user_id: args.user_id,
          page: args.page ?? 1,
          page_size: args.page_size ?? 50,
        });
        return {
          pagination: result.pagination,
          rows: (result.data ?? []).map((r: any) =>
            compact(pick(r, ['created_at', 'user_name', 'user_email', 'action', 'subject', 'subject_id', 'summary', 'ip', 'metadata'])),
          ),
        };
      }),
  );

  server.registerTool(
    'get_transactions_locking',
    {
      title: 'Closed periods (transaction locking)',
      description: 'Whether sales, purchases and financial transactions are locked up to a date, and any unlock windows.',
      annotations: READ_ONLY,
    },
    () => toolResult(maxChars, async () => stripFormatted(await client.get('/transactions-locking'))),
  );
}

export function statusQuery(type: TransactionType, status?: string): Record<string, any> {
  if (!status) return {};
  if (type === 'sale_invoices' && status === 'overdue') {
    return { stringified_filter_roles: JSON.stringify([{ fieldKey: 'status', comparator: 'equals', value: 'overdue' }]) };
  }
  if (type === 'bill_payments' || type === 'payments_received') return {};
  return { view_slug: status };
}

function omit<T extends Record<string, any>>(obj: T, keys: string[]): T {
  const out: Record<string, any> = { ...obj };
  for (const key of keys) delete out[key];
  return out as T;
}
