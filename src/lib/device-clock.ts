/**
 * Device clock check (owner 2026-12-10: «كل العمليات لازم تلتزم بالتاريخ الخاص بالجهاز ... البرنامج يعرف ... التوقيت عنده
 * صحيح ولا لا»).
 *
 * Every operation is dated with the device's own time and time zone (the phone sets both automatically from the network).
 * What can go wrong is a clock set by hand. Each time the server issues the offline-work ticket it returns its own time;
 * the difference to the device clock is measured here (round-trip midpoint, 1-second resolution) and kept on the device.
 * A difference above 3 minutes shows a warning with the size of the gap, so the owner fixes the phone's time (automatic
 * date and time).
 *
 * D-57 (owner 2026-12-10: «فعّل التصحيح التلقائي لوقت الجهاز»): above the same limit the app ALSO corrects the times it
 * stamps on operations (sale time, queue time = the time stored on the cloud, quick purchase day, "today"): device time +
 * the measured gap (`deviceNowMs`). Below the limit nothing is shifted. Guard against a stale gap: when, in the same app
 * session, the device clock jumps by about the measured gap in its direction (the owner fixed the phone), the gap is no
 * longer applied; the next server contact measures again. Known limit: a clock fixed while the app was closed AND offline
 * keeps the old gap until the next server contact (the server still refuses future times, D-54).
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
  /** device time minus the session's monotonic clock at the measurement (detects a clock changed later in the session) */
  anchor?: number;
  /** app session that measured it (the monotonic clock restarts with every session) */
  session?: string;
}

/** One id per app session (page load). */
const SESSION_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
/** A gap larger than this is not a clock setting (bad reading): never applied. */
const MAX_CORRECTION_MS = 400 * 24 * 60 * 60 * 1000;

function monotonicNow(): number | null {
  try {
    return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : null;
  } catch {
    return null;
  }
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
    return `ساعة الجهاز ${dir} ${size} عن الوقت الصحيح. البرنامج يصحّح وقت العمليات تلقائياً، لكن فعّل «التاريخ والوقت التلقائي» من إعدادات الهاتف.`;
  }
  const size = hours > 0 ? `${hours} h${rest ? ` ${rest} min` : ''}` : `${minutes} min`;
  return `The device clock is ${size} ${skewMs > 0 ? 'behind' : 'ahead of'} the correct time. The app corrects operation times automatically; still, turn on automatic date and time in the phone settings.`;
}

export function saveClockSkew(skewMs: number, now: number = Date.now(), mono: number | null = monotonicNow()): void {
  const v: ClockSkew = { skewMs, measuredAt: now };
  if (mono != null && Number.isFinite(mono)) { v.anchor = now - mono; v.session = SESSION_ID; }
  try { localStorage.setItem(SKEW_KEY, JSON.stringify(v)); } catch { /* ignore */ }
}

/**
 * The correction applied to the device clock now, in ms (0 = none): the measured gap when it is above the limit, unless the
 * clock was evidently fixed since (same session, the device clock jumped by 0.5x..1.5x the gap in its direction).
 */
export function activeClockOffset(
  skew: ClockSkew | null = loadClockSkew(),
  now: number = Date.now(),
  mono: number | null = monotonicNow(),
  session: string = SESSION_ID,
): number {
  if (!skew || !isClockSkewed(skew.skewMs) || Math.abs(skew.skewMs) > MAX_CORRECTION_MS) return 0;
  if (skew.session === session && skew.anchor != null && Number.isFinite(skew.anchor) && mono != null && Number.isFinite(mono)) {
    const jump = (now - mono) - skew.anchor; // how far the device clock moved against the monotonic clock since then
    const gap = Math.abs(skew.skewMs);
    if (Math.sign(jump) === Math.sign(skew.skewMs) && Math.abs(jump) >= gap / 2 && Math.abs(jump) <= gap * 1.5) return 0;
  }
  return skew.skewMs;
}

/** The corrected device time in ms (device clock + active correction). Use it for every time stamped on an operation. */
export function deviceNowMs(now: number = Date.now()): number {
  return now + activeClockOffset(loadClockSkew(), now);
}

/** The corrected device time as a Date (its local day/time follows the device time zone). */
export function deviceNow(): Date {
  return new Date(deviceNowMs());
}

/** The corrected device time as ISO. */
export function deviceNowIso(): string {
  return new Date(deviceNowMs()).toISOString();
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
