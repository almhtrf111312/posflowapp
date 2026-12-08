// Audit of 2026-12-08 (external review of main 58b45a62), items 1 and 2. Runs the REAL report modules:
//  M. sales export / detailed list rows: ONE ROW PER MOVEMENT on its own day (engine `invoiceMovements` ->
//     report-metrics.periodInvoiceRows). Was one row per invoice with the period net and the invoice's creation date:
//     a refund-only range gave a refund row dated on the sale day; a sale + refund range gave one «sale» row of the net;
//     two collections of an old credit sale gave one row dated on the sale.
//  E. a sales/profit period with money but no invoice row (only an expense, only a write-off, FX, inventory) is exportable
//     (report-metrics.periodHasMoney); only an all-zero period is «no data». Was: no invoice row -> refused.
import * as RM from '../report-metrics';
import * as PE from '../profit-engine';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const day = (v: string) => v.slice(0, 10);
/* eslint-disable @typescript-eslint/no-explicit-any */
const fn = (name: string): any => (RM as any)[name];

// S1 cash 100 (profit 40) sold 12-07, partial refund 12-08 of 50 (profit -20): stored now as 50 / 20.
// D9 credit 60 (profit 15) sold 12-05, nothing paid at sale, collected 30 on 12-07 and 30 on 12-08.
// F1 cash 20 (profit 4) sold 12-06, refunded in full 12-08.
// W1 credit 40 (profit 10) sold 12-04, written off 12-10 (loss 40).
const invoices: any[] = [
  { id: '20261207-00001', type: 'sale', status: 'paid', paymentType: 'cash', paymentMethod: 'cash', total: 50, taxAmount: 0, profit: 20, discount: 5,
    createdAt: '2026-12-07T10:00:00', customerName: 'Ali', cashierName: 'Nour', items: [{}, {}] },
  { id: '20261205-00009', type: 'sale', status: 'paid', paymentType: 'debt', total: 60, taxAmount: 0, profit: 15, debtPaid: 60, paidAtSale: 0,
    createdAt: '2026-12-05T10:00:00', customerName: 'Hadi', cashierName: 'Omar', items: [{}] },
  { id: '20261206-00004', type: 'sale', status: 'refunded', paymentType: 'cash', paymentMethod: 'cash', total: 20, taxAmount: 0, profit: 0,
    originalProfit: 4, refundedAt: '2026-12-08T09:00:00', createdAt: '2026-12-06T13:00:00', cashierName: 'Omar', items: [{}] },
  { id: '20261204-00002', type: 'sale', status: 'partially_paid', paymentType: 'debt', total: 40, taxAmount: 0, profit: 10, debtPaid: 0, paidAtSale: 0,
    createdAt: '2026-12-04T10:00:00', customerName: 'Rami', cashierName: 'Omar', items: [{}] },
];
const base: any = {
  invoices,
  payments: [
    { invoiceId: '20261205-00009', amount: 30, date: '2026-12-07T11:00:00' },
    { invoiceId: '20261205-00009', amount: 30, date: '2026-12-08T11:00:00' },
  ],
  writeoffs: [{ invoiceId: '20261204-00002', amount: 40, date: '2026-12-10T09:00:00', lossAmount: 40 }],
  partialRefunds: [{ invoiceId: '20261207-00001', date: '2026-12-08T08:00:00', amountWithTax: 50, profitReduction: 20 }],
  expenses: [{ amount: 15, date: '2026-12-09T09:00:00', isReversed: false, reversedAt: null }],
  dayOf: day,
};
const summary = (from: string, to: string): any => PE.computeProfitSummary({ ...base, range: { from, to } });
const rowsOf = (s: any): any[] => {
  const f = fn('periodInvoiceRows');
  // The old code has no movements: its own per-invoice rows are used, so the RED run shows the real defect (dates, merged rows)
  const src = Array.isArray(s.invoiceMovements) ? s.invoiceMovements : s.invoiceSales;
  if (typeof f !== 'function' || !Array.isArray(src)) return [];
  return f(src, invoices);
};
const pick = (rows: any[], id: string, movement: string) => rows.filter(r => r.id === id && r.movement === movement);

// ---- M: rows per movement ----
{
  const s = summary('2026-12-08', '2026-12-08');
  const rows = rowsOf(s);
  const r = pick(rows, '20261207-00001', 'refund');
  ok('M1 refund-only range: the partial refund is a refund row DATED ON THE REFUND DAY (-50 / -20)',
    r.length === 1 && day(r[0].createdAt) === '2026-12-08' && near(r[0].total, -50) && near(r[0].profit, -20), JSON.stringify(rows.map(x => [x.id, x.movement, x.createdAt])));
  const f = pick(rows, '20261206-00004', 'refund');
  ok('M2 refund-only range: the full refund of an earlier sale is dated on the refund day (-20 / -4)',
    f.length === 1 && day(f[0].createdAt) === '2026-12-08' && near(f[0].total, -20) && near(f[0].profit, -4), JSON.stringify(f));
  const c = pick(rows, '20261205-00009', 'collection');
  ok('M3 the collection of an old credit sale is dated on its own day (12-08, not the sale day 12-05)',
    c.length === 1 && day(c[0].createdAt) === '2026-12-08' && near(c[0].profit, 7.5) && near(c[0].collected, 30), JSON.stringify(c));
}
{
  const s = summary('2026-12-07', '2026-12-08');
  const rows = rowsOf(s);
  const sale = pick(rows, '20261207-00001', 'sale');
  const ref = pick(rows, '20261207-00001', 'refund');
  ok('M4 sale + refund in one range: the SALE row as sold on 12-07 (100 / 40 / discount 5 / 1 invoice)',
    sale.length === 1 && day(sale[0].createdAt) === '2026-12-07' && near(sale[0].total, 100) && near(sale[0].profit, 40) && sale[0].discount === 5 && sale[0].orders === 1,
    JSON.stringify(rows.filter(x => x.id === '20261207-00001')));
  ok('M5 ...and its own REFUND row on 12-08 (-50 / -20, no discount, 0 invoices)',
    ref.length === 1 && day(ref[0].createdAt) === '2026-12-08' && near(ref[0].total, -50) && near(ref[0].profit, -20) && ref[0].discount === 0 && ref[0].orders === 0);
  const cols = pick(rows, '20261205-00009', 'collection');
  ok('M6 two collections of one credit sale = two rows on 12-07 and 12-08 (30 collected, 7.5 profit each)',
    cols.length === 2 && JSON.stringify(cols.map(x => day(x.createdAt)).sort()) === '["2026-12-07","2026-12-08"]'
    && cols.every(x => near(x.profit, 7.5) && near(x.collected, 30) && near(x.total, 0)), JSON.stringify(cols));
  const tot = rows.reduce((a, x) => a + x.total, 0), prof = rows.reduce((a, x) => a + x.profit, 0), ord = rows.reduce((a, x) => a + x.orders, 0);
  ok(`M7 the rows add up to the cards (sales ${s.salesWithTax}, realized profit ${s.realizedProfit}, invoices ${s.orders})`,
    rows.length > 0 && near(tot, s.salesWithTax) && near(prof, s.realizedProfit) && ord === s.orders, JSON.stringify({ tot, prof, ord }));
  ok('M8 the sale is counted once (orders of S1 rows = 1)', rows.filter(x => x.id === '20261207-00001').reduce((a, x) => a + x.orders, 0) === 1);
  ok('M9 every row has a unique key', rows.length > 0 && new Set(rows.map(x => x.key)).size === rows.length);
}
{
  // Engine consistency: per invoice, the movements add up to invoiceSales (every range of the fixture)
  let good = true; let detail = '';
  for (const [f, t] of [['2026-12-04', '2026-12-10'], ['2026-12-07', '2026-12-07'], ['2026-12-08', '2026-12-08'], ['2026-12-05', '2026-12-06']]) {
    const s = summary(f, t);
    if (!Array.isArray(s.invoiceMovements)) { good = false; detail = 'no invoiceMovements'; break; }
    for (const inv of s.invoiceSales) {
      const mv = s.invoiceMovements.filter((m: any) => m.id === inv.id);
      const sw = mv.reduce((a: number, m: any) => a + m.salesWithTax, 0), rp = mv.reduce((a: number, m: any) => a + m.realizedProfit, 0);
      const or = mv.reduce((a: number, m: any) => a + m.orders, 0);
      if (!near(sw, inv.salesWithTax) || !near(rp, inv.realizedProfit) || or !== inv.orders) { good = false; detail = `${f}..${t} ${inv.id}`; }
    }
  }
  ok('M10 engine: per invoice, its movements add up to invoiceSales (4 ranges)', good, detail);
}

// ---- E: a period with money but no invoice row ----
{
  const has = fn('periodHasMoney');
  const exp = summary('2026-12-09', '2026-12-09');
  const expRows = rowsOf(exp);
  ok('E1 expense-only day: engine net -15, 0 invoices, 0 rows', near(exp.netProfit, -15) && exp.orders === 0 && expRows.length === 0,
    JSON.stringify({ net: exp.netProfit, orders: exp.orders }));
  ok('E2 expense-only day is exportable (was: «no data to export»)', typeof has === 'function'
    && has({ rows: expRows.length, sales: exp.salesWithTax, realizedProfit: exp.realizedProfit, orders: exp.orders, expenses: exp.expenses, badDebtLoss: exp.badDebtLoss }) === true);
  const wo = summary('2026-12-10', '2026-12-10');
  ok('E3 write-off-only day: loss 40, exportable', near(wo.badDebtLoss, 40) && typeof has === 'function'
    && has({ rows: rowsOf(wo).length, sales: wo.salesWithTax, realizedProfit: wo.realizedProfit, orders: wo.orders, expenses: wo.expenses, badDebtLoss: wo.badDebtLoss }) === true,
    JSON.stringify({ loss: wo.badDebtLoss }));
  const empty = summary('2026-12-20', '2026-12-20');
  ok('E4 an empty day is still «no data»', typeof has === 'function'
    && has({ rows: rowsOf(empty).length, sales: empty.salesWithTax, realizedProfit: empty.realizedProfit, orders: empty.orders, expenses: empty.expenses, badDebtLoss: empty.badDebtLoss }) === false);
  ok('E5 an FX-difference-only or inventory-adjustment-only period is exportable', typeof has === 'function'
    && has({ rows: 0, fxDifference: -2.5 }) === true && has({ rows: 0, inventoryAdjustment: 12 }) === true);
}

console.log(`${failed ? 'FAIL' : 'PASS'} audit-1208: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
