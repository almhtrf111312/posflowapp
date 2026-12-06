// ACC-03 (external audit 2026-12-06; owner: «فواتير الصيانة كمان صلحها ... نفذها»). Runs the REAL module used by the
// maintenance panel and the queue replay: src/lib/cloud/maintenance-invoice-atomic.ts (+ saleAtForPosting of the POS sale).
// The server side (one transaction, idempotent, F-20, partner profit, debt, drawer) is golden MNT (migration 20261207030000).
import { buildMaintenanceOperation, maintenanceRpcArgs, maintenanceShiftRefusal } from '../cloud/maintenance-invoice-atomic';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
// saleAtForPosting (pos-sale-atomic.ts) is passed in by the processor; the same rule here: only a posting > 2 minutes late carries its time
const posting = (now: number) => (s: string | null | undefined) => { if (!s) return null; const t = Date.parse(s); return Number.isFinite(t) && now - t > 120000 ? new Date(t).toISOString() : null; };

const now = Date.parse('2026-12-06T10:00:00Z');
const base = { customerName: '', servicePrice: 50.123456789, partsCost: 20, description: 'شاشة - هاتف', currency: 'USD', exchangeRate: 1, drawerShiftId: 'shift-1' };
const cash = buildMaintenanceOperation({ ...base, paymentType: 'cash' }, 'op-cash-1', new Date(now).toISOString());
const a1 = maintenanceRpcArgs(cash, posting(now));
ok('cash USD: price keeps 8 decimals (F-02, was rounded to 2)', a1._service_price === 50.12345679);
ok('cash USD: rate 1, drawer = the open shift, received amount = price', a1._exchange_rate === 1 && a1._shift_id === 'shift-1' && a1._currency_amount === 50.12345679);
ok('cash: operation id carried for idempotency', a1._operation_id === 'op-cash-1');
ok('posted right away: no sale time sent (server time)', a1._sale_at === null);
ok('posted 3 hours later: the original time is sent', maintenanceRpcArgs(cash, posting(now + 3 * 3600e3))._sale_at === '2026-12-06T10:00:00.000Z');
ok('pending invoice on the device: maintenance, paid, profit = price - parts, line category صيانة',
  cash.bundle.type === 'maintenance' && cash.bundle.status === 'paid' && Math.abs(Number(cash.bundle.profit) - 30.12345679) < 1e-9
  && (cash.bundle.items as { category: string; costPrice: number }[])[0].category === 'صيانة' && (cash.bundle.items as { costPrice: number }[])[0].costPrice === 20);
ok('empty customer name -> the default label on the device, empty to the server (the server applies the same label)',
  cash.bundle.customerName === 'فاتورة صيانة نقدي' && a1._customer_name === '');

const debt = buildMaintenanceOperation({ ...base, paymentType: 'debt', customerName: ' Repair Client ' }, 'op-debt-1', new Date(now).toISOString());
const a2 = maintenanceRpcArgs(debt, posting(now));
ok('credit: never posts to the drawer (no shift, no received amount)', a2._shift_id === null && a2._currency_amount === null && a2._payment_type === 'debt');
ok('credit: pending on the device, name trimmed', debt.bundle.status === 'pending' && a2._customer_name === 'Repair Client');

const tr = buildMaintenanceOperation({ ...base, paymentType: 'cash', servicePrice: 50, currency: 'try', exchangeRate: 34 }, 'op-try-1', new Date(now).toISOString());
const a3 = maintenanceRpcArgs(tr, posting(now));
ok('TRY: rate 34 and 1,700 TRY received for 50 USD', a3._currency === 'TRY' && a3._exchange_rate === 34 && a3._currency_amount === 1700 && tr.bundle.totalInCurrency === 1700);
const a4 = maintenanceRpcArgs(buildMaintenanceOperation({ ...base, paymentType: 'cash', currency: 'TRY', exchangeRate: 0 }, 'op-try-2', new Date(now).toISOString()), posting(now));
ok('a foreign currency without a rate is sent as null (the server refuses it, F-05; never 1)', a4._exchange_rate === null);
ok('negative parts cost is clamped to 0', maintenanceRpcArgs(buildMaintenanceOperation({ ...base, paymentType: 'cash', partsCost: -5 }, 'op-x', new Date(now).toISOString()), posting(now))._parts_cost === 0);

// D-35 (external audit 2026-12-06): shift required + no open shift -> refused (was posted as paid with no drawer row)
ok('shift required and none open: refused like a POS sale', maintenanceShiftRefusal(false, true) === 'يجب فتح وردية قبل البيع');
ok('shift required and one open: allowed', maintenanceShiftRefusal(true, true) === null);
ok('shift not required, none open: allowed (general drawer / D-38 owner decision)', maintenanceShiftRefusal(false, false) === null);

console.log(`\nmaintenance-atomic: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
