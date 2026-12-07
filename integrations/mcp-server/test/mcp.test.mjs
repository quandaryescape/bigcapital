// End-to-end test: fake Bigcapital API <- MCP HTTP server <- official MCP client.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const KEY = 'bc_' + 'ab'.repeat(48);
const today = new Date().toISOString().slice(0, 10);
const requests = [];
let api, mcp, mcpUrl;

const routes = {
  'GET /api/organization/current': () => ({ organization_id: 'org1', is_ready: true, metadata: { name: 'Test Co', base_currency: 'USD', fiscal_year: 'january' } }),
  'GET /api/accounts': (q) =>
    q.get('only_inactive') ? { accounts: [] } : {
      accounts: [
        { id: 1, name: 'Novo Checking', account_type: 'bank', account_root_type: 'asset', account_normal: 'debit', amount: 1500, active: true },
        { id: 2, name: 'Uncategorized Expense', account_type: 'expense', account_root_type: 'expense', account_normal: 'debit', amount: 40, active: true },
        { id: 3, name: 'Office Supplies', account_type: 'expense', account_root_type: 'expense', account_normal: 'debit', amount: 10, active: true },
      ],
    },
  'GET /api/accounts/3': () => ({ id: 3, name: 'Office Supplies', account_type: 'expense' }),
  'GET /api/banking/accounts': () => [
    { id: 1, name: 'Novo Checking', account_type: 'bank', amount: 1500, uncategorized_transactions_count: 2 },
    { id: 9, name: 'Visa', account_type: 'credit-card', amount: -20 },
  ],
  'GET /api/reports/trial-balance-sheet': () => ({ data: { total: { debit: 100, credit: 100 }, accounts: [] } }),
  'GET /api/reports/general-ledger': (q) => {
    const ids = q.getAll('accounts_ids[]');
    if (ids.includes('2')) return { data: [{ id: 2, name: 'Uncategorized Expense', transactions: [{ date: today, transaction_type: 'Journal', transaction_number: 'W-1', amount: 40, note: 'Target' }] }] };
    return { data: [{ id: 1, name: 'Novo Checking', transactions: [
      { date: today, reference_type: 'Expense', reference_id: 5, debit: 0, credit: 25, note: 'Shell' },
      { date: today, reference_type: 'Expense', reference_id: 6, debit: 0, credit: 25, note: 'Shell' },
    ] }] };
  },
  'GET /api/manual-journals': () => ({ data: [{ id: 7, journal_number: 'J-7', date: '2025-01-01', created_at: `${today} 10:00:00`, amount: 900, is_published: true, description: 'Fix' }], pagination: { total: 1 } }),
  'POST /api/manual-journals': (q, body) => ({ id: 99, journal_number: body.journal_number }),
  'GET /api/bills': () => ({ data: [{ id: 1, due_amount: 120.5 }], pagination: { total: 1 } }),
  'GET /api/sale-invoices': () => ({ data: [], pagination: { total: 0 } }),
  'GET /api/audit-logs': (q) => (q.getAll('action[]').includes('deleted') ? { data: [{ created_at: today, user_name: 'Sam', subject: 'Bill', subject_id: 3, summary: 'Deleted bill' }] } : { data: [], pagination: { total: 4 } }),
  'GET /api/transactions-locking': () => ({ locking_type: 'partial', all: {}, modules: [] }),
  'GET /api/banking/uncategorized/11': () => ({ id: 11, account_id: 1, date: `${today}T00:00:00.000Z`, amount: -12.34, payee: 'Staples', description: 'STAPLES 123' }),
  'POST /api/banking/categorize': () => undefined,
  'GET /api/reports/profit-loss-sheet': () => ({
    meta: { sheet_name: 'Profit/Loss', organization_name: 'Test Co', base_currency: 'USD' },
    table: { columns: [{ key: 'name', label: 'Account' }, { key: 'total', label: 'Total' }],
      rows: [{ cells: [{ value: 'Income' }, { value: '$1,000.00' }], children: [{ cells: [{ value: 'Sales' }, { value: '$1,000.00' }] }] }] },
  }),
};

before(async () => {
  api = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : undefined;
      requests.push({ method: req.method, path: url.pathname, query: url.searchParams, body, auth: req.headers.authorization });
      if (req.headers.authorization !== `Bearer ${KEY}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ statusCode: 401, message: 'Unauthorized' }));
      }
      const handler = routes[`${req.method} ${url.pathname}`];
      if (!handler) {
        res.writeHead(404);
        return res.end(JSON.stringify({ message: `no route ${req.method} ${url.pathname}` }));
      }
      const out = handler(url.searchParams, body);
      res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json' });
      res.end(out === undefined ? '' : JSON.stringify(out));
    });
  });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  process.env.BIGCAPITAL_API_URL = `http://127.0.0.1:${api.address().port}`;
  process.env.MCP_ENABLE_WRITE_TOOLS = 'true';
  process.env.PORT = '0';
  process.env.HOST = '127.0.0.1';
  const { loadConfig } = await import('../dist/config.js');
  const { startHttpServer } = await import('../dist/http-server.js');
  mcp = startHttpServer(loadConfig());
  await new Promise((r) => (mcp.listening ? r() : mcp.once('listening', r)));
  mcpUrl = `http://127.0.0.1:${mcp.address().port}/mcp`;
});

after(() => {
  mcp?.close();
  api?.close();
});

async function connect(key = KEY) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}
const text = (result) => result.content.map((c) => c.text).join('\n');

test('rejects requests without an API key', async () => {
  const res = await fetch(mcpUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{}' });
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), /Bearer/);
});

test('rejects API keys that Bigcapital rejects', async () => {
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer bc_${'cd'.repeat(48)}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(res.status, 401);
});

test('GET /mcp is not allowed (stateless server)', async () => {
  const res = await fetch(mcpUrl, { headers: { Authorization: `Bearer ${KEY}` } });
  assert.equal(res.status, 405);
});

test('lists read, audit and write tools and the daily_audit prompt', async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  for (const name of ['get_organization', 'list_accounts', 'get_report', 'run_audit_checks', 'categorize_bank_transaction', 'create_draft_journal_entry']) {
    assert.ok(names.includes(name), `missing ${name}`);
  }
  const { prompts } = await client.listPrompts();
  assert.ok(prompts.some((p) => p.name === 'daily_audit'));
  const prompt = await client.getPrompt({ name: 'daily_audit', arguments: { lookback_days: '3' } });
  assert.match(prompt.messages[0].content.text, /last 3 day/);
  await client.close();
});

test('run_audit_checks reports the expected findings', async () => {
  const client = await connect();
  const result = JSON.parse(text(await client.callTool({ name: 'run_audit_checks', arguments: { lookback_days: 2 } })));
  assert.equal(result.status, 'needs_attention');
  const checks = result.findings.map((f) => f.check);
  for (const c of ['uncategorized_bank_transactions', 'uncategorized_accounts', 'manual_journals', 'overdue_bills', 'audit_log', 'possible_duplicates', 'transactions_locking']) {
    assert.ok(checks.includes(c), `missing finding ${c}: ${JSON.stringify(result.findings)}`);
  }
  assert.ok(result.findings.some((f) => /backdated/.test(f.message)));
  assert.equal(result.metrics.cash_position, 1500);
  assert.equal(result.skipped, undefined, JSON.stringify(result.skipped));
  assert.ok(requests.every((r) => r.auth === `Bearer ${KEY}` || r.auth?.startsWith('Bearer bc_cd')), 'API key is passed through');
  await client.close();
});

test('get_report renders tables compactly', async () => {
  const client = await connect();
  const out = text(await client.callTool({ name: 'get_report', arguments: { report: 'profit_loss', from_date: '2026-01-01', to_date: '2026-12-31' } }));
  assert.match(out, /Account \| Total/);
  assert.match(out, /\n  Sales \| \$1,000.00/);
  await client.close();
});

test('create_draft_journal_entry validates balance and always creates drafts', async () => {
  const client = await connect();
  const bad = await client.callTool({
    name: 'create_draft_journal_entry',
    arguments: { date: today, description: 'Reclass', entries: [{ account_id: 3, debit: 10 }, { account_id: 2, credit: 9.99 }] },
  });
  assert.equal(bad.isError, true);
  const good = JSON.parse(text(await client.callTool({
    name: 'create_draft_journal_entry',
    arguments: { date: today, description: 'Reclass Target purchase', entries: [{ account_id: 3, debit: 40 }, { account_id: 2, credit: 40 }] },
  })));
  assert.equal(good.status, 'draft_created');
  const post = requests.findLast((r) => r.method === 'POST' && r.path === '/api/manual-journals');
  assert.equal(post.body.publish, false);
  assert.match(post.body.journal_number, /^AI-\d{8}-[0-9A-F]{4}$/);
  assert.deepEqual(post.body.entries.map((e) => e.index), [1, 2]);
  await client.close();
});

test('categorize_bank_transaction checks direction and posts the right body', async () => {
  const client = await connect();
  const wrong = await client.callTool({ name: 'categorize_bank_transaction', arguments: { uncategorized_transaction_ids: [11], type: 'income', account_id: 3 } });
  assert.equal(wrong.isError, true);
  assert.match(text(wrong), /money out/);
  const ok = JSON.parse(text(await client.callTool({ name: 'categorize_bank_transaction', arguments: { uncategorized_transaction_ids: [11], type: 'expense', account_id: 3 } })));
  assert.equal(ok.status, 'categorized');
  const post = requests.findLast((r) => r.path === '/api/banking/categorize');
  assert.deepEqual(post.body, { uncategorized_transaction_ids: [11], transaction_type: 'OtherExpense', credit_account_id: 3, date: today, description: 'STAPLES 123' });
  await client.close();
});

test('write tools are hidden when disabled', async () => {
  const { createMcpServer } = await import('../dist/server.js');
  const { BigcapitalClient } = await import('../dist/bigcapital-client.js');
  const server = createMcpServer(new BigcapitalClient('http://unused/api', KEY), { enableWriteTools: false, maxResultChars: 1000 });
  const names = Object.keys(server._registeredTools ?? {});
  assert.ok(names.includes('run_audit_checks'));
  assert.ok(!names.includes('create_draft_journal_entry'));
  assert.ok(!names.includes('categorize_bank_transaction'));
});
