// Parsing and mapping of a Wave "Export accounting data" CSV (accounting.csv).
import { readFileSync } from 'node:fs';

/** RFC 4180 CSV parser (quoted fields, escaped quotes, newlines in quotes). */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...data] = rows.filter((r) => r.length > 1 || r[0] !== '');
  return data.map((r) => Object.fromEntries(header.map((h, idx) => [h, r[idx] ?? ''])));
}

/** Converts "12.34" into integer cents, avoiding floating point drift. */
export function toCents(value) {
  const text = String(value ?? '').trim().replace(/,/g, '');
  if (!text) return 0;
  const negative = text.startsWith('-') || (text.startsWith('(') && text.endsWith(')'));
  const clean = text.replace(/[-()$\s]/g, '');
  const [whole, frac = ''] = clean.split('.');
  const cents = Number.parseInt(whole || '0', 10) * 100 + Number.parseInt((frac + '00').slice(0, 2), 10);
  if (!Number.isFinite(cents)) throw new Error(`Not a number: "${value}"`);
  return negative ? -cents : cents;
}

export const fromCents = (cents) => Math.round(cents) / 100;

/** Wave exports some characters (en dashes) as U+FFFD; make names readable. */
export function cleanName(name) {
  return String(name ?? '')
    .replace(/\s*\uFFFD\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
}

const INVESTMENT_HINT = /fidelity|fundrise|blockfi|coinbase|crypto|bond|invest|brokerage|stock|treasury|401k|\bira\b|vanguard|schwab|robinhood|etrade|e\*trade/i;

/** Wave account type -> Bigcapital account type. */
export function bigcapitalAccountType(name, group, type) {
  switch (type) {
    case 'Cash and Bank':
      return INVESTMENT_HINT.test(name) ? 'other-current-asset' : 'bank';
    case 'Money in Transit':
    case 'Transfers':
    case 'Vendor Prepayments and Vendor Credits':
    case 'Other Short-Term Asset':
      return 'other-current-asset';
    case 'Accounts Receivable':
      return 'accounts-receivable';
    case 'Inventory':
      return 'inventory';
    case 'Property, Plant, Equipment':
    case 'Depreciation and Amortization':
      return 'fixed-asset';
    case 'Other Long-Term Asset':
      return 'non-current-asset';
    case 'Credit Card':
      return 'credit-card';
    case 'Loan and Line of Credit':
      return /line of credit|\bloc\b/i.test(name) ? 'other-current-liability' : 'long-term-liability';
    case 'Accounts Payable':
      return 'accounts-payable';
    case 'Sales Taxes':
      return 'tax-payable';
    case 'Due For Payroll':
    case 'Due to You and Other Business Owners':
    case 'Customer Prepayments and Customer Credits':
    case 'Other Short-Term Liability':
      return 'other-current-liability';
    case 'Other Long-Term Liability':
      return 'long-term-liability';
    case 'Business Owner Contribution and Drawing':
    case 'Retained Earnings: Profit':
      return 'equity';
    case 'Income':
    case 'Discount':
    case 'Uncategorized Income':
      return 'income';
    case 'Other Income':
    case 'Gain On Foreign Exchange':
      return 'other-income';
    case 'Cost of Goods Sold':
      return 'cost-of-goods-sold';
    case 'Operating Expense':
    case 'Payroll Expense':
    case 'Uncategorized Expense':
      return 'expense';
    case 'Loss On Foreign Exchange':
      return 'other-expense';
    default:
      return (
        { Asset: 'other-current-asset', Liability: 'other-current-liability', Equity: 'equity', Income: 'income', Expense: 'expense' }[
          group
        ] ?? 'expense'
      );
  }
}

const DEBIT_COL = 'Debit Amount (Two Column Approach)';
const CREDIT_COL = 'Credit Amount (Two Column Approach)';

/** Reads accounting.csv and groups its lines into balanced transactions. */
export function loadWaveExport(file) {
  const rows = parseCsv(readFileSync(file, 'utf8'));
  const required = ['Transaction ID', 'Transaction Date', 'Account Name', DEBIT_COL, CREDIT_COL];
  const missing = required.filter((column) => !(column in (rows[0] ?? {})));
  if (missing.length) throw new Error(`${file} does not look like a Wave accounting.csv export (missing: ${missing.join(', ')})`);

  const accounts = new Map();
  const byId = new Map();
  rows.forEach((row, lineIndex) => {
    const waveName = row['Account Name'];
    if (!accounts.has(waveName)) {
      accounts.set(waveName, { waveName, group: row['Account Group'], type: row['Account Type'] });
    }
    const id = row['Transaction ID'];
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        date: row['Transaction Date'],
        description: row['Transaction Description'],
        notes: row['Notes / Memo'],
        order: lineIndex,
        lines: [],
      });
    }
    byId.get(id).lines.push({
      waveAccount: waveName,
      debit: toCents(row[DEBIT_COL]),
      credit: toCents(row[CREDIT_COL]),
      note: row['Transaction Line Description'],
    });
  });

  const transactions = [...byId.values()].sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1));
  for (const tx of transactions) {
    const debit = tx.lines.reduce((sum, l) => sum + l.debit, 0);
    const credit = tx.lines.reduce((sum, l) => sum + l.credit, 0);
    if (debit !== credit) throw new Error(`Wave transaction ${tx.id} (${tx.date}) is not balanced: ${debit} vs ${credit} cents`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tx.date)) throw new Error(`Wave transaction ${tx.id} has an unexpected date "${tx.date}"`);
  }
  transactions.forEach((tx, index) => {
    tx.journalNumber = `W-${String(index + 1).padStart(5, '0')}`;
  });
  return { rows, accounts: [...accounts.values()], transactions };
}

/** Expected net balance (debit - credit, in cents) of every Wave account. */
export function expectedBalances(transactions) {
  const totals = new Map();
  for (const tx of transactions) {
    for (const line of tx.lines) {
      totals.set(line.waveAccount, (totals.get(line.waveAccount) ?? 0) + line.debit - line.credit);
    }
  }
  return totals;
}
