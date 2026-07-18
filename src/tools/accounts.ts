/**
 * accounts.ts — Account and balance tools.
 *
 * Every function here calls Plaid live and returns the result directly.
 * No caching, no database — just fresh data from the API.
 *
 * TypeScript lesson: `Promise<T>` means "this async function returns T".
 * When you see `async function foo(): Promise<Bar>`, think of Python's
 * `async def foo() -> Bar:`. The `await` keyword is identical to Python's.
 */

import { plaidClient } from '../plaid/client.js';
import { getAllItemIds, listItems, getToken } from '../tokens.js';

// ─── list_accounts ─────────────────────────────────────────────────────────────

/**
 * Returns all accounts across all linked institutions.
 * Calls /accounts/get for each institution simultaneously.
 */
export async function listAccounts() {
  const itemIds = getAllItemIds();

  if (itemIds.length === 0) {
    return { accounts: [], message: 'No linked accounts. Run `npm run link-account` first.' };
  }

  // Fetch from all institutions in parallel.
  // Promise.all([p1, p2, p3]) = asyncio.gather(p1, p2, p3) in Python.
  const responses = await Promise.all(
    itemIds.map(async (item_id) => {
      const accessToken = getToken(item_id);
      const res = await plaidClient.accountsGet({ access_token: accessToken });
      return { item_id, item: res.data.item, accounts: res.data.accounts };
    })
  );

  // Flatten all accounts into a single list with institution context
  const accounts = responses.flatMap(({ item, accounts }) =>
    accounts.map(acct => ({
      account_id: acct.account_id,
      institution_id: item.institution_id,
      name: acct.name,
      official_name: acct.official_name ?? null,
      type: acct.type,           // depository, credit, loan, investment
      subtype: acct.subtype,     // checking, savings, credit card, student, etc.
      mask: acct.mask ? `****${acct.mask}` : null,
      balance: {
        current: acct.balances.current,
        available: acct.balances.available,
        limit: acct.balances.limit,     // credit limit for credit accounts
        currency: acct.balances.iso_currency_code ?? 'USD',
      },
    }))
  );

  return { accounts, total: accounts.length };
}

// ─── get_balances ─────────────────────────────────────────────────────────────

/**
 * Fetches live balances — hits the bank in real-time per Plaid.
 * Use /accounts/balance/get which forces a live refresh from the institution.
 */
export async function getBalances() {
  const itemIds = getAllItemIds();
  const items = listItems();

  const institutionNames: Record<string, string> = {};
  for (const item of items) {
    institutionNames[item.item_id] = item.institution_name;
  }

  const responses = await Promise.all(
    itemIds.map(async (item_id) => {
      const accessToken = getToken(item_id);
      const res = await plaidClient.accountsBalanceGet({ access_token: accessToken });
      return { item_id, accounts: res.data.accounts };
    })
  );

  const balances = responses.flatMap(({ item_id, accounts }) =>
    accounts.map(acct => ({
      institution: institutionNames[item_id] ?? item_id,
      name: acct.name,
      type: acct.type,
      subtype: acct.subtype,
      mask: acct.mask ? `****${acct.mask}` : null,
      current: acct.balances.current,
      available: acct.balances.available,
      limit: acct.balances.limit,
      currency: acct.balances.iso_currency_code ?? 'USD',
    }))
  );

  return { balances, fetched_at: new Date().toISOString() };
}

// ─── get_net_worth ─────────────────────────────────────────────────────────────

/**
 * Computes net worth from live balances.
 * Assets (depository + investment) minus Liabilities (credit + loan).
 */
export async function getNetWorth() {
  const { balances } = await getBalances();

  let assets = 0;
  let liabilities = 0;
  const assetBreakdown: { name: string; type: string; balance: number }[] = [];
  const liabilityBreakdown: { name: string; type: string; balance: number }[] = [];

  for (const acct of balances) {
    const balance = acct.current ?? 0;
    if (acct.type === 'depository' || acct.type === 'investment') {
      assets += balance;
      assetBreakdown.push({ name: acct.name, type: acct.subtype ?? acct.type, balance });
    } else if (acct.type === 'credit' || acct.type === 'loan') {
      liabilities += balance; // credit balances = amount owed (positive)
      liabilityBreakdown.push({ name: acct.name, type: acct.subtype ?? acct.type, balance });
    }
  }

  return {
    net_worth: Math.round((assets - liabilities) * 100) / 100,
    total_assets: Math.round(assets * 100) / 100,
    total_liabilities: Math.round(liabilities * 100) / 100,
    assets: assetBreakdown,
    liabilities: liabilityBreakdown,
    fetched_at: new Date().toISOString(),
  };
}
