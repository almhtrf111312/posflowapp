// Round 6 (2026-12-10): «today» is the store's local calendar day, not the UTC day. At 00:30 in Riyadh (UTC+3) the UTC day is
// still yesterday: a debt due «yesterday» was not shown as overdue for the first 3 hours of the day, and a new debt's default due
// date could be one day short. Runs the production debts-store with the device clock at 2026-12-11 00:30 Riyadh time.
/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.TZ = 'Asia/Riyadh';
const g: any = globalThis;
const store = new Map<string, string>();
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)); }, removeItem: (k: string) => { store.delete(k); } };
g.window = g.window || { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
const RealDate = Date;
const NOW = new RealDate('2026-12-10T21:30:00Z').getTime(); // 2026-12-11 00:30 in Riyadh
class FakeDate extends RealDate {
  constructor(...a: any[]) { if (a.length === 0) super(NOW); else super(...(a as [any])); }
  static now() { return NOW; }
}
g.Date = FakeDate;

let passed = 0, failed = 0;
const ok = (name: string, cond: boolean, info = '') => { if (cond) passed++; else { failed++; console.log(`FAIL ${name} ${info}`); } };

async function run() {
  const ds = await import('../debts-store');
  store.set('posflow_debts_v1', JSON.stringify([
    { id: 'a', invoiceId: 'INV-1', customerName: 'x', totalDebt: 10, totalPaid: 0, remainingDebt: 10, status: 'due', dueDate: '2026-12-10' },
    { id: 'b', invoiceId: 'INV-2', customerName: 'y', totalDebt: 10, totalPaid: 0, remainingDebt: 10, status: 'due', dueDate: '2026-12-11' },
  ]));
  const list = ds.loadDebts();
  ok('a debt due yesterday (local) is overdue at 00:30', list.find(d => d.id === 'a')?.status === 'overdue', list.find(d => d.id === 'a')?.status);
  ok('a debt due today (local) is not overdue', list.find(d => d.id === 'b')?.status === 'due', list.find(d => d.id === 'b')?.status);
  const created = ds.addDebtFromInvoice('INV-3', 'z', '', 5);
  ok('the default due date is 30 local days from today (2027-01-10)', created.dueDate === '2027-01-10', created.dueDate);
  console.log(`${failed ? 'FAIL' : 'PASS'} local-day-dates: ${passed} passed, ${failed} failed`);
  console.log(`Passed Cases: ${passed}`);
  console.log(`Failed Cases: ${failed}`);
  process.exit(failed ? 1 : 0);
}
void run();
