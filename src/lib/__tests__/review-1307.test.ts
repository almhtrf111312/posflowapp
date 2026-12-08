// Review of 1.5.307 (2026-12-08): Antigravity device report + Gemini verification plan. Runs the REAL report modules:
//  A. sales/profit export rows from the engine's per-invoice figures (sale on its day, refund on its day), so the export
//     adds up to the cards; full invoice number; payment kind cash / digital / credit; movement kind per row
//  C. status filter: the UI option 'completed' matches the stored status 'paid' (there is no 'completed' in the data)
//  P. payment filter: 'cash' = cash drawer only, 'digital' = digital payments, 'debt' = credit (digital was shown as cash)
//  N. daily closing: invoice count per type from the engine (a sale refunded later still counts on its sale day) and ONE
//     net formula (engine net + FX difference + inventory adjustment) shared by the card, the detail and the dashboard
//  G. growth vs the previous period: the same length of days right before the range
//  K. cashier performance: digital sales in their own column, cash sales without them
import * as RM from '../report-metrics';
import { computeProfitSummary, type ProfitEngineInput, type ProfitInvoiceInput } from '../profit-engine';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const day = (v: string) => v.slice(0, 10);
// Functions added by this review are read dynamically so the old code reports FAIL lines instead of crashing.
/* eslint-disable @typescript-eslint/no-explicit-any */
const fn = (name: string): any => (RM as any)[name];

type Inv = ProfitInvoiceInput & { paymentMethod?: string; customerName?: string; cashierName?: string; discount?: number; items?: unknown[] };
// 12-07: S1 cash 100 (profit 40, discount 5), partially refunded 12-08 for 50 (profit -20).
//        S2 digital 30 (profit 10). D1 credit 60 (profit 15), nothing paid at sale, 60 collected 12-08.
//        F1 cash 20 (profit 4) refunded in full 12-08 (status refunded now, profit snapshot kept).
//        M1 maintenance cash 25 (profit 25).
const invoices: Inv[] = [
  { id: '20261207-00001', type: 'sale', status: 'paid', paymentType: 'cash', paymentMethod: 'cash', total: 50, taxAmount: 0, profit: 20, discount: 5,
    createdAt: '2026-12-07T10:00:00', customerName: 'Ali', cashierName: 'Nour', items: [{}, {}] },
  { id: '20261207-00002', type: 'sale', status: 'paid', paymentType: 'cash', paymentMethod: 'digital', total: 30, taxAmount: 0, profit: 10,
    createdAt: '2026-12-07T11:00:00', customerName: 'Sara', cashierName: 'Nour', items: [{}] },
  { id: '20261207-00003', type: 'sale', status: 'paid', paymentType: 'debt', total: 60, taxAmount: 0, profit: 15, debtPaid: 60, paidAtSale: 0,
    createdAt: '2026-12-07T12:00:00', customerName: 'Hadi', cashierName: 'Omar', items: [{}] },
  { id: '20261207-00004', type: 'sale', status: 'refunded', paymentType: 'cash', paymentMethod: 'cash', total: 20, taxAmount: 0, profit: 0,
    originalProfit: 4, refundedAt: '2026-12-08T09:00:00', createdAt: '2026-12-07T13:00:00', cashierName: 'Omar', items: [{}] },
  { id: '20261207-00005', type: 'maintenance', status: 'paid', paymentType: 'cash', paymentMethod: 'cash', total: 25, taxAmount: 0, profit: 25,
    createdAt: '2026-12-07T14:00:00', cashierName: 'Omar', items: [] },
];
const base: Omit<ProfitEngineInput, 'range'> = {
  invoices,
  payments: [{ invoiceId: '20261207-00003', amount: 60, date: '2026-12-08T10:00:00' }],
  partialRefunds: [{ invoiceId: '20261207-00001', date: '2026-12-08T08:00:00', amountWithTax: 50, profitReduction: 20 }],
  expenses: [{ amount: 15, date: '2026-12-07T18:00:00' }],
  dayOf: day,
};
const run = (from: string, to: string, extra: Partial<ProfitEngineInput> = {}) => computeProfitSummary({ ...base, ...extra, range: { from, to } });

// ---------- A. export rows ----------
// Since D-50 the export rows are built from the engine's per-movement entries (invoiceMovements); expected values unchanged.
const rowsOf = fn('periodInvoiceRows');
const sum = (rows: any[], k: string) => rows.reduce((s, r) => s + Number(r[k] || 0), 0);
for (const [from, to] of [['2026-12-07', '2026-12-07'], ['2026-12-08', '2026-12-08'], ['2026-12-07', '2026-12-08']]) {
  const s = run(from, to);
  const rows = typeof rowsOf === 'function' ? rowsOf(s.invoiceMovements, invoices) : [];
  ok(`A1 ${from}..${to}: export total = sales card (${s.salesWithTax}), profit = realized card (${s.realizedProfit}), invoices = orders (${s.orders})`,
    rows.length > 0 && near(sum(rows, 'total'), s.salesWithTax) && near(sum(rows, 'profit'), s.realizedProfit) && sum(rows, 'orders') === s.orders,
    `rows=${JSON.stringify(rows.map((r: any) => [r.id, r.total, r.profit, r.orders]))}`);
}
{
  const rows = typeof rowsOf === 'function' ? rowsOf(run('2026-12-08', '2026-12-08').invoiceMovements, invoices) : [];
  const s1 = rows.find((r: any) => r.id === '20261207-00001');
  const d1 = rows.find((r: any) => r.id === '20261207-00003');
  const f1 = rows.find((r: any) => r.id === '20261207-00004');
  ok('A2 refund day: the partial refund is a refund row (-50 / -20, no discount, 0 invoices)', !!s1 && s1.movement === 'refund' && near(s1.total, -50) && near(s1.profit, -20) && s1.discount === 0 && s1.orders === 0, JSON.stringify(s1));
  ok('A3 refund day: the full refund of a past sale is a refund row (-20 / -4)', !!f1 && f1.movement === 'refund' && near(f1.total, -20) && near(f1.profit, -4), JSON.stringify(f1));
  ok('A4 collection day: the credit collection is a collection row (0 sales, profit 15)', !!d1 && d1.movement === 'collection' && near(d1.total, 0) && near(d1.profit, 15), JSON.stringify(d1));
  const all = typeof rowsOf === 'function' ? rowsOf(run('2026-12-07', '2026-12-07').invoiceMovements, invoices) : [];
  const s1Sale = all.find((r: any) => r.id === '20261207-00001');
  const m1 = all.find((r: any) => r.id === '20261207-00005');
  ok('A5 sale day: S1 as sold (100 / 40 / discount 5 / 1 invoice / full number kept)', !!s1Sale && s1Sale.movement === 'sale' && near(s1Sale.total, 100) && near(s1Sale.profit, 40) && s1Sale.discount === 5 && s1Sale.orders === 1 && s1Sale.id === '20261207-00001', JSON.stringify(s1Sale));
  ok('A6 maintenance row is labelled maintenance', !!m1 && m1.movement === 'maintenance', JSON.stringify(m1));
  ok('A7 payment kinds: digital / cash / debt', JSON.stringify(['20261207-00002', '20261207-00001', '20261207-00003'].map(id => all.find((r: any) => r.id === id)?.paymentKind)) === '["digital","cash","debt"]',
    JSON.stringify(all.map((r: any) => r.paymentKind)));
}

// ---------- C / P. filters ----------
const set = (status: string, paymentType: string) => RM.reportInvoiceSet(invoices.map(i => ({ ...i, total: i.total })), { status, cashierId: 'all', paymentType }, { from: '2026-12-07', to: '2026-12-07' }, day, '?');
const ids = (r: ReturnType<typeof set>) => r.inRange.map(i => i.id.slice(-1)).sort().join('');
ok('C1 status "completed" (the UI option) keeps the paid invoices (was: none, the data says "paid")', ids(set('completed', 'all')) === '1235', ids(set('completed', 'all')));
ok('C2 status "paid" still matches literally', ids(set('paid', 'all')) === '1235', ids(set('paid', 'all')));
ok('P1 payment "cash" = cash drawer only (digital S2 out)', ids(set('all', 'cash')) === '145', ids(set('all', 'cash')));
ok('P2 payment "digital" = the digital sale only', ids(set('all', 'digital')) === '2', ids(set('all', 'digital')));
ok('P3 payment "debt" = the credit sale only', ids(set('all', 'debt')) === '3', ids(set('all', 'debt')));
const filtered = run('2026-12-07', '2026-12-07', { invoiceFilter: (inv) => set('all', 'digital').passingIds?.has(inv.id) ?? true });
ok('P4 the digital filter feeds the engine: sales 30, profit 10, 1 invoice', near(filtered.salesWithTax, 30) && near(filtered.realizedProfit, 10) && filtered.orders === 1,
  `${filtered.salesWithTax}/${filtered.realizedProfit}/${filtered.orders}`);

const debtStatus = fn('matchesDebtStatusFilter');
ok('C3 debts: "completed" = fully paid, "pending" = due / partially paid / overdue (was: none matched)', typeof debtStatus === 'function'
  && debtStatus('fully_paid', 'completed') && !debtStatus('due', 'completed') && debtStatus('overdue', 'pending') && debtStatus('partially_paid', 'pending') && !debtStatus('fully_paid', 'pending'));

// ---------- N. daily closing ----------
const closing = RM.dailyClosingFigures({ ...base, invoices, day: '2026-12-07' }) as any;
ok('N1 closing count per type from the engine: 4 sales (incl. the one refunded on 12-08) + 1 maintenance (was: current list = 3)',
  closing.saleOrders === 4 && closing.maintenanceOrders === 1, `${closing.saleOrders}/${closing.maintenanceOrders}`);
const closing8 = RM.dailyClosingFigures({ ...base, invoices, day: '2026-12-08' }) as any;
ok('N2 the refund day adds no invoice', closing8.saleOrders === 0 && closing8.maintenanceOrders === 0, `${closing8.saleOrders}/${closing8.maintenanceOrders}`);
const result = fn('dailyClosingResult');
const fx = [{ date: '2026-12-07T19:00:00', amountUsd: 3 }];
const adj = [{ date: '2026-12-07T20:00:00', amountUsd: 12 }, { date: '2026-12-08T20:00:00', amountUsd: 99 }];
const r7 = typeof result === 'function' ? result({ ...base, invoices, day: '2026-12-07', fxDifferences: fx, inventoryAdjustments: adj }) : null;
// 12-07 realized = 40 + 10 + 0 (credit, nothing paid) + 4 + 25 = 79; expenses 15 -> engine net 64; + FX 3 + inventory 12 = 79
ok('N3 one net for the day: engine net 64 + FX 3 + inventory 12 = 79', !!r7 && near(r7.netProfit, 64) && near(r7.fxDifference, 3) && near(r7.inventoryAdjustment, 12) && near(r7.finalNetProfit, 79),
  JSON.stringify(r7 && { n: r7.netProfit, fx: r7.fxDifference, inv: r7.inventoryAdjustment, f: r7.finalNetProfit }));
const net = fn('netWithAdjustments');
ok('N4 the dashboard / card formula: net + FX + inventory, 8 decimals', typeof net === 'function' && net(0.1, 0.2, 0.000000004) === 0.3, String(typeof net === 'function' && net(0.1, 0.2, 0.000000004)));
ok('N5 revenue split still adds up: cash + digital + credit = sales + maintenance', near(closing.cash + closing.digital + closing.debt, closing.sales + closing.maintenance));

// ---------- G. growth ----------
const prev = fn('previousPeriodRange');
const growth = fn('salesGrowthPercent');
ok('G1 previous period of 12-08..12-08 is 12-07..12-07; of 12-01..12-10 is 11-21..11-30',
  typeof prev === 'function' && JSON.stringify(prev('2026-12-08', '2026-12-08')) === '{"from":"2026-12-07","to":"2026-12-07"}'
  && JSON.stringify(prev('2026-12-01', '2026-12-10')) === '{"from":"2026-11-21","to":"2026-11-30"}', typeof prev === 'function' ? JSON.stringify(prev('2026-12-01', '2026-12-10')) : 'missing');
ok('G2 growth: 50 vs 100 = -50%, 100 vs 100 = 0%, no previous sales = null', typeof growth === 'function' && growth(50, 100) === -50 && growth(100, 100) === 0 && growth(10, 0) === null && growth(10, -5) === null);

// ---------- K. cashier digital ----------
const k = RM.cashierPerformanceRows(run('2026-12-07', '2026-12-07').invoiceSales, invoices, '?') as any[];
const nour = k.find(r => r.name === 'Nour');
ok('K1 cashier row: digital in its own column (30), cash without it (100)', !!nour && near(nour.digitalSales, 30) && near(nour.cashSales, 100) && near(nour.debtSales, 0), JSON.stringify(nour));
const omar = k.find(r => r.name === 'Omar');
ok('K2 cash + digital + credit = the cashier\'s sales', !!omar && near(omar.cashSales + (omar.digitalSales || 0) + omar.debtSales, omar.totalSales), JSON.stringify(omar));

console.log(`\nreview-1307: ${passed} passed, ${failed} failed`);
console.log(`Failed Cases: ${failed}`);
if (failed > 0) process.exit(1);
