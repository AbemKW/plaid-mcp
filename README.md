# plaid-mcp

A Model Context Protocol (MCP) server for personal finance powered by Plaid. Connects LLMs (Claude Desktop, Cursor, Antigravity, or any MCP client) to bank accounts, credit cards, loans, and investment portfolios.

## Features

- Multi-institution aggregation: Link multiple banks and query them simultaneously.
- Live balances and net worth: Real-time balance checks and automatic asset/liability calculations.
- Transactions and spending analysis: Filter transactions by merchant, category, date, or account. View category breakdowns and monthly income versus expenses.
- Liabilities tracking: View credit card balances, limits, APRs, due dates, minimum payments, and loan terms.
- Investment portfolios: Track positions, cost basis, current valuations, and unrealized gains/losses.
- Automated insights: Detect recurring subscriptions and generate financial health snapshots.
- Local token encryption: Plaid access tokens are encrypted with AES-256-GCM and stored locally on disk. No third-party servers or cloud databases required.

## Prerequisites

1. Node.js 18 or higher.
2. A [Plaid Developer Account](https://dashboard.plaid.com/signup).
   - Start in Sandbox mode (free, provides simulated bank data).
   - For real accounts, request Production access in your Plaid dashboard.

## Installation

Clone the repository and install dependencies:

```bash
git clone https://github.com/AbemKW/plaid-mcp.git
cd plaid-mcp
npm install
```

## Configuration

Copy the example environment file:

```bash
cp .env.example .env
```

Edit `.env` and set your credentials:

```env
# Plaid credentials from https://dashboard.plaid.com/team/keys
PLAID_CLIENT_ID=your_plaid_client_id
PLAID_SECRET=your_plaid_secret

# Environment: "sandbox" for testing, "production" for real banks
PLAID_ENV=sandbox

# A secure 32+ character key used to encrypt access tokens locally
ENCRYPTION_KEY=replace_with_a_secure_random_string_at_least_32_characters

# Path to the encrypted tokens file (defaults to ./tokens.enc.json)
TOKENS_PATH=./tokens.enc.json

# Optional: Custom name shown in Plaid Link UI (defaults to "Personal Finance MCP")
PLAID_CLIENT_NAME=Personal Finance MCP
```

Build the project:

```bash
npm run build
```

## Linking Bank Accounts

Run the setup CLI:

```bash
npm run link-account
```

1. The script creates a Plaid Link token and starts a local server at `http://localhost:8765`.
2. Your default browser opens automatically to the link page.
3. Select your bank and complete authentication.
   - In Sandbox mode, use username `user_good`, password `pass_good`, and MFA code `1234`.
4. The access token is exchanged, encrypted with AES-256-GCM, and stored in `tokens.enc.json`.
5. Repeat `npm run link-account` for each bank or institution you want to connect.

## MCP Client Configuration

Add `plaid-mcp` to your MCP client configuration file.

### Claude Desktop

Edit `claude_desktop_config.json`:
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "finance": {
      "command": "node",
      "args": ["/absolute/path/to/plaid-mcp/dist/index.js"],
      "env": {
        "PLAID_CLIENT_ID": "your_plaid_client_id",
        "PLAID_SECRET": "your_plaid_secret",
        "PLAID_ENV": "production",
        "ENCRYPTION_KEY": "your_encryption_key",
        "TOKENS_PATH": "/absolute/path/to/plaid-mcp/tokens.enc.json"
      }
    }
  }
}
```

### Generic / Cursor / Antigravity

```json
{
  "mcpServers": {
    "finance": {
      "command": "node",
      "args": ["/absolute/path/to/plaid-mcp/dist/index.js"]
    }
  }
}
```

*Note: If environment variables are defined in your `.env` inside the `plaid-mcp` root folder, the server loads them automatically via `dotenv`.*

## Available Tools

| Tool | Description | Parameters |
| :--- | :--- | :--- |
| `list_linked_institutions` | List all linked financial institutions and connection dates. | None |
| `list_accounts` | List all accounts, account types, balances, and masks across institutions. | None |
| `get_balances` | Fetch live, real-time balances directly from banks. | None |
| `get_net_worth` | Calculate total assets, liabilities, and net worth breakdown. | None |
| `get_transactions` | Search and filter transactions across all accounts. | `since` (YYYY-MM-DD), `until` (YYYY-MM-DD), `account_id` (string), `category` (string), `merchant` (string), `limit` (number), `pending` (boolean) |
| `get_spending_summary` | Spending breakdown by category with percentages. | `since` (YYYY-MM-DD), `until` (YYYY-MM-DD) |
| `get_monthly_summary` | Month-over-month income vs expenses summary. | `months` (number, default 3) |
| `get_credit_cards` | Credit card balances, limits, APRs, minimum payments, and due dates. | None |
| `get_loans` | Student loan and mortgage balances, interest rates, and due dates. | None |
| `get_upcoming_payments` | Credit card and loan payments due within a specified window. | `days` (number, default 30) |
| `get_portfolio` | Investment holdings, tickers, quantities, prices, cost basis, and gain/loss. | None |
| `get_financial_snapshot` | Overview of net worth, monthly cashflow, top categories, and credit utilization. | None |
| `find_recurring_charges` | Identify recurring subscriptions and estimate monthly/annual costs. | None |

## Security and Privacy

- **Local encryption**: Access tokens are encrypted using AES-256-GCM before writing to `tokens.enc.json`. Decryption keys exist only in your `.env` or process environment.
- **No external server dependencies**: The MCP server runs locally via standard input/output (stdio). Your financial data flows directly between Plaid's API and your local MCP client.
- **Git protection**: `.env` and `tokens.enc.json` are included in `.gitignore` by default. Never commit your encryption key or token files to version control.

## Development

- `npm run build` - Compile TypeScript to `dist/`.
- `npm run dev` - Run server directly with `tsx`.
- `npm run link-account` - Start the local Plaid Link web flow.
- `npm run inspect` - Test and debug tools using the MCP Inspector.

## License

MIT
