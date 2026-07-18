/**
 * investments.ts — Investment portfolio tool.
 *
 * Fetches holdings (positions) live from Plaid via /investments/holdings/get.
 * Returns portfolio breakdown including individual positions and totals.
 */

import { plaidClient } from '../plaid/client.js';
import { getAllItemIds, listItems, getToken } from '../tokens.js';

export async function getPortfolio() {
  const itemIds = getAllItemIds();
  const items = listItems();
  const institutionNames: Record<string, string> = {};
  for (const item of items) institutionNames[item.item_id] = item.institution_name;

  const allHoldings: {
    institution: string;
    account_id: string;
    name: string;
    ticker: string | null;
    type: string | null;
    quantity: number | null;
    price: number | null;
    total_value: number | null;
    cost_basis: number | null;
    gain_loss: number | null;
    gain_loss_pct: number | null;
    currency: string;
  }[] = [];

  for (const item_id of itemIds) {
    const accessToken = getToken(item_id);
    try {
      const res = await plaidClient.investmentsHoldingsGet({ access_token: accessToken });
      const { holdings, securities } = res.data;

      // Build security lookup: security_id → security details
      const secMap: Record<string, typeof securities[0]> = {};
      for (const sec of securities) secMap[sec.security_id] = sec;

      for (const holding of holdings) {
        const sec = secMap[holding.security_id];
        const gainLoss = (holding.institution_value != null && holding.cost_basis != null)
          ? holding.institution_value - holding.cost_basis
          : null;
        const gainLossPct = (gainLoss != null && holding.cost_basis)
          ? Math.round((gainLoss / holding.cost_basis) * 1000) / 10
          : null;

        allHoldings.push({
          institution: institutionNames[item_id],
          account_id: holding.account_id,
          name: sec?.name ?? 'Unknown',
          ticker: sec?.ticker_symbol ?? null,
          type: sec?.type ?? null,
          quantity: holding.quantity ?? null,
          price: holding.institution_price ?? null,
          total_value: holding.institution_value ?? null,
          cost_basis: holding.cost_basis ?? null,
          gain_loss: gainLoss != null ? Math.round(gainLoss * 100) / 100 : null,
          gain_loss_pct: gainLossPct,
          currency: holding.iso_currency_code ?? 'USD',
        });
      }
    } catch (err) {
      const msg = String(err);
      if (!msg.includes('PRODUCTS_NOT_SUPPORTED') && !msg.includes('NO_ACCOUNTS')) {
        console.error(`[investments] Error for ${item_id}:`, msg);
      }
    }
  }

  // Sort by total value descending
  allHoldings.sort((a, b) => (b.total_value ?? 0) - (a.total_value ?? 0));

  const totalValue = allHoldings.reduce((sum, h) => sum + (h.total_value ?? 0), 0);
  const totalCostBasis = allHoldings.reduce((sum, h) => sum + (h.cost_basis ?? 0), 0);

  return {
    holdings: allHoldings,
    total_value: Math.round(totalValue * 100) / 100,
    total_cost_basis: Math.round(totalCostBasis * 100) / 100,
    total_gain_loss: Math.round((totalValue - totalCostBasis) * 100) / 100,
    fetched_at: new Date().toISOString(),
  };
}
