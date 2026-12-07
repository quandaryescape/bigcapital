#!/usr/bin/env node
// Import a Wave "Export accounting data" CSV into Bigcapital.
//
// Every Wave transaction becomes one published manual journal (numbered
// W-00001, W-00002... in date order, with the Wave transaction id as the
// reference), so balances and the full history match Wave exactly.
//
//   node import-wave.mjs plan   --file accounting.csv
//   node import-wave.mjs import --file accounting.csv --url https://books.example.com
//   node import-wave.mjs verify --file accounting.csv --url https://books.example.com
//
// The API key is read from the BIGCAPITAL_API_KEY environment variable (not a
// flag, so it does not end up in your shell history). See README.md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { bigcapitalAccountType, cleanName, expectedBalances, fromCents, loadWaveExport } from './wave.mjs';

const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: {
    file: { type: 'string' },
    url: { type: 'string' },
    mapping: { type: 'string', default: 'wave-account-mapping.json' },
    state: { type: 'string', default: 'wave-import-state.json' },
    rate: { type: 'string', default: '6' },
    concurrency: { type: 'string', default: '3' },
    limit: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
  },
});
const command = positionals[0];

if (!['plan', 'import', 'verify'].includes(command) || !args.file) {
  console.log(`Usage:
  node import-wave.mjs plan   --file accounting.csv [--url URL]   (writes ${args.mapping} for review)
  node import-wave.mjs import --file accounting.csv --url URL [--dry-run] [--rate 6] [--limit N]
  node import-wave.mjs verify --file accounting.csv --url URL
Set BIGCAPITAL_API_KEY to an API key created in Bigcapital (Preferences > API Keys).`);
  process.exit(command ? 1 : 0);
}

const wave = loadWaveExport(args.file);
console.log(
  `Wave export: ${wave.transactions.length} transactions, ${wave.rows.length} lines, ${wave.accounts.length} accounts, ` +
    `${wave.transactions[0]?.date} to ${wave.transactions.at(-1)?.date}`,
);

// ---------------------------------------------------------------- API client
function api() {
  const key = process.env.BIGCAPITAL_API_KEY?.trim();
  if (!args.url) fail('--url is required (your Bigcapital address, e.g. https://books.example.com).');
  if (!key || !key.startsWith('bc_')) fail('Set BIGCAPITAL_API_KEY to a Bigcapital API key (starts with bc_).');
  const base = args.url.replace(/\/+$/, '').replace(/\/api$/, '') + '/api';
  const minInterval = 1000 / Math.max(0.5, Number(args.rate) || 6);
  let nextSlot = 0;

  const call = async (method, path, body, attempt = 1) => {
    const wait = Math.max(0, nextSlot - Date.now());
    nextSlot = Math.max(Date.now(), nextSlot) + minInterval;
    if (wait) await sleep(wait);
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      if (attempt <= 5) {
        await sleep(2000 * attempt);
        return call(method, path, body, attempt + 1);
      }
      throw new Error(`${method} ${path}: ${error.message}`);
    }
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text;
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt <= 8) {
        const delay = res.status === 429 ? 15_000 : 3000 * attempt;
        console.warn(`  ${res.status} on ${method} ${path}, retrying in ${delay / 1000}s...`);
        await sleep(delay);
        return call(method, path, body, attempt + 1);
      }
    }
    if (!res.ok) {
      const error = new Error(`${method} ${path} failed with ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b) };
}

// ------------------------------------------------------------------- mapping
const normalize = (name) => cleanName(name).toLowerCase();

async function listAccounts(client) {
  // GET /accounts returns active accounts only; only_inactive=true returns the rest.
  const active = await client.get('/accounts?structure=flat');
  const inactive = await client.get('/accounts?structure=flat&only_inactive=true');
  return [...(active.accounts ?? []), ...(inactive.accounts ?? [])].map((a) => ({ id: a.id, name: a.name, type: a.account_type }));
}

async function buildPlan(client) {
  const existing = client ? await listAccounts(client) : [];
  return wave.accounts.map((account) => {
    const name = cleanName(account.waveName);
    const accountType = bigcapitalAccountType(name, account.group, account.type);
    const match = existing.find((e) => normalize(e.name) === normalize(name));
    const entry = { wave_name: account.waveName, wave_group: account.group, wave_type: account.type, name, account_type: accountType };
    if (match && match.type === accountType) return { ...entry, action: 'reuse', bigcapital_id: match.id };
    if (match) return { ...entry, name: `${name} (Wave)`, action: 'create' };
    return { ...entry, action: 'create' };
  });
}

function printPlan(plan) {
  const width = Math.max(...plan.map((p) => p.name.length));
  for (const p of [...plan].sort((a, b) => a.account_type.localeCompare(b.account_type) || a.name.localeCompare(b.name))) {
    console.log(`  ${p.action.padEnd(6)} ${p.name.padEnd(width)}  ${p.account_type.padEnd(24)} (Wave: ${p.wave_type})`);
  }
}

function loadMapping() {
  if (!existsSync(args.mapping)) return null;
  const mapping = JSON.parse(readFileSync(args.mapping, 'utf8'));
  const missing = wave.accounts.filter((a) => !mapping.accounts.some((m) => m.wave_name === a.waveName));
  if (missing.length) fail(`${args.mapping} has no entry for: ${missing.map((a) => a.waveName).join(', ')}. Delete it and run "plan" again.`);
  return mapping;
}

/** Creates missing accounts and returns Wave account name -> Bigcapital id. */
async function ensureAccounts(client, mapping) {
  const existing = await listAccounts(client);
  const ids = new Map();
  for (const entry of mapping.accounts) {
    const found = existing.find((e) => normalize(e.name) === normalize(entry.name));
    if (found) {
      if (found.type !== entry.account_type) {
        fail(`Account "${entry.name}" exists in Bigcapital as ${found.type}, but the mapping says ${entry.account_type}. Rename one of them.`);
      }
      ids.set(entry.wave_name, found.id);
      continue;
    }
    if (args['dry-run']) {
      console.log(`  [dry-run] would create account "${entry.name}" (${entry.account_type})`);
      ids.set(entry.wave_name, -1);
      continue;
    }
    const created = await client.post('/accounts', {
      name: entry.name,
      account_type: entry.account_type,
      description: `Imported from Wave (${entry.wave_type}).`,
    });
    const id = created?.id;
    if (!id) fail(`Unexpected response creating account "${entry.name}": ${JSON.stringify(created)}`);
    console.log(`  created account "${entry.name}" (${entry.account_type}) #${id}`);
    ids.set(entry.wave_name, id);
  }
  return ids;
}

// -------------------------------------------------------------------- import
function journalPayload(tx, accountIds) {
  const description = [tx.description, tx.notes].filter(Boolean).join(' - ');
  return {
    date: tx.date,
    journal_number: tx.journalNumber,
    reference: `Wave ${tx.id}`,
    description: description || 'Imported from Wave',
    publish: true,
    // Zero lines carry nothing and Bigcapital rejects lines without an amount.
    entries: tx.lines.filter((line) => line.debit || line.credit).map((line, index) => ({
      index: index + 1,
      account_id: accountIds.get(line.waveAccount),
      ...(line.debit ? { debit: fromCents(line.debit) } : {}),
      ...(line.credit ? { credit: fromCents(line.credit) } : {}),
      ...(line.note && line.note !== tx.description ? { note: line.note } : {}),
    })),
  };
}

const errorTypes = (error) => (Array.isArray(error?.data?.errors) ? error.data.errors.map((e) => e.type) : []);

async function runImport(client) {
  const mapping = loadMapping() ?? { accounts: await buildPlan(client) };
  if (!existsSync(args.mapping)) {
    writeFileSync(args.mapping, JSON.stringify(mapping, null, 2));
    console.log(`Wrote ${args.mapping} with the default account mapping.`);
  }
  console.log('Accounts:');
  const accountIds = await ensureAccounts(client, mapping);

  const state = existsSync(args.state) ? JSON.parse(readFileSync(args.state, 'utf8')) : { imported: {} };
  const saveState = () => writeFileSync(args.state, JSON.stringify(state));
  // Wave keeps $0.00 transactions (e.g. an empty "Created Transfer"); there is nothing to post.
  const zeroAmount = wave.transactions.filter((tx) => !state.imported[tx.id] && tx.lines.every((l) => !l.debit && !l.credit));
  for (const tx of zeroAmount) state.imported[tx.id] = 'skipped-zero-amount';
  if (zeroAmount.length) {
    console.log(`Skipping ${zeroAmount.length} zero-amount Wave transaction(s): ${zeroAmount.map((t) => `${t.journalNumber} (${t.date})`).join(', ')}`);
  }
  let pending = wave.transactions.filter((tx) => !state.imported[tx.id]);
  if (args.limit) pending = pending.slice(0, Number(args.limit));
  console.log(`Journals: ${wave.transactions.length - pending.length} already imported, ${pending.length} to go.`);
  if (args['dry-run']) {
    console.log('[dry-run] first journal payload:', JSON.stringify(journalPayload(pending[0] ?? wave.transactions[0], accountIds), null, 2));
    return;
  }

  const started = Date.now();
  let done = 0;
  let skipped = 0;
  const failures = [];
  const queue = [...pending];
  const worker = async () => {
    while (queue.length) {
      const tx = queue.shift();
      try {
        const res = await client.post('/manual-journals', journalPayload(tx, accountIds));
        state.imported[tx.id] = res?.id ?? true;
      } catch (error) {
        if (errorTypes(error).includes('journal_number_exists')) {
          state.imported[tx.id] = 'existing';
          skipped++;
        } else {
          failures.push({ id: tx.id, number: tx.journalNumber, date: tx.date, error: error.message });
        }
      }
      done++;
      if (done % 100 === 0 || queue.length === 0) {
        saveState();
        const rate = done / ((Date.now() - started) / 1000);
        const eta = Math.round((pending.length - done) / Math.max(rate, 0.01) / 60);
        console.log(`  ${done}/${pending.length} (${rate.toFixed(1)}/s, ~${eta} min left, ${failures.length} failed)`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Number(args.concurrency) || 3) }, worker));
  saveState();
  if (skipped) console.log(`${skipped} journals already existed in Bigcapital and were skipped.`);
  if (failures.length) {
    writeFileSync('wave-import-failures.json', JSON.stringify(failures, null, 2));
    console.log(`${failures.length} journals failed; details in wave-import-failures.json. Fix the cause and run import again (it resumes).`);
    for (const f of failures.slice(0, 5)) console.log(`  ${f.number} ${f.date}: ${f.error.slice(0, 300)}`);
    process.exitCode = 1;
  } else {
    console.log('Import finished. Run "verify" to compare balances with Wave.');
  }
}

// -------------------------------------------------------------------- verify
async function runVerify(client) {
  const mapping = loadMapping();
  if (!mapping) fail(`${args.mapping} not found; run import first.`);
  const lastDate = wave.transactions.at(-1).date;
  const firstDate = wave.transactions[0].date;
  // The trial balance is cumulative up to to_date (from_date is ignored).
  const report = await client.get(`/reports/trial-balance-sheet?from_date=${firstDate}&to_date=${lastDate}&basis=accrual&none_zero=false`);
  const actual = trialBalanceByName(report);
  const expected = expectedBalances(wave.transactions);
  let mismatches = 0;
  for (const entry of mapping.accounts) {
    const want = expected.get(entry.wave_name) ?? 0;
    const got = actual.get(normalize(entry.name));
    if (got === undefined && want === 0) continue;
    if (got === undefined || Math.round(got * 100) !== want) {
      mismatches++;
      console.log(`  MISMATCH ${entry.name}: Wave ${fromCents(want).toFixed(2)} vs Bigcapital ${got === undefined ? 'missing' : got.toFixed(2)}`);
    }
  }
  console.log(
    mismatches
      ? `${mismatches} account balance(s) differ from Wave as of ${lastDate}.`
      : `All ${mapping.accounts.length} account balances match Wave as of ${lastDate} (debit minus credit).`,
  );
  if (mismatches) process.exitCode = 1;
}

/**
 * Account name -> net balance (debit - credit) from the trial balance JSON
 * (data.accounts is a tree; a parent's figures include its children, and the
 * importer never creates sub-accounts).
 */
function trialBalanceByName(report) {
  const out = new Map();
  const visit = (rows) => {
    for (const row of rows ?? []) {
      out.set(normalize(row.name), Number(row.debit ?? 0) - Number(row.credit ?? 0));
      visit(row.children);
    }
  };
  visit(report?.data?.accounts);
  if (!out.size) fail(`Unexpected trial balance response: ${JSON.stringify(report).slice(0, 500)}`);
  return out;
}

// ----------------------------------------------------------------------- run
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

if (command === 'plan') {
  const plan = await buildPlan(args.url ? api() : null);
  writeFileSync(args.mapping, JSON.stringify({ accounts: plan }, null, 2));
  printPlan(plan);
  console.log(`\nWrote ${args.mapping}. Review it (you can change "name" and "account_type"), then run import.`);
} else if (command === 'import') {
  await runImport(api());
} else {
  await runVerify(api());
}
