/**
 * insights.ts — Higher-level computed tools built on top of other tools.
 *
 * These call multiple Plaid endpoints and combine the results into
 * something more useful than any single endpoint alone.
 */

import { getBalances, getNetWorth } from './accounts.js';
import { getSpendingSummary, getMonthlySummary, getTransactions } from './transactions.js';
import { getCreditCards } from './liabilities.js';

// ─── get_financial_snapshot ───────────────────────────────────────────────────

/**
 * One-shot summary of your entire financial picture.
 * Calls multiple endpoints in parallel and combines the results.
 */
export async function getFinancialSnapshot() {
  // Fetch everything we need simultaneously — parallel API calls
  const [netWorth, spending, monthly, creditCards] = await Promise.all([
    getNetWorth(),
    getSpendingSummary(),   // last 30 days
    getMonthlySummary(3),   // last 3 months
    getCreditCards(),
  ]);

  const thisMonth = monthly.months[0];
  const lastMonth = monthly.months[1];

  return {
    net_worth: netWorth.net_worth,
    assets: netWorth.total_assets,
    liabilities: netWorth.total_liabilities,
    this_month: {
      income: thisMonth?.income ?? 0,
      expenses: thisMonth?.expenses ?? 0,
      net: thisMonth?.net ?? 0,
    },
    last_month: {
      income: lastMonth?.income ?? 0,
      expenses: lastMonth?.expenses ?? 0,
      net: lastMonth?.net ?? 0,
    },
    top_spending_categories: spending.categories.slice(0, 5),
    credit_utilization_pct: creditCards.utilization_pct,
    total_credit_owed: creditCards.total_owed,
    fetched_at: new Date().toISOString(),
  };
}

// ─── find_recurring_charges ───────────────────────────────────────────────────

/**
 * Identifies likely subscriptions and recurring charges.
 * Strategy: find merchants that appear in 2+ consecutive months with similar amounts.
 */
export async function findRecurringCharges() {
  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
  const since = threeMonthsAgo.toISOString().slice(0, 10);
  const until = new Date().toISOString().slice(0, 10);

  const { transactions } = await getTransactions({ since, until, pending: false, limit: 2000 });

  // Group by merchant name, collect monthly occurrences
  const merchantMonths: Record<string, Record<string, number[]>> = {};

  for (const tx of transactions) {
    if (tx.amount <= 0) continue; // skip income
    const merchant = tx.merchant ?? tx.name;
    const month = tx.date.slice(0, 7);
    if (!merchantMonths[merchant]) merchantMonths[merchant] = {};
    if (!merchantMonths[merchant][month]) merchantMonths[merchant][month] = [];
    merchantMonths[merchant][month].push(tx.amount);
  }

  // A charge is "recurring" if it appears in 2+ different months
  const recurring = [];
  for (const [merchant, months] of Object.entries(merchantMonths)) {
    const monthCount = Object.keys(months).length;
    if (monthCount < 2) continue;

    const allAmounts = Object.values(months).flat();
    const avgAmount = allAmounts.reduce((a, b) => a + b, 0) / allAmounts.length;

    // Check amount consistency — recurring charges are usually the same amount
    const maxDeviation = Math.max(...allAmounts.map(a => Math.abs(a - avgAmount)));
    const isConsistentAmount = maxDeviation < 2; // within $2

    recurring.push({
      merchant,
      monthly_cost: Math.round(avgAmount * 100) / 100,
      annual_cost: Math.round(avgAmount * 12 * 100) / 100,
      months_seen: monthCount,
      consistent_amount: isConsistentAmount,
    });
  }

  // Sort by monthly cost descending
  recurring.sort((a, b) => b.monthly_cost - a.monthly_cost);

  const totalMonthly = recurring.reduce((sum, r) => sum + r.monthly_cost, 0);

  return {
    recurring_charges: recurring,
    estimated_monthly_total: Math.round(totalMonthly * 100) / 100,
    estimated_annual_total: Math.round(totalMonthly * 12 * 100) / 100,
  };
}
