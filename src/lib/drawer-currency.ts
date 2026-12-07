// D-44 (owner decision 2026-12-07 «رفض + صرف عملة»): a cash-out can never take a currency below zero in an open drawer.
// The server refuses it (trigger b_guard_drawer_currency, migration 20261207120000) with a message tagged "(D-44)"; paying
// in a currency the drawer does not hold needs a currency exchange first (record_shift_fx_atomic).
// This module is the client side of the rule:
//  - the same balance per currency on the device (opening + sales + deposits - expenses - withdrawals, in currency units),
//    used to refuse an offline cash-out before it is queued (the server stays the authority online);
//  - recognising the refusal, so the queue parks a queued operation refused this way for the owner's manual
//    reconciliation (like F-20) instead of retrying or dropping it: after an exchange the owner retries it.
import { round8 } from './money-engine';
import type { ShiftCurrenciesMap } from './cashbox-store';

export const DRAWER_CURRENCY_TAG = '(D-44)';

/** The server (or the device) refused a cash-out because the drawer does not hold that much of the currency. */
export function isDrawerCurrencyRefusal(message: unknown): boolean {
  return String(message ?? '').includes(DRAWER_CURRENCY_TAG);
}

/** Refusals the queue parks for manual reconciliation instead of retrying or dropping them: closed shift (F-20), D-44. */
export function isReconciliationRefusal(message: unknown): boolean {
  const m = String(message ?? '');
  return m.includes('(F-20)') || m.includes(DRAWER_CURRENCY_TAG);
}

/**
 * Balance of one currency in a drawer's per-currency totals, in that currency's units.
 * null = unknown (no per-currency totals on this device): the caller does not refuse, the server decides.
 */
export function drawerCurrencyBalance(currencies: ShiftCurrenciesMap | null | undefined, code: string): number | null {
  if (!currencies || typeof currencies !== 'object') return null;
  const wanted = String(code || 'USD').trim().toUpperCase();
  const key = Object.keys(currencies).find(k => k.trim().toUpperCase() === wanted);
  const c = key ? currencies[key] : undefined;
  if (!c) return 0;
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return round8(n(c.opening) + n(c.sales) + n(c.deposits) - n(c.expenses) - n(c.withdrawals));
}

const fmt2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

/** The refusal text (same wording as the server's). */
export function drawerCurrencyRefusalMessage(code: string, available: number, requested: number): string {
  const c = String(code || 'USD').trim().toUpperCase();
  return `رصيد ${c} في الدرج لا يكفي: المتاح ${fmt2(Math.max(available, 0))}، المطلوب ${fmt2(requested)} — سجّل تحويل عملة أولاً ${DRAWER_CURRENCY_TAG}`;
}

/**
 * The refusal for paying `amount` (in units of `code`) out of a drawer with these totals, or null when it is allowed
 * or the balance is unknown. Same tolerance as the server (half a cent).
 */
export function drawerCurrencyRefusal(
  currencies: ShiftCurrenciesMap | null | undefined,
  code: string,
  amount: number,
): string | null {
  const requested = Number(amount);
  if (!Number.isFinite(requested) || requested <= 0) return null;
  const balance = drawerCurrencyBalance(currencies, code);
  if (balance === null) return null;
  if (round8(balance - requested) < -0.005) return drawerCurrencyRefusalMessage(code, balance, requested);
  return null;
}
