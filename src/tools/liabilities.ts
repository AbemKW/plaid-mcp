/**
 * liabilities.ts — Credit card and loan tools.
 *
 * /liabilities/get returns detailed data that /accounts/get doesn't:
 * APR, minimum payments, due dates, statement balances, loan terms.
 *
 * TypeScript lesson: The `??` operator is "nullish coalescing" — it returns
 * the right side only if the left is null or undefined (not 0 or '').
 * It's like Python's `or` but safer for numbers: `0 ?? 'default'` → 0
 * whereas `0 or 'default'` → 'default' in Python (a common bug source).
 */

import { plaidClient } from '../plaid/client.js';
import { getAllItemIds, listItems, getToken } from '../tokens.js';

// ─── get_credit_cards ─────────────────────────────────────────────────────────

export async function getCreditCards() {
  const itemIds = getAllItemIds();
  const items = listItems();
  const institutionNames: Record<string, string> = {};
  for (const item of items) institutionNames[item.item_id] = item.institution_name;

  const cards = [];

  for (const item_id of itemIds) {
    const accessToken = getToken(item_id);
    try {
      const res = await plaidClient.liabilitiesGet({ access_token: accessToken });
      const { credit } = res.data.liabilities;

      for (const card of (credit ?? [])) {
        // Find the purchase APR specifically (there may be multiple APR types)
        const purchaseApr = card.aprs.find(a => a.apr_type === 'purchase_apr');
        const cashApr = card.aprs.find(a => a.apr_type === 'cash_apr');

        cards.push({
          institution: institutionNames[item_id],
          account_id: card.account_id,
          current_balance: res.data.accounts.find(a => a.account_id === card.account_id)?.balances.current,
          credit_limit: res.data.accounts.find(a => a.account_id === card.account_id)?.balances.limit,
          purchase_apr: purchaseApr?.apr_percentage ?? null,
          cash_apr: cashApr?.apr_percentage ?? null,
          minimum_payment: card.minimum_payment_amount ?? null,
          next_payment_due: card.next_payment_due_date ?? null,
          last_statement_balance: card.last_statement_balance ?? null,
          last_payment_amount: card.last_payment_amount ?? null,
          last_payment_date: card.last_payment_date ?? null,
        });
      }
    } catch (err) {
      // Skip items that don't support liabilities (e.g. investment-only institutions)
      const msg = String(err);
      if (!msg.includes('PRODUCTS_NOT_SUPPORTED') && !msg.includes('NO_ACCOUNTS')) {
        console.error(`[liabilities] Error for ${item_id}:`, msg);
      }
    }
  }

  const totalOwed = cards.reduce((sum, c) => sum + (c.current_balance ?? 0), 0);
  const totalLimit = cards.reduce((sum, c) => sum + (c.credit_limit ?? 0), 0);

  return {
    credit_cards: cards,
    total_owed: Math.round(totalOwed * 100) / 100,
    total_limit: Math.round(totalLimit * 100) / 100,
    utilization_pct: totalLimit > 0
      ? Math.round((totalOwed / totalLimit) * 1000) / 10
      : null,
  };
}

// ─── get_loans ────────────────────────────────────────────────────────────────

export async function getLoans() {
  const itemIds = getAllItemIds();
  const items = listItems();
  const institutionNames: Record<string, string> = {};
  for (const item of items) institutionNames[item.item_id] = item.institution_name;

  const loans = [];

  for (const item_id of itemIds) {
    const accessToken = getToken(item_id);
    try {
      const res = await plaidClient.liabilitiesGet({ access_token: accessToken });
      const { student, mortgage } = res.data.liabilities;

      for (const loan of (student ?? [])) {
        loans.push({
          type: 'student',
          institution: institutionNames[item_id],
          account_id: loan.account_id,
          current_balance: res.data.accounts.find(a => a.account_id === loan.account_id)?.balances.current,
          original_principal: loan.origination_principal_amount ?? null,
          outstanding_interest: loan.outstanding_interest_amount ?? null,
          interest_rate_pct: loan.interest_rate_percentage ?? null,
          next_payment_due: loan.next_payment_due_date ?? null,
          minimum_payment: loan.minimum_payment_amount ?? null,
          origination_date: loan.origination_date ?? null,
        });
      }

      for (const loan of (mortgage ?? [])) {
        loans.push({
          type: 'mortgage',
          institution: institutionNames[item_id],
          account_id: loan.account_id,
          current_balance: res.data.accounts.find(a => a.account_id === loan.account_id)?.balances.current,
          original_principal: loan.origination_principal_amount ?? null,
          outstanding_interest: loan.interest_rate?.percentage ?? null,
          interest_rate_pct: loan.interest_rate?.percentage ?? null,
          next_payment_due: loan.next_payment_due_date ?? null,
          minimum_payment: loan.next_monthly_payment ?? null,
          origination_date: loan.origination_date ?? null,
        });
      }
    } catch (err) {
      const msg = String(err);
      if (!msg.includes('PRODUCTS_NOT_SUPPORTED') && !msg.includes('NO_ACCOUNTS')) {
        console.error(`[loans] Error for ${item_id}:`, msg);
      }
    }
  }

  const totalBalance = loans.reduce((sum, l) => sum + (l.current_balance ?? 0), 0);

  return {
    loans,
    total_debt: Math.round(totalBalance * 100) / 100,
  };
}

// ─── get_upcoming_payments ────────────────────────────────────────────────────

export async function getUpcomingPayments(days = 30) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + days);
  const cutoffStr = cutoff.toISOString().slice(0, 10);

  const [{ credit_cards }, { loans }] = await Promise.all([getCreditCards(), getLoans()]);

  const payments: {
    type: string;
    name: string;
    due_date: string;
    amount: number | null;
    days_until_due: number;
  }[] = [];

  for (const card of credit_cards) {
    if (card.next_payment_due && card.next_payment_due <= cutoffStr) {
      const due = new Date(card.next_payment_due);
      const today = new Date();
      const daysUntil = Math.round((due.getTime() - today.getTime()) / 86400000);
      payments.push({
        type: 'credit_card',
        name: card.institution,
        due_date: card.next_payment_due,
        amount: card.minimum_payment,
        days_until_due: daysUntil,
      });
    }
  }

  for (const loan of loans) {
    if (loan.next_payment_due && loan.next_payment_due <= cutoffStr) {
      const due = new Date(loan.next_payment_due);
      const today = new Date();
      const daysUntil = Math.round((due.getTime() - today.getTime()) / 86400000);
      payments.push({
        type: loan.type,
        name: loan.institution,
        due_date: loan.next_payment_due,
        amount: loan.minimum_payment,
        days_until_due: daysUntil,
      });
    }
  }

  payments.sort((a, b) => a.due_date.localeCompare(b.due_date));

  return { upcoming_payments: payments, within_days: days };
}
