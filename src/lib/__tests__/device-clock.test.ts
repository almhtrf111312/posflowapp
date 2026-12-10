// Owner 2026-12-10: the app must know whether the device time is right. Runs the REAL module (src/lib/device-clock.ts)
// that offline-lease.ts feeds with the server time of each offline-work ticket.
const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};
import { measureClockSkew, isClockSkewed, clockSkewMessage, saveClockSkew, loadClockSkew, takeClockWarning } from '../device-clock';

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

console.log(`\nPassed Cases: ${passed}`);
console.log(`Failed Cases: ${failed}`);
process.exit(failed ? 1 : 0);
