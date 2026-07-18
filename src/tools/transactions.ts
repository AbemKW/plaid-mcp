/**
 * transactions.ts — Transaction query tools.
 *
 * We use /transactions/sync to fetch transactions but WITHOUT storing
 * a cursor — every call re-fetches the requested window of history.
 * This is simpler for personal use: no sync state to manage, always fresh.
 *
 * For date-range queries we paginate through all results and return them.
 * 90 days = typically 200-400 transactions = 1-2 API calls. Fast enough.
 *
 * TypeScript lesson: Function parameters with `?` are optional.
 * `since?: string` means the parameter may be omitted entirely (unlike
 * Python where you'd write `since: str = None`). TypeScript distinguishes
 * between "not provided" (undefined) and "explicitly null".
 */

import { plaidClient } from '../plaid/client.js';
import { getAllItemIds, listItems, getToken } from '../tokens.js';
import type { Transaction } from 'plaid';

// ─── Helper: fetch all transactions for one item in a date range ──────────────

async function fetchTransactionsForItem(
  item_id: string,
  institution_name: string,
  since: string,
  until: string
): Promise<Array<Transaction & { institution: string }>> {
  const accessToken = getToken(item_id);
  const results: Array<Transaction & { institution: string }> = [];

  // /transactions/get supports date-range queries directly — simpler than sync for queries
  let offset = 0;
  const count = 500; // max per page

  while (true) {
    const res = await plaidClient.transactionsGet({
      access_token: accessToken,
      start_date: since,
      end_date: until,
      options: { count, offset },
    });

    const { transactions, total_transactions } = res.data;

    for (const tx of transactions) {
      results.push({ ...tx, institution: institution_name });
    }

    offset += transactions.length;

    // Stop when we've fetched all transactions
    if (offset >= total_transactions) break;
  }

  return results;
}

// ─── get_transactions ─────────────────────────────────────────────────────────

interface GetTransactionsParams {
  since?: string;       // ISO date, e.g. "2025-01-01". Defaults to 30 days ago.
  until?: string;       // ISO date. Defaults to today.
  account_id?: string;  // Filter to one account
  category?: string;    // Filter by category keyword (case-insensitive)
  merchant?: string;    // Filter by merchant name keyword
  limit?: number;       // Max results to return (default 100)
  pending?: boolean;    // If true, include pending. Default: only posted.
}

export async function getTransactions(params: GetTransactionsParams = {}) {
  const itemIds = getAllItemIds();
  const items = listItems();
  const institutionNames: Record<string, string> = {};
  for (const item of items) institutionNames[item.item_id] = item.institution_name;

  // Default date range: last 30 days
  const until = params.until ?? new Date().toISOString().slice(0, 10);
  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - 30);
  const since = params.since ?? sinceDate.toISOString().slice(0, 10);

  // Fetch from all institutions in parallel
  const allResults = await Promise.all(
    itemIds.map(id => fetchTransactionsForItem(id, institutionNames[id] ?? id, since, until))
  );

  // Flatten and apply filters
  let transactions = allResults.flat();

  if (!params.pending) {
    transactions = transactions.filter(tx => !tx.pending);
  }
  if (params.account_id) {
    transactions = transactions.filter(tx => tx.account_id === params.account_id);
  }
  if (params.category) {
    const cat = params.category.toLowerCase();
    transactions = transactions.filter(tx =>
      tx.personal_finance_category?.primary.toLowerCase().includes(cat) ||
      tx.personal_finance_category?.detailed.toLowerCase().includes(cat)
    );
  }
  if (params.merchant) {
    const merch = params.merchant.toLowerCase();
    transactions = transactions.filter(tx =>
      tx.name.toLowerCase().includes(merch) ||
      (tx.merchant_name?.toLowerCase().includes(merch) ?? false)
    );
  }

  // Sort: most recent first
  transactions.sort((a, b) => b.date.localeCompare(a.date));

  const limit = params.limit ?? 100;
  const sliced = transactions.slice(0, limit);

  return {
    transactions: sliced.map(tx => ({
      id: tx.transaction_id,
      date: tx.date,
      name: tx.name,
      merchant: tx.merchant_name ?? tx.name,
      amount: tx.amount,       // positive = money out, negative = money in
      category: tx.personal_finance_category?.primary ?? 'Unknown',
      category_detail: tx.personal_finance_category?.detailed ?? null,
      account_id: tx.account_id,
      institution: tx.institution,
      pending: tx.pending,
      channel: tx.payment_channel,
    })),
    total_returned: sliced.length,
    total_found: transactions.length,
    date_range: { since, until },
  };
}

// ─── get_spending_summary ─────────────────────────────────────────────────────

export async function getSpendingSummary(params: { since?: string; until?: string } = {}) {
  const until = params.until ?? new Date().toISOString().slice(0, 10);
  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - 30);
  const since = params.since ?? sinceDate.toISOString().slice(0, 10);

  const { transactions } = await getTransactions({ since, until, pending: false });

  // Group spending (positive amounts = money out) by category
  const categoryMap: Record<string, { total: number; count: number }> = {};

  for (const tx of transactions) {
    if (tx.amount <= 0) continue; // skip income/credits
    const cat = tx.category;
    if (!categoryMap[cat]) categoryMap[cat] = { total: 0, count: 0 };
    categoryMap[cat].total += tx.amount;
    categoryMap[cat].count += 1;
  }

  const totalSpending = Object.values(categoryMap).reduce((sum, c) => sum + c.total, 0);

  // Sort by total descending
  const categories = Object.entries(categoryMap)
    .map(([category, { total, count }]) => ({
      category,
      total: Math.round(total * 100) / 100,
      count,
      percentage: Math.round((total / totalSpending) * 1000) / 10,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    total_spending: Math.round(totalSpending * 100) / 100,
    categories,
    date_range: { since, until },
  };
}

// ─── get_monthly_summary ──────────────────────────────────────────────────────

export async function getMonthlySummary(months = 3) {
  const until = new Date().toISOString().slice(0, 10);
  const sinceDate = new Date();
  sinceDate.setMonth(sinceDate.getMonth() - months);
  const since = sinceDate.toISOString().slice(0, 10);

  const { transactions } = await getTransactions({ since, until, pending: false, limit: 5000 });

  // Group by YYYY-MM
  const monthMap: Record<string, { income: number; expenses: number }> = {};

  for (const tx of transactions) {
    const month = tx.date.slice(0, 7); // "YYYY-MM"
    if (!monthMap[month]) monthMap[month] = { income: 0, expenses: 0 };
    if (tx.amount < 0) {
      monthMap[month].income += Math.abs(tx.amount); // negative = money in
    } else {
      monthMap[month].expenses += tx.amount;
    }
  }

  const summaries = Object.entries(monthMap)
    .map(([month, { income, expenses }]) => ({
      month,
      income: Math.round(income * 100) / 100,
      expenses: Math.round(expenses * 100) / 100,
      net: Math.round((income - expenses) * 100) / 100,
    }))
    .sort((a, b) => b.month.localeCompare(a.month));

  return { months: summaries };
}
