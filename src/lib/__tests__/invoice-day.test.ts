// Production-code test, owner screenshot 2026-12-10 02:12 (Riyadh, UTC+3): the Invoices page «مبيعات اليوم» showed $62
// while that day's sales were $42 (daily closing 12-10 = $42, 8 invoices). The day helpers also accepted the UTC day; at
// 02:12 local the UTC day is still 12-09, so invoice 00111 (12-09 23:05 local, $20) counted as today. On the REAL
// invoice-date-filters module with the device in Asia/Riyadh: today / month / year / one chosen day = the local day only.
process.env.TZ = 'Asia/Riyadh';
import { isInvoiceToday, isInvoiceThisMonth, isInvoiceThisYear, isInvoiceCustomDate, isInvoiceInRange } from '../invoice-date-filters';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };

// The live round-5 invoices (created_at in UTC as the server stores it) and their totals after refunds.
const inv = [
  { n: '00111', at: '2026-12-09T20:05:00+00:00', total: 20 },
  { n: '00112', at: '2026-12-09T21:21:00+00:00', total: 20 },
  { n: '00115', at: '2026-12-09T21:50:00+00:00', total: 3 },
  { n: '00116', at: '2026-12-09T21:54:00+00:00', total: 3 },
  { n: '00118', at: '2026-12-09T22:32:00+00:00', total: 11 },
  { n: '00119', at: '2026-12-09T22:34:00+00:00', total: 5 },
];
const RealDate = Date;
const realNow = Date.now;
const setClock = (iso: string) => {
  const t = new RealDate(iso).getTime();
  class FixedDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(t);
      else super(...(a as ConstructorParameters<typeof Date>));
    }
    static now() { return t; }
  }
  (globalThis as unknown as { Date: DateConstructor }).Date = FixedDate as unknown as DateConstructor;
};
const restoreClock = () => { (globalThis as unknown as { Date: DateConstructor }).Date = RealDate; Date.now = realNow; };

setClock('2026-12-09T23:12:00Z'); // the screenshot: 02:12 on 12-10 in Riyadh
const today = inv.filter(i => isInvoiceToday(i.at));
ok('00111 (12-09 23:05 local) is not today at 12-10 02:12', !today.some(i => i.n === '00111'));
ok('today = the 5 invoices of 12-10 local', today.length === 5);
ok('today\'s sales = $42 (the daily closing), not $62', today.reduce((s, i) => s + i.total, 0) === 42);
ok('an invoice at 00:01 local is today', isInvoiceToday('2026-12-09T21:01:00Z'));
ok('an invoice at 23:59 local the day before is not', !isInvoiceToday('2026-12-09T20:59:00Z'));
ok('a bare date string is its own day', isInvoiceToday('2026-12-10') && !isInvoiceToday('2026-12-09'));
ok('a bad value is never today', !isInvoiceToday('not-a-date') && !isInvoiceToday(null));

// Chosen day / range use the same local day.
ok('chosen day 2026-12-10 includes 00112 (00:21 local)', isInvoiceCustomDate('2026-12-09T21:21:00+00:00', '2026-12-10'));
ok('chosen day 2026-12-09 excludes 00112 (its UTC/ISO date is 12-09)', !isInvoiceCustomDate('2026-12-09T21:21:00+00:00', '2026-12-09'));
ok('chosen day 2026-12-09 includes 00111', isInvoiceCustomDate('2026-12-09T20:05:00+00:00', '2026-12-09'));
ok('range 12-10..12-10 = same local day as the chosen day', isInvoiceInRange('2026-12-09T21:21:00+00:00', '2026-12-10', '2026-12-10'));

// Month / year at a boundary: 2026-12-31 22:30 UTC = 2027-01-01 01:30 local.
setClock('2026-12-31T22:45:00Z'); // 01:45 on 2027-01-01 in Riyadh
ok('month: 2026-12-31 22:00 UTC (= 01:00 local 01-01) is this month on 01-01', isInvoiceThisMonth('2026-12-31T22:00:00Z'));
ok('month: 2026-12-31 20:30 UTC (= 23:30 local 12-31) is not this month on 01-01', !isInvoiceThisMonth('2026-12-31T20:30:00Z'));
ok('year: 23:30 local on 12-31 is not this year on 01-01', !isInvoiceThisYear('2026-12-31T20:30:00Z'));
ok('year: 01:00 local on 01-01 is this year', isInvoiceThisYear('2026-12-31T22:00:00Z'));
restoreClock();

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
