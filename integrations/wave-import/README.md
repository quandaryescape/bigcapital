# Import from Wave

Moves your full Wave bookkeeping history into Bigcapital, so every account balance and every report matches Wave.

**What it imports:** Wave's *Export accounting data* zip contains `accounting.csv`, which holds every transaction line. The importer:

1. creates the chart of accounts (Wave account types are mapped to Bigcapital types; existing accounts with the same name and type, such as *Owner's Equity* and *Uncategorized Income*, are reused);
2. turns each Wave transaction into one **published manual journal**, numbered `W-00001`, `W-00002`… in date order, with the Wave transaction id as the reference and the Wave description and line memos kept;
3. checks that every account balance in Bigcapital equals Wave's, to the cent.

`customers.csv`, `vendors.csv` and `bill_items.csv` are only needed when you used Wave invoicing or bills. The importer only reads `accounting.csv`. Wave transactions of $0.00 are skipped (there is nothing to post).

## Requirements

- Node.js 20 or later on your computer. No other dependencies.
- A Bigcapital organization (finish the onboarding first: base currency, fiscal year, timezone).
- An API key: Bigcapital → **Preferences → API Keys → Generate**. It starts with `bc_`.

## Steps

Unzip the Wave export somewhere private, then from this folder:

```powershell
# 1. Review how accounts will be created (no API key needed)
node import-wave.mjs plan --file C:\path\to\accounting.csv
```

This writes `wave-account-mapping.json`. Open it and adjust any `name` or `account_type` if you like. For example, an investment account Wave listed under "Cash and Bank" is mapped to `other-current-asset` and can be changed to `bank`. Valid types: `cash`, `bank`, `accounts-receivable`, `inventory`, `other-current-asset`, `fixed-asset`, `non-current-asset`, `accounts-payable`, `credit-card`, `tax-payable`, `other-current-liability`, `long-term-liability`, `non-current-liability`, `equity`, `income`, `other-income`, `cost-of-goods-sold`, `expense`, `other-expense`.

```powershell
# 2. Import (resumable). The key is read from an environment variable, not a flag,
#    so it stays out of your shell history.
$env:BIGCAPITAL_API_KEY = Read-Host "Bigcapital API key"
node import-wave.mjs import --file C:\path\to\accounting.csv --url https://books.example.com --dry-run
node import-wave.mjs import --file C:\path\to\accounting.csv --url https://books.example.com

# 3. Verify every balance against Wave
node import-wave.mjs verify --file C:\path\to\accounting.csv --url https://books.example.com
```

About 10,000 transactions take roughly 30 minutes at the default `--rate 6` (requests per second), which stays under the server's rate limit. If the import stops (network, laptop sleep), run the same command again. It keeps track in `wave-import-state.json` and skips anything already imported, and Bigcapital also rejects duplicate journal numbers.

Afterwards, delete the CSV, `wave-account-mapping.json` and `wave-import-state.json` from your computer if you no longer need them (they contain your books), and revoke the API key if you created it just for the import.

## After importing

- In Bigcapital, open **Reports → Balance Sheet** and **Profit & Loss** and compare a few totals with Wave.
- Start recording new activity in Bigcapital from the day after the last Wave transaction. If you import bank statements later, start them after that date so nothing is counted twice.
- Lock the imported period (**Accounting → Transactions Locking**) so it cannot be changed by accident.
