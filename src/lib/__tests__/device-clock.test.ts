// Owner 2026-12-10: the app must know whether the device time is right. Runs the REAL module (src/lib/device-clock.ts)
// that offline-lease.ts feeds with the server time of each offline-work ticket.
const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};
import { measureClockSkew, isClockSkewed, clockSkewMessage, saveClockSkew, loadClockSkew, takeClockWarning, activeClockOffset, deviceNowMs } from '../device-clock';
import { queuedOccurredAt } from '../occurred-at';
import { getTodayLocal, toLocalDateString } from '../date-utils';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };

const t0 = Date.parse('2026-12-10T21:00:00Z');
ok('device on time (server read mid round trip) -> skew 0', measureClockSkew(t0 + 500, t0, t0 + 1000) === 0);
const ahead = measureClockSkew(t0, t0 + 3 * 3600e3, t0 + 3 * 3600e3 + 400)!;
ok('device 3 h ahead -> skew about -3 h', Math.abs(ahead + 3 * 3600e3) < 1000);
ok('3 h ahead is flagged', isClockSkewed(ahead));
ok('2 minutes off is not flagged (limit 3 min)', !isClockSkewed(2 * 60e3) && !isClockSkewed(-2 * 60e3));
ok('4 minutes behind is flagged', isClockSkewed(4 * 60e3));
ok('invalid reading -> null (nothing recorded)', measureClockSkew(NaN, t0, t0) === null && measureClockSkew(t0, t0 + 10, t0) === null);
ok('Arabic message: ahead 3 hours', clockSkewMessage(ahead, true).includes('متقدمة') && clockSkewMessage(ahead, true).includes('3 ساعة'));
ok('Arabic message: behind 5 minutes', clockSkewMessage(5 * 60e3, true).includes('متأخرة 5 دقيقة'));
ok('English message names the direction', clockSkewMessage(-90 * 60e3, false).includes('1 h 30 min ahead'));
saveClockSkew(ahead, t0);
ok('the measurement is kept on the device', loadClockSkew()?.skewMs === ahead);
ok('warning shown once, then not again within 6 hours', takeClockWarning(ahead, t0) && !takeClockWarning(ahead, t0 + 3600e3));
ok('warning again after 6 hours', takeClockWarning(ahead, t0 + 7 * 3600e3));
ok('no warning when the clock is right', !takeClockWarning(30e3, t0 + 20 * 3600e3));

// D-57 (owner 2026-12-10: «فعّل التصحيح التلقائي لوقت الجهاز»): the stamped time = device clock + the measured gap.
const H3 = 3 * 3600e3;
const S = 'session-a';
// measured at device time t0+3h (device 3 h ahead), monotonic clock 1000 ms -> anchor = device - monotonic
const m = { skewMs: -H3, measuredAt: t0 + H3, anchor: t0 + H3 - 1000, session: S };
ok('correction: device 3 h ahead -> -3 h applied', activeClockOffset(m, t0 + H3 + 60e3, 61000, S) === -H3);
ok('correction: gap under 3 minutes -> nothing shifted', activeClockOffset({ ...m, skewMs: -2 * 60e3 }, t0, 1000, S) === 0);
ok('correction: owner fixed the clock in this session (jumped back 3 h) -> no longer applied',
  activeClockOffset(m, t0 + 60e3, 61000, S) === 0);
ok('correction: device slept (clock moved forward, gap is backward) -> still applied',
  activeClockOffset(m, t0 + H3 + 5 * 3600e3, 61000, S) === -H3);
ok('correction: a later app session (monotonic clock restarted) -> applied until the next server reading',
  activeClockOffset(m, t0 + H3 + 3600e3, 50, 'session-b') === -H3);
ok('correction: no reading -> nothing shifted', activeClockOffset(null, t0, 1000, S) === 0);
ok('correction: absurd reading (over 400 days) -> nothing shifted', activeClockOffset({ ...m, skewMs: -500 * 24 * H3 }, t0, 1000, S) === 0);
ok('correction: device 10 min behind -> +10 min applied', activeClockOffset({ skewMs: 10 * 60e3, measuredAt: t0 }, t0, null, S) === 10 * 60e3);
saveClockSkew(-H3);
const now = Date.now();
ok('deviceNowMs = device clock - 3 h with the saved reading', Math.abs(deviceNowMs(now) - (now - H3)) < 5);
ok('"today" follows the corrected device time', getTodayLocal() === toLocalDateString(new Date(Date.now() - H3)));
ok('queue: the corrected time (occurredAt) is what goes to the cloud',
  queuedOccurredAt({ occurredAt: '2026-12-10T18:00:00.000Z', createdAt: '2026-12-10T21:00:00.000Z' }) === '2026-12-10T18:00:00.000Z');
ok('queue: an older operation without occurredAt keeps its queue time',
  queuedOccurredAt({ createdAt: '2026-12-10T21:00:00.000Z' }) === '2026-12-10T21:00:00.000Z');
ok('message says times are corrected automatically', clockSkewMessage(-H3, true).includes('يصحّح وقت العمليات تلقائياً'));

console.log(`\nPassed Cases: ${passed}`);
console.log(`Failed Cases: ${failed}`);
process.exit(failed ? 1 : 0);
