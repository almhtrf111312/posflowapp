// Review of 1.5.305 (2026-12-07), D-47 (11): a FULL refund is posted on its own day like the server's accounting events
// (_invoice_accounting_state: a refunded invoice is 0 from the refund on, so the refund day carries the negatives and the
// sale day keeps the sale). Runs the REAL modules the screens use:
//  R. cash full refund (refund_invoice_atomic keeps total, profit 0): sale day +, refund day -, period 0, days add up
//  K. credit full refund: realized = profit x collected / total until the refund, then 0
//  H. the last item refunded through partials (total 0, status refunded): each partial on its day, sale day as sold
//  P. products: a full refund in the range takes its lines back on the refund day; the server's returned_lines
//     (migration 20261207130000) attribute a return without any stock movement
//  T. tax summary: a sale's tax on its sale day as sold, a refund's tax on the refund day (partial and full), per rate
//  C. cashier performance from the engine's per-invoice figures (adds up to the cards)
//  S. stored profit 0 is trusted when the invoice has a profit snapshot (it is the server's figure, not a missing one)
import { computeProfitSummary, type ProfitInvoiceInput, type ProfitPartialRefundInput } from '../profit-engine';
import { productSalesRows, customerSalesRows, invoiceReportProfit, taxSummaryRows, cashierPerformanceRows, type ReportInvoice } from '../report-metrics';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const day = (v: string) => v.slice(0, 10);
const days = Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);

// ---------- R. cash, full refund (refund_invoice_atomic) ----------
// Sold 12-01 for 100 cash, profit 20. Refunded in full 12-05: total kept 100, profit 0, profit_records reversed_at 12-05.
const cashFull: ProfitInvoiceInput = {
  id: 'F1', type: 'sale', status: 'refunded', paymentType: 'cash', total: 100, taxAmount: 0, profit: 0,
  originalProfit: 20, refundedAt: '2026-12-05T09:00:00', createdAt: '2026-12-01T10:00:00',
};
const runR = (from: string, to: string, inv = cashFull, refunds: ProfitPartialRefundInput[] = []) =>
  computeProfitSummary({ invoices: [inv], partialRefunds: refunds, range: { from, to }, dayOf: day });
const r1 = runR('2026-12-01', '2026-12-01');
ok('R1 sale day keeps the sale after a later full refund: sales 100, profit 20, 1 order', near(r1.salesWithTax, 100) && near(r1.realizedProfit, 20) && r1.orders === 1,
  `got ${r1.salesWithTax}/${r1.realizedProfit}/${r1.orders}`);
const r5 = runR('2026-12-05', '2026-12-05');
ok('R2 refund day carries the refund: sales -100, profit -20, no new order', near(r5.salesWithTax, -100) && near(r5.realizedProfit, -20) && r5.orders === 0,
  `got ${r5.salesWithTax}/${r5.realizedProfit}/${r5.orders}`);
const rAll = runR('2026-12-01', '2026-12-10');
ok('R3 the whole period nets to 0 (sales 0, profit 0) and counts the sale once', near(rAll.salesWithTax, 0) && near(rAll.realizedProfit, 0) && rAll.orders === 1,
  `got ${rAll.salesWithTax}/${rAll.realizedProfit}/${rAll.orders}`);
const rSum = days.reduce((s, d) => { const x = runR(d, d); return { s: s.s + x.salesWithTax, p: s.p + x.realizedProfit }; }, { s: 0, p: 0 });
ok('R4 the days add up to the period', near(rSum.s, rAll.salesWithTax) && near(rSum.p, rAll.realizedProfit), JSON.stringify(rSum));
const rBefore = runR('2026-12-01', '2026-12-03');
ok('R5 a period that ended before the refund keeps the sale (100 / 20)', near(rBefore.salesWithTax, 100) && near(rBefore.realizedProfit, 20));

// ---------- K. credit, full refund ----------
// Sold 12-01 for 100 on credit, 40 paid at sale, profit 20. Refunded in full 12-05 (debt_paid kept 40, debt cleared).
// Server: 12-01 realized 20 x 40/100 = 8; 12-05 state 0 -> -8. Pending after 12-01 = 12, after 12-05 = 0.
const creditFull: ProfitInvoiceInput = {
  id: 'K1', type: 'sale', status: 'refunded', paymentType: 'debt', total: 100, taxAmount: 0, profit: 0, debtPaid: 40, paidAtSale: 40,
  originalProfit: 20, refundedAt: '2026-12-05T09:00:00', createdAt: '2026-12-01T10:00:00',
};
const k1 = runR('2026-12-01', '2026-12-01', creditFull);
ok('K1 credit sale day: sales 100, realized 8, pending 12', near(k1.salesWithTax, 100) && near(k1.realizedProfit, 8) && near(k1.pendingProfit, 12),
  `got ${k1.salesWithTax}/${k1.realizedProfit}/${k1.pendingProfit}`);
const k5 = runR('2026-12-05', '2026-12-05', creditFull);
ok('K2 credit refund day: sales -100, realized -8, pending 0', near(k5.salesWithTax, -100) && near(k5.realizedProfit, -8) && near(k5.pendingProfit, 0),
  `got ${k5.salesWithTax}/${k5.realizedProfit}/${k5.pendingProfit}`);
const kAll = runR('2026-12-01', '2026-12-10', creditFull);
ok('K3 credit period: 0 / 0, days add up', near(kAll.salesWithTax, 0) && near(kAll.realizedProfit, 0)
  && near(days.reduce((s, d) => s + runR(d, d, creditFull).realizedProfit, 0), 0));

// ---------- H. the last item refunded through partials ----------
// Sold 12-01 for 100 cash, profit 20. 12-03 partial 60 (profit -12); 12-05 partial 40 (profit -8) = the rest:
// the server sets total 0, profit 0, status refunded and reverses the profit rows on 12-05.
const viaPartials: ProfitInvoiceInput = {
  id: 'H1', type: 'sale', status: 'refunded', paymentType: 'cash', total: 0, taxAmount: 0, profit: 0,
  originalProfit: 20, refundedAt: '2026-12-05T09:00:00', createdAt: '2026-12-01T10:00:00',
};
const hRefunds: ProfitPartialRefundInput[] = [
  { invoiceId: 'H1', date: '2026-12-03T09:00:00', amountWithTax: 60, profitReduction: 12 },
  { invoiceId: 'H1', date: '2026-12-05T09:00:00', amountWithTax: 40, profitReduction: 8 },
];
const h1 = runR('2026-12-01', '2026-12-01', viaPartials, hRefunds);
ok('H1 sale day as sold: 100 / 20', near(h1.salesWithTax, 100) && near(h1.realizedProfit, 20), `got ${h1.salesWithTax}/${h1.realizedProfit}`);
const h3 = runR('2026-12-03', '2026-12-03', viaPartials, hRefunds);
const h5 = runR('2026-12-05', '2026-12-05', viaPartials, hRefunds);
ok('H2 each partial on its day: -60/-12 then -40/-8 (no double count of the last one)', near(h3.salesWithTax, -60) && near(h3.realizedProfit, -12)
  && near(h5.salesWithTax, -40) && near(h5.realizedProfit, -8), `got ${h3.salesWithTax}/${h3.realizedProfit} ${h5.salesWithTax}/${h5.realizedProfit}`);
const hAll = runR('2026-12-01', '2026-12-10', viaPartials, hRefunds);
ok('H3 period 0 / 0, 1 order', near(hAll.salesWithTax, 0) && near(hAll.realizedProfit, 0) && hAll.orders === 1);

// customers follow the same per-invoice figures
const cust1 = customerSalesRows(r1.invoiceSales, [{ id: 'F1', customerName: 'Sami' }], 'cash');
const cust5 = customerSalesRows(r5.invoiceSales, [{ id: 'F1', customerName: 'Sami' }], 'cash');
ok('R6 customer: +100 on the sale day, -100 on the refund day', cust1.length === 1 && near(cust1[0].total, 100) && cust5.length === 1 && near(cust5[0].total, -100),
  `${JSON.stringify(cust1)} ${JSON.stringify(cust5)}`);

// ---------- P. products ----------
// F1's lines: 2 x A at 30 (cost 20) + 1 x B at 40 (cost 30): 100, profit 20. The full refund keeps quantities, profit 0.
const pFull: ReportInvoice & { id: string; createdAt: string; status: string; refundedAt: string; originalProfit: number } = {
  id: 'F1', type: 'sale', status: 'refunded', taxMode: 'exclusive', subtotal: 100, discount: 0, total: 100, taxAmount: 0, profit: 0,
  createdAt: '2026-12-01T10:00:00', refundedAt: '2026-12-05T09:00:00', originalProfit: 20,
  items: [{ id: 'A', name: 'A', price: 30, quantity: 2, total: 60, costPrice: 20, profit: 0 }, { id: 'B', name: 'B', price: 40, quantity: 1, total: 40, costPrice: 30, profit: 0 }],
};
const pDated = (from: string, to: string) => ({ partialRefunds: [], movements: [], range: { from, to }, dayOf: day, refundInvoices: [pFull], unattributedLabel: 'UNK' });
const p1 = productSalesRows([pFull], undefined, pDated('2026-12-01', '2026-12-01'));
ok('P1 sale day: A 2 / 60 / 20, B 1 / 40 / 10', JSON.stringify(p1.map(r => [r.name, r.sales, r.revenue, r.profit])) === '[["A",2,60,20],["B",1,40,10]]', JSON.stringify(p1));
const p5 = productSalesRows([], undefined, pDated('2026-12-05', '2026-12-05'));
ok('P2 refund day: A -2 / -60 / -20, B -1 / -40 / -10', JSON.stringify(p5.map(r => [r.name, r.sales, r.revenue, r.profit])) === '[["B",-1,-40,-10],["A",-2,-60,-20]]', JSON.stringify(p5));
const pAll = productSalesRows([pFull], undefined, pDated('2026-12-01', '2026-12-10'));
ok('P3 the whole period: nothing left', pAll.length === 0, JSON.stringify(pAll));

// returned_lines: an untracked product (no stock movement) returned 12-04 is still attributed, two equal-priced lines apart
// G1: line L1 = 3 x S at 10 (service, cost 0) + line L2 = 1 x T at 10 (cost 4). 12-04: 2 x S returned (server lines).
const gInv: ReportInvoice & { id: string; createdAt: string } = {
  id: 'G1', type: 'sale', status: 'paid', taxMode: 'exclusive', subtotal: 20, discount: 0, total: 20, taxAmount: 0, profit: 16, createdAt: '2026-12-01T10:00:00',
  items: [{ id: 'S', lineId: 'L1', name: 'S', price: 10, quantity: 1, total: 10, costPrice: 0, profit: 10 },
    { id: 'T', lineId: 'L2', name: 'T', price: 10, quantity: 1, total: 10, costPrice: 4, profit: 6 }],
};
const gAt = '2026-12-04 09:00:00+00';
const gRefund = [{ invoiceNumber: 'G1', date: gAt, amountUsd: 20, profitReduction: 20, restoredUnits: 2,
  returnedLines: [{ lineId: 'L1', productId: 'S', productName: 'S', quantity: 2, netRevenue: 20, profit: 20 }] }];
const gDated = (from: string, to: string) => ({ partialRefunds: gRefund, movements: [], range: { from, to }, dayOf: day, refundInvoices: [gInv], unattributedLabel: 'UNK' });
const g1 = productSalesRows([gInv], undefined, gDated('2026-12-01', '2026-12-01'));
ok('P4 server lines: sale day S 3 / 30 / 30, T 1 / 10 / 6, nothing unattributed', JSON.stringify(g1.map(r => [r.name, r.sales, r.revenue, r.profit])) === '[["S",3,30,30],["T",1,10,6]]', JSON.stringify(g1));
const g4 = productSalesRows([], undefined, gDated('2026-12-04', '2026-12-04'));
ok('P5 server lines: refund day S -2 / -20 / -20 with no stock movement', JSON.stringify(g4.map(r => [r.name, r.sales, r.revenue, r.profit])) === '[["S",-2,-20,-20]]', JSON.stringify(g4));

// ---------- T. tax summary ----------
// X1 (10% added): sold 12-01 for 110 (net 100, tax 10); 12-04 half returned (55 with tax) -> now total 55, tax 5.
// X2 (0%): sold 12-02 for 50.  X3 (10% added): sold 12-02 for 220 (tax 20), refunded in full 12-05 (total kept).
const taxInv: ProfitInvoiceInput[] = [
  { id: 'X1', type: 'sale', status: 'paid', paymentType: 'cash', total: 55, taxAmount: 5, taxRate: 10, profit: 10, createdAt: '2026-12-01T10:00:00' },
  { id: 'X2', type: 'sale', status: 'paid', paymentType: 'cash', total: 50, taxAmount: 0, taxRate: 0, profit: 5, createdAt: '2026-12-02T10:00:00' },
  { id: 'X3', type: 'sale', status: 'refunded', paymentType: 'cash', total: 220, taxAmount: 20, taxRate: 10, profit: 0, originalProfit: 40,
    refundedAt: '2026-12-05T09:00:00', createdAt: '2026-12-02T11:00:00' },
];
const taxIn = { invoices: taxInv, partialRefunds: [{ invoiceId: 'X1', date: '2026-12-04T09:00:00', amountWithTax: 55, profitReduction: 10 }], dayOf: day };
const t1 = taxSummaryRows(taxIn, { from: '2026-12-01', to: '2026-12-01' });
ok('T1 sale day keeps the tax as sold: 10 on 100 (was 5 on 50 after the return)', near(t1.totals.tax, 10) && near(t1.totals.netSales, 100) && t1.totals.invoices === 1,
  JSON.stringify(t1.totals));
const t4 = taxSummaryRows(taxIn, { from: '2026-12-04', to: '2026-12-04' });
ok('T2 refund day: tax -5 on -50', near(t4.totals.tax, -5) && near(t4.totals.netSales, -50), JSON.stringify(t4.totals));
const t2 = taxSummaryRows(taxIn, { from: '2026-12-02', to: '2026-12-02' });
ok('T3 a sale later refunded in full keeps its day: 12-02 tax 20 at 10%, 0 at 0%', near(t2.totals.tax, 20)
  && JSON.stringify(t2.byRate.map(r => [r.rate, r.invoices, r.netSales, r.tax])) === '[["10%",1,200,20],["0%",1,50,0]]', JSON.stringify(t2.byRate));
const t5 = taxSummaryRows(taxIn, { from: '2026-12-05', to: '2026-12-05' });
ok('T4 full refund day: tax -20 on -200', near(t5.totals.tax, -20) && near(t5.totals.netSales, -200), JSON.stringify(t5.totals));
const tAll = taxSummaryRows(taxIn, { from: '2026-12-01', to: '2026-12-10' });
ok('T5 the period: tax 5 (= the invoices now), days add up, rates add up', near(tAll.totals.tax, 5)
  && near(tAll.byDay.reduce((s, d) => s + d.tax, 0), tAll.totals.tax) && near(tAll.byRate.reduce((s, r) => s + r.tax, 0), tAll.totals.tax), JSON.stringify(tAll));

// ---------- C. cashier performance ----------
// Nour sold F1 (cash 100, profit 20, fully refunded 12-05) and the credit sale K1-like invoice below; Omar sold X2.
const credit2: ProfitInvoiceInput = { id: 'D1', type: 'sale', status: 'paid', paymentType: 'debt', total: 100, taxAmount: 0, profit: 20, debtPaid: 100, paidAtSale: 40,
  createdAt: '2026-12-01T12:00:00' };
const cIn = { invoices: [cashFull, credit2, taxInv[1]], payments: [{ invoiceId: 'D1', amount: 60, date: '2026-12-05T10:00:00' }], dayOf: day };
const who = [{ id: 'F1', cashierName: 'Nour', paymentType: 'cash' }, { id: 'D1', cashierName: 'Nour', paymentType: 'debt' }, { id: 'X2', cashierName: 'Omar', paymentType: 'cash' }];
const c5s = computeProfitSummary({ ...cIn, range: { from: '2026-12-05', to: '2026-12-05' } });
const c5 = cashierPerformanceRows(c5s.invoiceSales, who, '?');
const nour5 = c5.find(r => r.name === 'Nour');
ok('C1 refund + collection day: Nour sales -100, 0 invoices, realized -20 + 12 = -8 (the collection counts)', !!nour5 && near(nour5.totalSales, -100) && nour5.invoiceCount === 0
  && near(nour5.totalProfit, -8), JSON.stringify(c5));
ok('C2 the cashier rows add up to the cards (sales, profit)', near(c5.reduce((s, r) => s + r.totalSales, 0), c5s.salesWithTax) && near(c5.reduce((s, r) => s + r.totalProfit, 0), c5s.realizedProfit),
  `${c5s.salesWithTax}/${c5s.realizedProfit}`);
const cAllS = computeProfitSummary({ ...cIn, range: { from: '2026-12-01', to: '2026-12-10' } });
const cAll = cashierPerformanceRows(cAllS.invoiceSales, who, '?');
ok('C3 the period: Nour 2 invoices, sales 100 (the credit sale), profit 20; Omar 1 / 50 / 5', JSON.stringify(cAll.map(r => [r.name, r.invoiceCount, r.totalSales, r.totalProfit])) === '[["Nour",2,100,20],["Omar",1,50,5]]',
  JSON.stringify(cAll));
const cust5c = customerSalesRows(c5s.invoiceSales, [{ id: 'D1', customerName: 'Hadi' }], 'cash');
ok('C4 a collection-only share is not a customer sale (no 0 row for Hadi on 12-05)', !cust5c.some(r => r.name === 'Hadi'), JSON.stringify(cust5c));

// ---------- S. stored profit 0 ----------
// A sale at cost: the server stored profit 0 and has a profit snapshot of 0. The lines' catalog fallback would say 5.
const atCost: ReportInvoice & { originalProfit: number | null } = {
  type: 'sale', status: 'paid', subtotal: 10, discount: 0, total: 10, taxAmount: 0, profit: 0, originalProfit: 0,
  items: [{ id: 'Z', name: 'Z', price: 10, quantity: 1, total: 10, profit: 0 }],
};
ok('S1 stored profit 0 with a server snapshot is trusted (0, not the catalog fallback 5)', near(invoiceReportProfit(atCost, () => 5), 0), `got ${invoiceReportProfit(atCost, () => 5)}`);
ok('S2 an old row with no snapshot still falls back to its lines (10 - 5 = 5)', near(invoiceReportProfit({ ...atCost, originalProfit: null }, () => 5), 5));

console.log(`\nreview-1305: ${passed} passed, ${failed} failed`);
console.log(`Failed Cases: ${failed}`);
if (failed > 0) process.exit(1);
