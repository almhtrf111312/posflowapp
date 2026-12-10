/**
 * Partner currency rules (docs/FINANCE_LAW.md D-10). The accounting base is USD.
 *
 *  - Capital is held in USD at the deposit. A capital withdrawal in a foreign currency is valued at the ORIGINAL
 *    deposit rate: the weighted rate over the partner's capital deposits in that currency (sum of original amounts /
 *    sum of USD); with no capital deposit in that currency, at today's rate (owner 2026-12-06).
 *  - Profit is held in USD. A profit withdrawal in a foreign currency is valued at TODAY's rate for that currency.
 *
 * The server (partner_withdrawal_atomic, migration 20261123075000) is the authority; these helpers only keep the
 * screen and the request consistent with it.
 */

export interface CapitalHistoryLike {
  type?: string;
  amount?: number;
  originalAmount?: number;
  /** Deposit currency (recorded by partner_deposit_atomic since 2026-11-05). */
  currency?: string;
  /** 'capital' or 'balance' (a deposit to the partner's balance is not capital). */
  target?: string;
}

// F-02: USD amounts keep 8 decimals, like partner_withdrawal_atomic (round(_original_amount / rate, 8)); 4 decimals
// made the on-screen/local figure differ from the posted one (external audit 2026-12-06).
const round8 = (n: number) => Math.round(n * 1e8) / 1e8;

/** Currency of a capital deposit. Old rows without it: USD when original = USD amount, else the requested currency. */
const depositCurrency = (h: CapitalHistoryLike, requested: string): string => {
  const c = (h.currency || '').trim().toUpperCase();
  if (c) return c;
  return Number(h.originalAmount) === Number(h.amount) ? 'USD' : requested;
};

/**
 * Weighted original rate of the partner's CAPITAL deposits made in `currency` (foreign units per USD); 0 when there is none.
 * Gemini audit ACC-01 (2026-12-06): deposits of other currencies and deposits to the balance are not mixed in (mixing a USD
 * and a TRY deposit gave 17.5 instead of 34). The server (partner_withdrawal_atomic) applies the same rule.
 */
export function capitalOriginalRate(history: CapitalHistoryLike[] | null | undefined, currency?: string): number {
  const requested = (currency || '').trim().toUpperCase();
  let usd = 0;
  let original = 0;
  for (const h of history ?? []) {
    if (h.type !== 'deposit') continue;
    if ((h.target || 'capital') !== 'capital') continue;
    if (requested && depositCurrency(h, requested) !== requested) continue;
    const a = Number(h.amount) || 0;
    const o = Number(h.originalAmount) || 0;
    if (a > 0 && o > 0) {
      usd += a;
      original += o;
    }
  }
  return usd > 0 ? original / usd : 0;
}

/**
 * Rate used for a capital withdrawal in a foreign currency (owner 2026-12-06, migration 20261207020000): the original
 * rate of the partner's capital deposits in that currency; when the partner never deposited capital in it, TODAY's
 * rate. 0 = no usable rate (refuse; never value at 1). The server applies the same rule.
 */
export function capitalWithdrawalRate(
  history: CapitalHistoryLike[] | null | undefined,
  currency: string,
  todayRate: number | null | undefined,
): { rate: number; source: 'original' | 'today' | 'none' } {
  const original = capitalOriginalRate(history, currency);
  if (original > 0) return { rate: original, source: 'original' };
  const today = Number(todayRate);
  if (Number.isFinite(today) && today > 0) return { rate: today, source: 'today' };
  return { rate: 0, source: 'none' };
}

/** USD taken from capital for a foreign-currency amount, at the original deposit rate. */
export function capitalUsdFromForeign(originalAmount: number, capitalRate: number): number {
  return capitalRate > 0 ? round8(originalAmount / capitalRate) : 0;
}

/** Foreign amount that the whole capital is worth at its original deposit rate. */
export function capitalMaxInForeign(capitalUsd: number, capitalRate: number): number {
  return capitalRate > 0 ? Math.round(capitalUsd * capitalRate * 100) / 100 : 0;
}

/**
 * «Withdraw all» amount in the withdrawal currency. The server refuses an amount above the balance with no tolerance, so the
 * button never rounds up: USD keeps the exact 8-decimal balance; another currency is floored to its decimals (round 6).
 */
export function withdrawAllAmount(amountInCurrency: number, code: string, decimals: number): number {
  const n = Number(amountInCurrency);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (String(code || '').toUpperCase() === 'USD') return round8(n);
  const f = 10 ** Math.max(0, Math.trunc(decimals) || 0);
  return Math.floor(round8(n * f)) / f;
}

/** USD taken from profit for a foreign-currency amount, at today's rate. */
export function profitUsdFromForeign(originalAmount: number, todayRate: number): number {
  return todayRate > 0 ? round8(originalAmount / todayRate) : 0;
}

/**
 * A partner is never hard-deleted while money is still on their account (invariant 3: history is kept, nothing owed is
 * lost; found in the external-audit follow-up 2026-12-06): remaining capital, profit balance or pending profit (still
 * waiting for debts to be paid — deleting the partner would orphan it). Returns the refusal message, or null.
 */
export function partnerDeleteRefusal(p: { currentCapital?: number | null; currentBalance?: number | null; pendingProfit?: number | null }): string | null {
  const open = [p.currentCapital, p.currentBalance, p.pendingProfit].some(v => Math.abs(Number(v) || 0) > 0.005);
  return open
    ? 'لا يمكن حذف شريك ما زال له رأس مال أو رصيد أرباح أو أرباح معلّقة. اسحبها أو سوِّها أولاً حتى لا يضيع حقه من السجلات.'
    : null;
}
