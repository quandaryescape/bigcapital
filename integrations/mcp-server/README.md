# Bigcapital MCP server

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets an AI agent work with your Bigcapital books: read accounts, reports, transactions, bank activity and the audit log, run a standard set of daily audit checks, and (optionally) make two narrow kinds of change that a human can review.

It runs in two ways:

- **Remote (HTTP)**: deployed next to Bigcapital by `deploy/coolify/docker-compose.yaml`, at `https://<your-bigcapital-domain>/mcp`. Use this for agents that run in the cloud or on a schedule.
- **Local (stdio)**: started on your computer by a desktop MCP client.

## Authentication and permissions

Every request must carry a Bigcapital API key:

```
Authorization: Bearer bc_...
```

Create keys in Bigcapital under **Preferences → API Keys**. The MCP server stores no credentials. It checks each key with Bigcapital and uses it for every API call, so the agent has exactly the permissions of the user who created the key. Requests without a valid key get `401`.

Good practice:

- Create one key per agent or app, so you can revoke one without breaking the others.
- Best: invite a separate user (for example "AI Auditor") with a custom role (**Preferences → Roles**) that can view everything but only create manual journals. Then create that user's key. Note: Bigcapital does not check role permissions on its banking endpoints, so the `MCP_ENABLE_WRITE_TOOLS` switch below is what controls bank categorization.
- If a key leaks, revoke it in Bigcapital. It stops working immediately (the MCP server re-checks keys every 5 minutes at most).

## Tools

| Tool | What it does |
|---|---|
| `run_audit_checks` | Runs the daily checks for the last N days and returns findings by severity: trial balance, uncategorized bank lines, postings to Uncategorized accounts, new/backdated/future/draft journals, possible duplicates, overdue bills and invoices, deletions in the audit log, period locking. |
| `get_organization` | Name, base currency, fiscal year, timezone. |
| `list_accounts` | Chart of accounts with balances. |
| `get_account_activity` | Ledger lines for accounts in a date range, with running balance. |
| `get_report` | Trial balance, balance sheet, P&L, cash flow, general ledger, journal, AR/AP aging, customer/vendor balances, sales/purchases by item, sales tax, inventory valuation, rendered as compact tables. |
| `list_transactions` / `get_transaction` | Journals, expenses, invoices, receipts, payments, credit notes, bills, bill payments, vendor credits. |
| `list_contacts` | Customers or vendors with balances. |
| `list_bank_accounts` | Book balance, bank-feed balance, uncategorized count. |
| `list_uncategorized_bank_transactions` | Imported bank lines waiting for a category, with bank-rule suggestions. |
| `get_audit_log` | Who created, edited, deleted, published or categorized what. |
| `get_transactions_locking` | Which periods are closed. |

Write tools are available only when `MCP_ENABLE_WRITE_TOOLS=true`:

| Tool | Safety |
|---|---|
| `categorize_bank_transaction` | Posts uncategorized bank lines to an account. It checks that the lines are not already categorized, come from one bank account, and go in the direction the type implies. Can be undone in one click (Banking → account → Categorized → Uncategorize). |
| `create_draft_journal_entry` | Creates a **draft** journal (number `AI-YYYYMMDD-XXXX`, description starts with "[Draft by AI agent]"). Drafts change no balance until a human publishes them. |

Nothing in this server deletes, edits or publishes existing records.

Prompt: **`daily_audit`** (argument `lookback_days`) gives the agent a complete audit checklist and report format.

## Connecting a client

The endpoint is a stateless [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http) MCP endpoint. Any client that can call a remote MCP server **and send a custom `Authorization` header** works. Configure:

- URL: `https://<your-bigcapital-domain>/mcp`
- Header: `Authorization: Bearer bc_...`

Examples:

```bash
# Claude Code
claude mcp add --transport http bigcapital https://books.example.com/mcp \
  --header "Authorization: Bearer bc_..."
```

```jsonc
// Clients that only start local (stdio) servers, e.g. Claude Desktop's config file:
{
  "mcpServers": {
    "bigcapital": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://books.example.com/mcp", "--header", "Authorization: Bearer ${BIGCAPITAL_API_KEY}"],
      "env": { "BIGCAPITAL_API_KEY": "bc_..." }
    }
  }
}
```

Clients that only support OAuth sign-in for remote servers cannot use this endpoint as it is. Run the server locally over stdio for those, or ask for OAuth support to be added.

### Running locally (stdio)

```bash
cd integrations/mcp-server
npm ci && npm run build
BIGCAPITAL_API_URL=https://books.example.com BIGCAPITAL_API_KEY=bc_... node dist/index.js --stdio
```

## Daily audit

Point your agent's scheduler (whatever your AI app calls it: scheduled task, routine, automation) at this server once a day with a prompt such as:

> Use the bigcapital MCP server's `daily_audit` prompt (lookback_days=1, or 3 on Mondays) and send me the report.

The agent calls `run_audit_checks`, investigates each finding with the other tools, and writes a plain-language report that starts with "All clear", "Needs attention" or "Urgent".

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `BIGCAPITAL_API_URL` | `http://localhost:3000/api` | Bigcapital API base (the Coolify stack uses `http://server:3000/api`). |
| `BIGCAPITAL_API_KEY` | | stdio mode only. HTTP callers always bring their own key. |
| `MCP_ENABLE_WRITE_TOOLS` | `false` | Register the two write tools. |
| `PORT` / `HOST` | `3100` / `0.0.0.0` | HTTP listener. |
| `BIGCAPITAL_TIMEOUT_MS` | `60000` | Timeout per Bigcapital API call. |
| `MCP_MAX_RESULT_CHARS` | `80000` | Longer tool results are truncated with a hint to narrow the query. |

## Development

```bash
npm ci
npm test        # builds, then runs an end-to-end test against a fake Bigcapital API
```
