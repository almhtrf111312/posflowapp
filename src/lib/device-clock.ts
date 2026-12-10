/**
 * Device clock check (owner 2026-12-10: «كل العمليات لازم تلتزم بالتاريخ الخاص بالجهاز ... البرنامج يعرف ... التوقيت عنده
 * صحيح ولا لا»).
 *
 * Every operation is dated with the device's own time and time zone (the phone sets both automatically from the network).
 * What can go wrong is a clock set by hand. Each time the server issues the offline-work ticket it returns its own time;
 * the difference to the device clock is measured here (round-trip midpoint, 1-second resolution) and kept on the device.
 * A difference above 3 minutes shows a warning with the size of the gap, so the owner fixes the phone's time (automatic
 * date and time). The app does NOT silently shift the operation times: a stored offset goes stale the moment the clock is
 * corrected, and the server already refuses a time in the future (D-54) and dates an operation it cannot trust at posting.
 */

const SKEW_KEY = 'posflow_clock_skew_v1';
const WARNED_KEY = 'posflow_clock_skew_warned_at';
export const CLOCK_SKEW_LIMIT_MS = 3 * 60 * 1000;
const WARN_EVERY_MS = 6 * 60 * 60 * 1000;

export interface ClockSkew {
  /** server time minus device time, in ms (positive = the device is behind). */
  skewMs: number;
  /** device time of the measurement */
  measuredAt: number;
}

/** Offset of the device clock against a server time read between `sentAtMs` and `receivedAtMs` (device clock). */
export function measureClockSkew(serverEpochMs: number, sentAtMs: number, receivedAtMs: number): number | null {
  if (![serverEpochMs, sentAtMs, receivedAtMs].every(Number.isFinite) || serverEpochMs <= 0 || receivedAtMs < sentAtMs) return null;
  return Math.round(serverEpochMs - (sentAtMs + receivedAtMs) / 2);
}

/** True when the gap is above the limit; the server time has 1-second resolution, so the round trip is allowed for too. */
export function isClockSkewed(skewMs: number | null | undefined, limitMs: number = CLOCK_SKEW_LIMIT_MS): boolean {
  return skewMs != null && Number.isFinite(skewMs) && Math.abs(skewMs) > limitMs;
}

/** Plain warning text for a skewed clock (Arabic / English). */
export function clockSkewMessage(skewMs: number, rtl: boolean): string {
  const minutes = Math.round(Math.abs(skewMs) / 60000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rtl) {
    const size = hours > 0 ? `${hours} ساعة${rest ? ` و${rest} دقيقة` : ''}` : `${minutes} دقيقة`;
    const dir = skewMs > 0 ? 'متأخرة' : 'متقدمة';
    return `ساعة الجهاز ${dir} ${size} عن الوقت الصحيح. فعّل «التاريخ والوقت التلقائي» من إعدادات الهاتف حتى تُسجَّل العمليات بتاريخها الصحيح.`;
  }
  const size = hours > 0 ? `${hours} h${rest ? ` ${rest} min` : ''}` : `${minutes} min`;
  return `The device clock is ${size} ${skewMs > 0 ? 'behind' : 'ahead of'} the correct time. Turn on automatic date and time in the phone settings so operations are dated correctly.`;
}

export function saveClockSkew(skewMs: number, now: number = Date.now()): void {
  try { localStorage.setItem(SKEW_KEY, JSON.stringify({ skewMs, measuredAt: now } satisfies ClockSkew)); } catch { /* ignore */ }
}

export function loadClockSkew(): ClockSkew | null {
  try {
    const raw = localStorage.getItem(SKEW_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return v && Number.isFinite(v.skewMs) && Number.isFinite(v.measuredAt) ? v as ClockSkew : null;
  } catch {
    return null;
  }
}

/** Whether a warning should be shown now (skewed, and none shown in the last 6 hours). Marks it shown. */
export function takeClockWarning(skewMs: number, now: number = Date.now()): boolean {
  if (!isClockSkewed(skewMs)) return false;
  try {
    const last = Number(localStorage.getItem(WARNED_KEY) || 0);
    if (Number.isFinite(last) && now - last >= 0 && now - last < WARN_EVERY_MS) return false;
    localStorage.setItem(WARNED_KEY, String(now));
  } catch { /* storage unavailable: warn anyway */ }
  return true;
}

/** Records a server time reading and shows the warning when the device clock is off (in-app notice only). */
export function noteServerTime(serverEpochSec: number, sentAtMs: number, receivedAtMs: number = Date.now()): void {
  const skew = measureClockSkew(Number(serverEpochSec) * 1000, sentAtMs, receivedAtMs);
  if (skew == null) return;
  // The server time is whole seconds: up to 1 s of the gap is resolution, not drift.
  saveClockSkew(skew, receivedAtMs);
  if (!takeClockWarning(skew, receivedAtMs)) return;
  void import('@/hooks/use-smart-toast').then(({ showSmartToast }) => {
    let rtl = true;
    try { rtl = (localStorage.getItem('posflow_language') || 'ar') === 'ar'; } catch { /* default Arabic */ }
    showSmartToast({
      type: 'warning',
      title: rtl ? 'وقت الجهاز غير مضبوط' : 'Device time is wrong',
      description: clockSkewMessage(skew, rtl),
      duration: 10000,
    });
  }).catch(() => { /* notice only */ });
}
