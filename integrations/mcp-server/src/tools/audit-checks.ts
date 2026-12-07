import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BigcapitalClient } from '../bigcapital-client.js';
import { compact, daysAgo, today, toolResult } from '../util.js';

type Severity = 'critical' | 'warning' | 'info';
interface Finding {
  severity: Severity;
  check: string;
  message: string;
  details?: unknown;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000);
const shiftDate = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const MONEY_ACCOUNT_TYPES = new Set(['bank', 'cash', 'credit-card']);

/**
 * Deterministic daily checks. Each check is independent: if one fails (for
 * example the API key's user lacks a permission) it is listed under
 * `skipped` and the others still run.
 */
export async function runAuditChecks(client: BigcapitalClient, lookbackDays: number) {
  const to = today();
  const from = daysAgo(lookbackDays);
  const findings: Finding[] = [];
  const passed: string[] = [];
  const skipped: Array<{ check: string; reason: string }> = [];
  const metrics: Record<string, unknown> = {};
  const add = (severity: Severity, check: string, message: string, details?: unknown) =>
    findings.push(compact({ severity, check, message, details }));

  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (error) {
      skipped.push({ check: name, reason: error instanceof Error ? error.message : String(error) });
    }
  };

  let moneyAccounts: any[] = [];

  await Promise.all([
    check('trial_balance', async () => {
      const report = await client.get('/reports/trial-balance-sheet', { to_date: to });
      const total = report?.data?.total ?? {};
      const diff = round2(Number(total.debit ?? 0) - Number(total.credit ?? 0));
      if (Math.abs(diff) >= 0.01) {
        add('critical', 'trial_balance', `Trial balance is out of balance by ${diff} (debits ${total.debit}, credits ${total.credit}).`);
      } else passed.push('Trial balance: debits equal credits.');
    }),

    check('bank_accounts', async () => {
      moneyAccounts = await client.get('/banking/accounts');
      let cash = 0;
      let uncategorized = 0;
      const waiting: unknown[] = [];
      for (const a of moneyAccounts) {
        const balance = Number(a.amount ?? 0);
        const count = Number(a.uncategorized_transactions_count ?? a.uncategorized_transactions ?? 0);
        if (a.account_type === 'bank' || a.account_type === 'cash') {
          cash += balance;
          if (balance < 0) add('warning', 'bank_accounts', `${a.name} has a negative book balance (${balance}).`, { account_id: a.id });
        }
        if (a.account_type === 'credit-card' && balance < 0) {
          add('info', 'bank_accounts', `${a.name} (credit card) has a debit balance of ${-balance}: overpaid, or a payment/charge is missing.`, {
            account_id: a.id,
          });
        }
        if (a.is_feeds_active && a.bank_balance !== null && a.bank_balance !== undefined) {
          const gap = round2(Number(a.bank_balance) - balance);
          if (Math.abs(gap) >= 0.01) {
            add('info', 'bank_accounts', `${a.name}: bank feed balance differs from the books by ${gap} (often uncategorized or pending items).`, {
              account_id: a.id,
            });
          }
        }
        if (count > 0) {
          uncategorized += count;
          waiting.push({ account_id: a.id, account: a.name, count });
        }
      }
      metrics.cash_position = round2(cash);
      metrics.uncategorized_bank_transactions = uncategorized;
      if (uncategorized > 0) add('warning', 'uncategorized_bank_transactions', `${uncategorized} bank transaction(s) are waiting to be categorized.`, waiting);
      else passed.push('No uncategorized bank transactions.');
    }),

    check('uncategorized_accounts', async () => {
      const accounts: any[] = (await client.get('/accounts', { structure: 'flat' })).accounts ?? [];
      const targets = accounts.filter((a) => /uncategori[sz]ed/i.test(a.name));
      if (!targets.length) return;
      const report = await client.get('/reports/general-ledger', {
        from_date: from,
        to_date: to,
        accounts_ids: targets.map((a) => a.id),
        none_transactions: false,
      });
      const hits: any[] = [];
      for (const account of report?.data ?? []) {
        for (const t of account.transactions ?? []) {
          hits.push({ account: account.name, date: String(t.date).slice(0, 10), type: t.transaction_type, number: t.transaction_number, amount: t.amount, memo: t.note });
        }
      }
      metrics.uncategorized_account_postings = hits.length;
      if (hits.length) {
        add('warning', 'uncategorized_accounts', `${hits.length} posting(s) went to an "Uncategorized" account in the period; they need a real category.`, hits.slice(0, 20));
      } else passed.push('Nothing posted to Uncategorized Income/Expense in the period.');
    }),

    check('manual_journals', async () => {
      const result = await client.get('/manual-journals', { page: 1, page_size: 100 });
      const rows: any[] = result.data ?? [];
      const recent = rows.filter((j) => String(j.created_at ?? '').slice(0, 10) >= from);
      metrics.manual_journals_entered = recent.length;
      for (const j of recent) {
        const date = String(j.date ?? '').slice(0, 10);
        const created = String(j.created_at ?? '').slice(0, 10);
        if (date > to) add('warning', 'manual_journals', `Journal ${j.journal_number} is dated in the future (${date}).`, { id: j.id, amount: j.amount });
        else if (created && dayDiff(created, date) > 45) {
          add('warning', 'manual_journals', `Journal ${j.journal_number} was entered on ${created} but dated ${date} (backdated ${dayDiff(created, date)} days).`, {
            id: j.id,
            amount: j.amount,
            description: j.description,
          });
        }
      }
      if (recent.length) {
        add(
          'info',
          'manual_journals',
          `${recent.length} manual journal(s) were entered in the period; review that each is expected.`,
          recent.slice(0, 25).map((j) =>
            compact({ id: j.id, number: j.journal_number, date: String(j.date).slice(0, 10), amount: j.amount, description: j.description, published: !!j.is_published }),
          ),
        );
      }
      const drafts = rows.filter((j) => !j.is_published);
      if (drafts.length) add('info', 'draft_journals', `${drafts.length} draft journal(s) are waiting to be reviewed and published.`, drafts.slice(0, 25).map((j) => ({ id: j.id, number: j.journal_number })));
    }),

    check('overdue_bills', async () => {
      const result = await client.get('/bills', { view_slug: 'overdue', page: 1, page_size: 100 });
      const rows: any[] = result.data ?? [];
      const total = round2(rows.reduce((sum, b) => sum + Number(b.due_amount ?? 0), 0));
      metrics.overdue_bills = { count: result.pagination?.total ?? rows.length, amount_due: total };
      if (rows.length) add('warning', 'overdue_bills', `${result.pagination?.total ?? rows.length} vendor bill(s) are overdue (${total} due).`);
      else passed.push('No overdue vendor bills.');
    }),

    check('overdue_invoices', async () => {
      const result = await client.get('/sale-invoices', {
        page: 1,
        page_size: 100,
        stringified_filter_roles: JSON.stringify([{ fieldKey: 'status', comparator: 'equals', value: 'overdue' }]),
      });
      const rows: any[] = result.data ?? [];
      const total = round2(rows.reduce((sum, i) => sum + Number(i.due_amount ?? 0), 0));
      metrics.overdue_invoices = { count: result.pagination?.total ?? rows.length, amount_due: total };
      if (rows.length) add('warning', 'overdue_invoices', `${result.pagination?.total ?? rows.length} customer invoice(s) are overdue (${total} due).`);
      else passed.push('No overdue customer invoices.');
    }),

    check('audit_log', async () => {
      const deleted = await client.get('/audit-logs', { from, to, action: ['deleted'], page: 1, page_size: 100 });
      const rows: any[] = deleted.data ?? [];
      if (rows.length) {
        add(
          'warning',
          'audit_log',
          `${rows.length} record(s) were deleted in the period.`,
          rows.slice(0, 25).map((r) => compact({ at: r.created_at, user: r.user_name ?? r.user_email, subject: r.subject, id: r.subject_id, summary: r.summary })),
        );
      } else passed.push('No deletions in the audit log.');
      const all = await client.get('/audit-logs', { from, to, page: 1, page_size: 100 });
      const byUser: Record<string, number> = {};
      for (const r of all.data ?? []) byUser[r.user_name ?? r.user_email ?? 'unknown'] = (byUser[r.user_name ?? r.user_email ?? 'unknown'] ?? 0) + 1;
      metrics.audit_log_changes = { total: all.pagination?.total ?? (all.data ?? []).length, by_user: byUser };
    }),

    check('transactions_locking', async () => {
      const locking = await client.get('/transactions-locking');
      const entries = [locking.all, ...(locking.modules ?? [])].filter(Boolean);
      const locked = entries.filter((e: any) => e.is_enabled && e.lock_to_date);
      if (!locked.length) {
        add('info', 'transactions_locking', 'No period is locked. After reconciling a month, lock it so past figures cannot change by accident.');
      } else {
        metrics.locked_until = locked.map((e: any) => ({ module: e.module ?? 'all', lock_to_date: e.lock_to_date }));
      }
    }),
  ]);

  // Possible duplicates on bank/cash/credit card accounts (needs the account list).
  await check('possible_duplicates', async () => {
    const ids = moneyAccounts.filter((a) => MONEY_ACCOUNT_TYPES.has(a.account_type)).map((a) => a.id);
    if (!ids.length) return;
    const report = await client.get('/reports/general-ledger', {
      from_date: shiftDate(from, -3),
      to_date: to,
      accounts_ids: ids,
      none_transactions: false,
    });
    const pairs: unknown[] = [];
    for (const account of report?.data ?? []) {
      const txs: any[] = (account.transactions ?? []).filter((t: any) => Number(t.debit ?? 0) || Number(t.credit ?? 0));
      for (let i = 0; i < txs.length; i++) {
        for (let j = i + 1; j < txs.length; j++) {
          const a = txs[i];
          const b = txs[j];
          if (a.reference_type === b.reference_type && a.reference_id === b.reference_id) continue;
          if (round2(Number(a.debit ?? 0)) !== round2(Number(b.debit ?? 0)) || round2(Number(a.credit ?? 0)) !== round2(Number(b.credit ?? 0))) continue;
          if (Math.abs(dayDiff(String(a.date), String(b.date))) > 3) continue;
          if (String(a.date).slice(0, 10) < from && String(b.date).slice(0, 10) < from) continue;
          pairs.push({
            account: account.name,
            amount: Number(a.debit ?? 0) || -Number(a.credit ?? 0),
            first: compact({ date: String(a.date).slice(0, 10), type: a.transaction_type, number: a.transaction_number, memo: a.note }),
            second: compact({ date: String(b.date).slice(0, 10), type: b.transaction_type, number: b.transaction_number, memo: b.note }),
          });
        }
      }
    }
    if (pairs.length) {
      add('warning', 'possible_duplicates', `${pairs.length} pair(s) of same-amount transactions within 3 days on the same account. Check they are not duplicates.`, pairs.slice(0, 15));
    } else passed.push('No same-amount transactions within 3 days on bank or card accounts.');
  });

  const counts = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
  };
  const order: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    period: { from, to },
    status: counts.critical ? 'urgent' : counts.warning ? 'needs_attention' : 'all_clear',
    counts,
    metrics,
    findings,
    passed,
    skipped: skipped.length ? skipped : undefined,
  };
}

export function registerAuditTool(server: McpServer, client: BigcapitalClient, maxChars: number) {
  server.registerTool(
    'run_audit_checks',
    {
      title: 'Run daily audit checks',
      description:
        'Runs the standard bookkeeping checks for the last N days and returns findings by severity: trial balance, ' +
        'uncategorized bank transactions, postings to Uncategorized accounts, new/backdated/future/draft journals, ' +
        'possible duplicates, overdue bills and invoices, deletions in the audit log, and period locking. ' +
        'Start every audit with this, then investigate the findings with the other tools.',
      inputSchema: {
        lookback_days: z.number().int().min(1).max(90).optional().describe('Default 1. Use 3 on Mondays.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ lookback_days }) => toolResult(maxChars, () => runAuditChecks(client, lookback_days ?? 1)),
  );
}
