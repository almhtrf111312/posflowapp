// Date-range helpers for the invoices list filters.

export const getLocalDateString = (d: Date = new Date()) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export type DateQuickFilter = 'today' | 'week' | 'month' | 'year' | 'all' | 'custom';

/**
 * The device-local calendar day of an invoice time (YYYY-MM-DD), or null. A bare date string is already a day.
 * Owner screenshot 2026-12-10 02:12 (UTC+3): «مبيعات اليوم» showed $62 while the day's sales were $42 — the old checks
 * also accepted the UTC day, and at 02:12 local the UTC day is still yesterday, so yesterday's invoices counted as
 * today. Days are local only, the same day the reports and the daily closing use.
 */
const localDayOf = (createdAt?: string | null): string | null => {
  if (!createdAt) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(createdAt)) return createdAt;
  const d = new Date(createdAt);
  return isNaN(d.getTime()) ? null : getLocalDateString(d);
};

/** Invoice made today (device-local day). */
export function isInvoiceToday(createdAt?: string | null): boolean {
  const day = localDayOf(createdAt);
  return day !== null && day === getLocalDateString(new Date());
}

/**
 * فحص مطابقة تاريخ الفاتورة خلال آخر 7 أيام
 */
export function isInvoiceThisWeek(createdAt?: string | null): boolean {
  if (!createdAt) return false;
  try {
    const invDate = new Date(createdAt);
    if (isNaN(invDate.getTime())) return false;
    const now = new Date();
    const diffMs = now.getTime() - invDate.getTime();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    if (diffMs >= -86400000 && diffMs <= sevenDaysMs) {
      return true;
    }
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    weekAgo.setHours(0, 0, 0, 0);
    if (invDate >= weekAgo) {
      return true;
    }
  } catch { /* intentionally empty */ }
  return false;
}

/**
 * فحص مطابقة تاريخ الفاتورة للشهر الحالي
 */
export function isInvoiceThisMonth(createdAt?: string | null): boolean {
  if (!createdAt) return false;
  try {
    const invDate = new Date(createdAt);
    if (isNaN(invDate.getTime())) return false;
    const now = new Date();
    if (invDate.getFullYear() === now.getFullYear() && invDate.getMonth() === now.getMonth()) {
      return true;
    }
    // (local month only: the UTC month counted the last hours of the previous month as this month)
  } catch { /* intentionally empty */ }
  return false;
}

/**
 * فحص مطابقة تاريخ الفاتورة للسنة الحالية
 */
export function isInvoiceThisYear(createdAt?: string | null): boolean {
  if (!createdAt) return false;
  try {
    const invDate = new Date(createdAt);
    if (isNaN(invDate.getTime())) return false;
    const now = new Date();
    if (invDate.getFullYear() === now.getFullYear()) {
      return true;
    }
    // (local year only, like the month)
  } catch { /* intentionally empty */ }
  return false;
}

/**
 * فحص مطابقة تاريخ الفاتورة مع تاريخ مخصص محدد
 */
export function isInvoiceCustomDate(createdAt?: string | null, targetDate?: string): boolean {
  if (!createdAt || !targetDate) return true;
  // Local day only (an ISO time starting with the date, or its UTC day, can be the day before or after locally).
  return localDayOf(createdAt) === targetDate;
}

/**
 * فحص مطابقة تاريخ الفاتورة ضمن نطاق زمني (من تاريخ إلى تاريخ)
 */
export function isInvoiceInRange(createdAt?: string | null, from?: string, to?: string): boolean {
  if (!createdAt) return false;
  if (!from && !to) return true;
  try {
    const invDate = getLocalDateString(new Date(createdAt));
    if (from && invDate < from) return false;
    if (to && invDate > to) return false;
    return true;
  } catch {
    return false;
  }
}
