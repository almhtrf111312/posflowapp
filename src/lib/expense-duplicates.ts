/**
 * Duplicate expense notice (owner decision 2026-12-10: «إذا صار مصروفين نفس الاسم ونفس القيمة بنفس التوقيت ... يظهر له تنبيه
 * بالإشعارات ... بطاقة إنه هذا المصروف تكرر ... موافق أو تراجع»).
 *
 * Two active (not reversed) expenses are a possible duplicate when they have the same name (custom name, else the type
 * label), the same amount (USD and the original currency amount) and were recorded within 10 minutes of each other. A
 * fixed (recurring) expense paid twice on the same day is also flagged whatever the time between them (the case of two
 * devices paying the same due item). Nothing is changed automatically: the owner keeps both («موافق», remembered on this
 * device) or reverses one through the normal atomic expense reversal.
 */
import type { Expense } from './cloud/expenses-cloud';
import { round8 } from './money-engine';

export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
const ACK_KEY = 'posflow_expense_duplicates_ok_v1';
const NOTIFIED_KEY = 'posflow_expense_duplicates_notified_v1';
const RECURRING_MARK = 'مصروف ثابت متكرر';

export interface DuplicateExpensePair {
  /** Stable key of the pair (both ids, sorted). */
  key: string;
  /** The one recorded first. */
  first: Expense;
  /** The one recorded later — the one offered for reversal. */
  second: Expense;
}

export function duplicatePairKey(a: string, b: string): string {
  return [String(a), String(b)].sort().join('|');
}

function nameKey(e: Expense): string {
  return String(e.customType || e.typeLabel || e.type || '').trim().toLowerCase();
}

function amountKey(e: Expense): string {
  const ccy = String(e.originalCurrency || 'USD').trim().toUpperCase() || 'USD';
  const original = e.originalAmount != null && Number.isFinite(Number(e.originalAmount)) ? round8(Number(e.originalAmount)) : round8(Number(e.amount) || 0);
  return `${round8(Number(e.amount) || 0)}|${ccy}|${original}`;
}

function isRecurringPayment(e: Expense): boolean {
  return String(e.notes || '').includes(RECURRING_MARK);
}

function timeOf(e: Expense): number {
  const t = Date.parse(String(e.createdAt || ''));
  return Number.isFinite(t) ? t : NaN;
}

/** Possible duplicates among the given expenses, newest pair first; pairs in `acknowledged` are left out. */
export function findDuplicateExpenses(expenses: Expense[], acknowledged: Iterable<string> = [], windowMs: number = DUPLICATE_WINDOW_MS): DuplicateExpensePair[] {
  const ack = new Set(acknowledged);
  const groups = new Map<string, Expense[]>();
  for (const e of expenses || []) {
    if (!e || e.is_reversed || !(Number(e.amount) > 0) || !Number.isFinite(timeOf(e))) continue;
    const k = `${nameKey(e)}#${amountKey(e)}`;
    if (!nameKey(e)) continue;
    const list = groups.get(k);
    if (list) list.push(e); else groups.set(k, [e]);
  }
  const pairs: DuplicateExpensePair[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => timeOf(a) - timeOf(b));
    for (let i = 1; i < list.length; i++) {
      const first = list[i - 1];
      const second = list[i];
      const close = timeOf(second) - timeOf(first) <= windowMs;
      const sameDayRecurring = isRecurringPayment(first) && isRecurringPayment(second) && String(first.date) === String(second.date);
      if (!close && !sameDayRecurring) continue;
      const key = duplicatePairKey(first.id, second.id);
      if (ack.has(key)) continue;
      pairs.push({ key, first, second });
    }
  }
  return pairs.sort((a, b) => timeOf(b.second) - timeOf(a.second));
}

function readKeys(storageKey: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function addKey(storageKey: string, key: string): void {
  try {
    const keys = readKeys(storageKey).filter(k => k !== key);
    keys.push(key);
    localStorage.setItem(storageKey, JSON.stringify(keys.slice(-300)));
  } catch { /* storage unavailable: the card simply shows again */ }
}

/** Pairs the owner kept («موافق») on this device. */
export function acknowledgedDuplicateKeys(): string[] {
  return readKeys(ACK_KEY);
}

export function acknowledgeDuplicate(key: string): void {
  addKey(ACK_KEY, key);
}

/** Pairs not yet announced by a notification on this device; marks them as announced. */
export function takeUnannouncedDuplicates(pairs: DuplicateExpensePair[]): DuplicateExpensePair[] {
  const seen = new Set(readKeys(NOTIFIED_KEY));
  const fresh = pairs.filter(p => !seen.has(p.key));
  for (const p of fresh) addKey(NOTIFIED_KEY, p.key);
  return fresh;
}
