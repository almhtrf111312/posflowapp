// W-6 (owner 2026-12-07, migration 20261207080000): a product's prices/cost and a partner's data are written only through
// server functions (product_update_prices_atomic, partner_save_atomic); the app can no longer write those columns directly.
// Pure helpers shared by the cloud modules and the offline queue replay.

/** The product columns that only product_update_prices_atomic may change. */
export const PRODUCT_PRICE_KEYS = ['cost_price', 'sale_price', 'bulk_cost_price', 'bulk_sale_price', 'labor_cost'] as const;

/** Splits a products update into the plain fields and the price fields (null when the update has no price). */
export function splitPriceUpdate(
  updates: Record<string, unknown>,
): { rest: Record<string, unknown>; prices: Record<string, number> | null } {
  const rest: Record<string, unknown> = { ...updates };
  const prices: Record<string, number> = {};
  for (const k of PRODUCT_PRICE_KEYS) {
    if (!(k in rest)) continue;
    const v = rest[k];
    delete rest[k];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) prices[k] = n;
  }
  return { rest, prices: Object.keys(prices).length > 0 ? prices : null };
}

/** Queue replay: a new item carries `prices`; an item queued by an older version carries the prices inside `updates`. */
export function pricesFromQueue(
  data: { prices?: Record<string, number> | null }, rest: Record<string, unknown>,
): { rest: Record<string, unknown>; prices: Record<string, number> | null } {
  const split = splitPriceUpdate(rest);
  const merged = { ...(split.prices || {}), ...(data.prices && typeof data.prices === 'object' ? data.prices : {}) };
  return { rest: split.rest, prices: Object.keys(merged).length > 0 ? merged : null };
}

/** Partner columns that move only through the partner money functions (deposit, withdrawal, profit). */
export const PARTNER_MONEY_KEYS = [
  'initial_capital', 'current_capital', 'confirmed_profit', 'pending_profit', 'pending_profit_details', 'current_balance',
  'total_withdrawn', 'total_profit_earned', 'profit_history', 'expense_history', 'capital_history', 'withdrawal_history',
] as const;

const PARTNER_PROFILE_KEYS = [
  'name', 'phone', 'email', 'share_percentage', 'expense_share_percentage', 'category_shares', 'access_all', 'joined_date',
] as const;

/** The fields partner_save_atomic edits (name, contact, shares, access, joined date). Money keys are dropped: on an
 *  existing partner a changed money value is refused, so a queued replay must never carry them. */
export function partnerProfileFields(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PARTNER_PROFILE_KEYS) if (row[k] !== undefined) out[k] = row[k];
  return out;
}

/** Fields for creating a partner: the profile plus the starting capital and its history entry only (every other money
 *  field starts at 0 on the server). */
export function partnerCreateFields(row: Record<string, unknown>): Record<string, unknown> {
  const out = partnerProfileFields(row);
  const initial = Number(row.initial_capital) || 0;
  const current = Number(row.current_capital) || 0;
  if (initial !== 0) out.initial_capital = initial;
  if (current !== 0) out.current_capital = current;
  if (Array.isArray(row.capital_history) && row.capital_history.length > 0) out.capital_history = row.capital_history;
  return out;
}
