/**
 * index.ts — MCP Server entry point.
 *
 * This is what Life.exe runs. It:
 *   1. Creates an MCP Server instance
 *   2. Registers all tools (each with a name, description, input schema, handler)
 *   3. Connects via stdio transport (stdin/stdout — Life.exe talks to us this way)
 *
 * TypeScript lesson: The MCP SDK uses Zod for input validation.
 * Zod is a schema library — `z.object({ foo: z.string() })` means "an object
 * with a string field 'foo'". The SDK uses these schemas to validate tool
 * inputs before calling your handler, AND to generate the JSON Schema that
 * the LLM sees so it knows how to call the tool.
 *
 * IMPORTANT: Never use console.log() in an MCP stdio server — stdout is
 * the communication channel. Use console.error() for debug logging (stderr).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { listAccounts, getBalances, getNetWorth } from './tools/accounts.js';
import { getTransactions, getSpendingSummary, getMonthlySummary } from './tools/transactions.js';
import { getCreditCards, getLoans, getUpcomingPayments } from './tools/liabilities.js';
import { getPortfolio } from './tools/investments.js';
import { getFinancialSnapshot, findRecurringCharges } from './tools/insights.js';
import { listItems } from './tokens.js';

// ─── Create MCP Server ────────────────────────────────────────────────────────

const server = new McpServer({
  name: 'finance',
  version: '1.0.0',
});

// ─── Helper: wrap tool handlers with error handling ───────────────────────────

// TypeScript lesson: generics. `toolHandler<T>` is a function that takes
// an async function returning T and wraps it. The `<T>` makes it work for
// any return type. Think of it like Python's generic TypeVar.
function toolHandler<T>(fn: () => Promise<T>) {
  return async () => {
    try {
      const result = await fn();
      return {
        content: [{
          type: 'text' as const,
          // JSON.stringify turns a JS object into a JSON string.
          // `null, 2` means "pretty-print with 2-space indentation".
          text: JSON.stringify(result, null, 2),
        }],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: 'text' as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  };
}

// Same but for tools that take parameters
function toolHandlerWithParams<TInput, TOutput>(
  fn: (params: TInput) => Promise<TOutput>
) {
  return async (params: TInput) => {
    try {
      const result = await fn(params);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify(result, null, 2),
        }],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: 'text' as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  };
}

// ─── Register Tools ───────────────────────────────────────────────────────────

// server.tool(name, description, zodSchema, handler)
// The description is what the LLM reads to decide when to call this tool.
// Be explicit — good descriptions = better LLM decisions.

server.tool(
  'list_linked_institutions',
  'List all financial institutions that have been linked via Plaid. Shows institution names and when they were added.',
  {},
  toolHandler(async () => ({ institutions: listItems() }))
);

server.tool(
  'list_accounts',
  'List all bank accounts, credit cards, loans, and investment accounts across all linked institutions. Includes account type, balance, and last 4 digits.',
  {},
  toolHandler(listAccounts)
);

server.tool(
  'get_balances',
  'Fetch live, real-time balances for all accounts directly from the financial institutions. Use this when you need the most current balance.',
  {},
  toolHandler(getBalances)
);

server.tool(
  'get_net_worth',
  'Calculate current net worth: total assets (checking, savings, investments) minus total liabilities (credit card balances, loans). Returns full breakdown.',
  {},
  toolHandler(getNetWorth)
);

server.tool(
  'get_transactions',
  'Get transactions across all accounts. Filter by date range, account, spending category, or merchant name. Defaults to last 30 days.',
  {
    since: z.string().optional().describe('Start date in YYYY-MM-DD format. Default: 30 days ago.'),
    until: z.string().optional().describe('End date in YYYY-MM-DD format. Default: today.'),
    account_id: z.string().optional().describe('Filter to a specific account by ID.'),
    category: z.string().optional().describe('Filter by spending category keyword, e.g. "food", "travel", "shopping".'),
    merchant: z.string().optional().describe('Filter by merchant name keyword, e.g. "Amazon", "Netflix".'),
    limit: z.number().optional().describe('Maximum number of transactions to return. Default: 100.'),
    pending: z.boolean().optional().describe('Include pending transactions. Default: false (posted only).'),
  },
  toolHandlerWithParams(getTransactions)
);

server.tool(
  'get_spending_summary',
  'Get a breakdown of spending by category for a date range. Returns totals per category with percentages. Defaults to last 30 days.',
  {
    since: z.string().optional().describe('Start date YYYY-MM-DD. Default: 30 days ago.'),
    until: z.string().optional().describe('End date YYYY-MM-DD. Default: today.'),
  },
  toolHandlerWithParams(getSpendingSummary)
);

server.tool(
  'get_monthly_summary',
  'Get month-by-month income vs. expenses for the past N months. Useful for spotting spending trends.',
  {
    months: z.number().optional().describe('Number of months to include. Default: 3.'),
  },
  toolHandlerWithParams(({ months }) => getMonthlySummary(months))
);

server.tool(
  'get_credit_cards',
  'Get details for all credit cards: current balance, credit limit, APR, minimum payment, and next due date.',
  {},
  toolHandler(getCreditCards)
);

server.tool(
  'get_loans',
  'Get details for all loans (student loans, mortgages): balance, interest rate, next payment due date.',
  {},
  toolHandler(getLoans)
);

server.tool(
  'get_upcoming_payments',
  'List upcoming credit card and loan payments due within N days. Defaults to 30 days.',
  {
    days: z.number().optional().describe('Number of days to look ahead. Default: 30.'),
  },
  toolHandlerWithParams(({ days }) => getUpcomingPayments(days))
);

server.tool(
  'get_portfolio',
  'Get current investment portfolio: all holdings with ticker, quantity, current value, cost basis, and unrealized gain/loss.',
  {},
  toolHandler(getPortfolio)
);

server.tool(
  'get_financial_snapshot',
  'Get a comprehensive one-shot summary of your financial health: net worth, this month income/expenses, top spending categories, and credit utilization. Best for general check-ins.',
  {},
  toolHandler(getFinancialSnapshot)
);

server.tool(
  'find_recurring_charges',
  'Identify likely subscriptions and recurring charges by finding merchants that appear consistently month-over-month. Shows estimated monthly and annual cost.',
  {},
  toolHandler(findRecurringCharges)
);

// ─── Connect via stdio transport ──────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);

// This log goes to stderr (not stdout) so it doesn't interfere with MCP messages
console.error('[finance-mcp] Server started and ready.');
