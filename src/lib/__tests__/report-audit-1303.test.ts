// External accounting audit of v1.5.303 (2026-12-07): six report figures that differed from the law. Runs the REAL modules
// the Reports screen uses (report-metrics, profit-engine, sale-discount.storedTaxMode used by invoices-cloud.toInvoice).
//  1. break-even tax-inclusive sale with a discount: stored profit 0, the report showed 9 (F-07..F-10)
//  2. a partial refund on a later day rewrote the sale day (D-12, D-38 (2))
//  3. the cashier filter dropped a sale refunded after the period; the invoice count used another set (D-12)
//  4. a write-off-only day vanished from the net-profit chart (D-39: chart = card)
//  5. product revenue ignored the line's share of the invoice discount (F-08)
//  6. a fully returned line counted as one unit sold
import { invoiceReportProfit, productSalesRows, isReportDay, reportInvoiceSet, type ReportInvoice } from '../report-metrics';
import { computeProfitSummary, type ProfitInvoiceInput } from '../profit-engine';
import { storedTaxMode } from '../sale-discount';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

// ---------- 1. break-even, tax included, discount 11 ----------
// cost 90, price 110 incl. 10% tax, discount 11 -> total 99, net 90, tax 9, stored profit 0 (server)
const breakEven: ReportInvoice = {
  type: 'sale', status: 'paid', taxMode: storedTaxMode(true), taxRate: 10, subtotal: 110, discount: 11, total: 99, taxAmount: 9, profit: 0,
  items: [{ id: 'p1', name: 'P1', price: 110, quantity: 1, total: 110, costPrice: 90, profit: 0 }],
};
ok('1a the tax mode of a stored inclusive row survives the load (toInvoice)', storedTaxMode(true) === 'inclusive' && storedTaxMode(false) === 'exclusive' && storedTaxMode(null) === undefined);
ok('1b break-even inclusive invoice: report profit 0 (was 9)', near(invoiceReportProfit(breakEven), 0), `got ${invoiceReportProfit(breakEven)}`);
const inclusiveOnly = { ...breakEven, taxMode: 'inclusive' as const };
ok('1c with the inclusive mode the discount counts only its net part (was -1)', near(invoiceReportProfit(inclusiveOnly), 0), `got ${invoiceReportProfit(inclusiveOnly)}`);
const p1 = productSalesRows([breakEven])[0];
ok('1d product profit of the break-even line is 0 (was 9)', near(p1.profit, 0), `got ${p1.profit}`);
const s1 = computeProfitSummary({ invoices: [{ id: 'B', status: 'paid', paymentType: 'cash', total: 99, taxAmount: 9, profit: invoiceReportProfit(breakEven), createdAt: '2026-12-01T10:00:00' }] });
ok('1e the profit card of the break-even sale is 0', near(s1.realizedProfit, 0), `got ${s1.realizedProfit}`);
// stored line profits are already after the discount: the discount must not be taken a second time
const storedLines: ReportInvoice = {
  type: 'sale', status: 'paid', taxMode: 'exclusive', subtotal: 100, discount: 10, total: 90, profit: 0,
  items: [{ id: 'a', price: 60, quantity: 1, total: 60, costPrice: 49, profit: 5 }, { id: 'b', price: 40, quantity: 1, total: 40, costPrice: 41, profit: -5 }],
};
ok('1f stored line profits (after discount) sum to the invoice profit, discount not taken twice', near(invoiceReportProfit(storedLines), 0), `got ${invoiceReportProfit(storedLines)}`);
const exclusive: ReportInvoice = {
  type: 'sale', status: 'paid', taxMode: storedTaxMode(false), taxRate: 10, subtotal: 100, discount: 10, total: 99, taxAmount: 9, profit: 0,
  items: [{ id: 'e', name: 'E', price: 100, quantity: 1, total: 100, costPrice: 90, profit: 0 }],
};
ok('1g break-even exclusive invoice: report profit 0', near(invoiceReportProfit(exclusive), 0), `got ${invoiceReportProfit(exclusive)}`);

// ---------- 5. product revenue after the line's discount share ----------
ok('5a inclusive: product revenue = 90 net of tax and discount (was 110)', near(p1.revenue, 90), `got ${p1.revenue}`);
const pe = productSalesRows([exclusive])[0];
ok('5b exclusive: product revenue = 90 after the discount (was 100)', near(pe.revenue, 90), `got ${pe.revenue}`);
const two: ReportInvoice = {
  type: 'sale', status: 'paid', taxMode: 'exclusive', subtotal: 100, discount: 10, total: 90, profit: 30,
  items: [{ id: 'x', name: 'X', price: 60, quantity: 1, total: 60, costPrice: 30, profit: 24 }, { id: 'y', name: 'Y', price: 40, quantity: 1, total: 40, costPrice: 34, profit: 2 }],
};
const rev = productSalesRows([two]).reduce((s, r) => s + r.revenue, 0);
ok('5c the lines\' revenues add up to the invoice net revenue (90)', near(rev, 90), `got ${rev}`);

// ---------- 6. a fully returned line ----------
const returned: ReportInvoice = {
  type: 'sale', status: 'paid', taxMode: 'inclusive', taxRate: 10, subtotal: 110, discount: 0, total: 110, taxAmount: 10, profit: 10,
  items: [
    { id: 'r1', name: 'R1', price: 110, quantity: 0, total: 0, costPrice: 90, profit: 0, refunded: true },
    { id: 'r2', name: 'R2', price: 110, quantity: 1, total: 110, costPrice: 90, profit: 10 },
  ],
};
const rows6 = productSalesRows([returned]);
const r1 = rows6.find(r => r.name === 'R1');
ok('6a a fully returned line sells 0 units (was 1)', !r1 || r1.sales === 0, `got ${r1?.sales}`);
ok('6b the kept line still sells 1 unit', rows6.find(r => r.name === 'R2')?.sales === 1);
const legacyQty = productSalesRows([{ ...returned, items: [{ id: 'l', name: 'L', price: 5, total: 5, costPrice: 1 }] }])[0];
ok('6c a line with no stored quantity still counts as 1', legacyQty.sales === 1);

// ---------- 2. partial refund on a later day ----------
const day1 = { from: '2026-12-01', to: '2026-12-01' }, day2 = { from: '2026-12-02', to: '2026-12-02' }, both = { from: '2026-12-01', to: '2026-12-02' };
const partialInv: ProfitInvoiceInput = { id: 'A', status: 'paid', paymentType: 'cash', total: 50, taxAmount: 0, profit: 20, originalProfit: 40, createdAt: '2026-12-01T10:00:00' };
const partialEv = [{ invoiceId: 'A', date: '2026-12-02T10:00:00', amountWithTax: 50, profitReduction: 20 }];
const sum2 = (range: { from: string; to: string }, inv = partialInv, ev = partialEv) => computeProfitSummary({ invoices: [inv], partialRefunds: ev, range });
let r = sum2(day1);
ok('2a sale day alone keeps the sale: sales 100, profit 40, 1 invoice (was 50 / 20)', near(r.salesWithTax, 100) && near(r.realizedProfit, 40) && r.orders === 1, `got ${r.salesWithTax}/${r.realizedProfit}/${r.orders}`);
r = sum2(day2);
ok('2b refund day alone: sales -50, profit -20, 0 invoices', near(r.salesWithTax, -50) && near(r.realizedProfit, -20) && r.orders === 0, `got ${r.salesWithTax}/${r.realizedProfit}/${r.orders}`);
r = sum2(both);
ok('2c both days: 50 / 20 / 1 — the reduction counted once, on its day', near(r.salesWithTax, 50) && near(r.realizedProfit, 20) && r.orders === 1, `got ${r.salesWithTax}/${r.realizedProfit}/${r.orders}`);
ok('2d day rows: 12-01 = 100 / 40, 12-02 = -50 / -20',
  near(r.days.find(d => d.date === '2026-12-01')?.salesWithTax ?? NaN, 100) && near(r.days.find(d => d.date === '2026-12-02')?.realizedProfit ?? NaN, -20));
// the SQL case of the audit: two lines 220 incl. tax (net 200, profit 20) on 12-05, one returned on 12-07
const sqlInv: ProfitInvoiceInput = { id: 'S', status: 'paid', paymentType: 'cash', total: 110, taxAmount: 10, taxRate: 10, profit: 10, originalProfit: 20, createdAt: '2026-12-05T10:00:00' };
const sqlEv = [{ invoiceId: 'S', date: '2026-12-07T09:00:00', amountWithTax: 110, profitReduction: 10 }];
r = computeProfitSummary({ invoices: [sqlInv], partialRefunds: sqlEv, range: { from: '2026-12-05', to: '2026-12-05' } });
ok('2e SQL case, sale day: 220 incl. tax, 200 net, profit 20 (was 110 / 10)', near(r.salesWithTax, 220) && near(r.sales, 200) && near(r.realizedProfit, 20), `got ${r.salesWithTax}/${r.sales}/${r.realizedProfit}`);
r = computeProfitSummary({ invoices: [sqlInv], partialRefunds: sqlEv, range: { from: '2026-12-07', to: '2026-12-07' } });
ok('2f SQL case, refund day: -110 incl. tax, -100 net, -10 profit', near(r.salesWithTax, -110) && near(r.sales, -100) && near(r.realizedProfit, -10), `got ${r.salesWithTax}/${r.sales}/${r.realizedProfit}`);
r = sum2(day2, partialInv, [{ ...partialEv[0], profitReduction: null }]);
ok('2g an old log without profit_reduction takes it from the sale snapshot (40 - 20)', near(r.realizedProfit, -20), `got ${r.realizedProfit}`);
r = sum2(day1, { ...partialInv, total: 0, profit: 0 }, [{ ...partialEv[0], amountWithTax: 50 }, { invoiceId: 'A', date: '2026-12-03T10:00:00', amountWithTax: 50, profitReduction: 20 }]);
ok('2h every line returned later, sale day alone still 100 / 40', near(r.salesWithTax, 100) && near(r.realizedProfit, 40), `got ${r.salesWithTax}/${r.realizedProfit}`);
const all3 = computeProfitSummary({ invoices: [{ ...partialInv, total: 0, profit: 0 }], range: { from: '2026-12-01', to: '2026-12-03' },
  partialRefunds: [partialEv[0], { invoiceId: 'A', date: '2026-12-03T10:00:00', amountWithTax: 50, profitReduction: 20 }] });
ok('2i ... and over the whole time it nets to 0 / 0', near(all3.salesWithTax, 0) && near(all3.realizedProfit, 0), `got ${all3.salesWithTax}/${all3.realizedProfit}`);
// partially refunded on 12-02, then the rest fully refunded on 12-05 (after the period): the period keeps its partial refund
const thenFull = { ...partialInv, status: 'refunded', profit: 0, refundedAt: '2026-12-05T10:00:00' };
r = sum2(both, thenFull);
ok('2k partial refund then a full refund after the period: 50 / 20 for 12-01..12-02 (the recorded reduction is kept)', near(r.salesWithTax, 50) && near(r.realizedProfit, 20) && r.orders === 1, `got ${r.salesWithTax}/${r.realizedProfit}/${r.orders}`);
r = sum2({ from: '2026-12-01', to: '2026-12-05' }, thenFull);
// Rule changed with the review of 1.5.305 #1 (D-47 (11)): the full refund is an event on its own day like the server's, so
// the invoice stays a sale of 12-01 (1 invoice) and the period nets to 0 (was: the invoice dropped, 0 invoices).
ok('2l ... a period that holds the full refund nets to 0 (sale on its day, refunds on theirs; 1 invoice sold)', near(r.salesWithTax, 0) && near(r.realizedProfit, 0) && r.orders === 1, `got ${r.salesWithTax}/${r.realizedProfit}/${r.orders}`);
const noEvents = computeProfitSummary({ invoices: [{ ...partialInv, total: 100, profit: 40 }], range: day1 });
ok('2j an invoice with no partial refund is unchanged', near(noEvents.salesWithTax, 100) && near(noEvents.realizedProfit, 40));

// ---------- 3. cashier filter and invoice count, sale refunded after the period ----------
type Inv3 = ReportInvoice & { id: string; createdAt: string; cashierName?: string; paymentType?: string; originalProfit?: number | null; refundedAt?: string | null };
const refundedLater: Inv3 = { id: 'R', type: 'sale', status: 'refunded', paymentType: 'cash', cashierName: 'A', total: 100, taxAmount: 0, profit: 0, originalProfit: 40, refundedAt: '2026-12-02T09:00:00', createdAt: '2026-12-01T10:00:00' };
const filtersA = { status: 'all', cashierId: 'A', paymentType: 'all', search: '' };
const filtersAll = { status: 'all', cashierId: 'all', paymentType: 'all', search: '' };
const dayOf = (v: string) => v.slice(0, 10);
const setA = reportInvoiceSet([refundedLater], filtersA, day1, dayOf, '-');
ok('3a cashier A: the sale refunded after the period passes the filter (was dropped)', !!setA.passingIds?.has('R'));
ok('3b ... and is one of the period\'s invoices (count / average base)', setA.inRange.length === 1, `got ${setA.inRange.length}`);
const asEngine = (i: Inv3): ProfitInvoiceInput => ({ ...i, total: Number(i.total), profit: Number(i.profit) });
const sum3 = (filter?: Set<string>) => computeProfitSummary({
  invoices: [asEngine(refundedLater)], range: day1, invoiceFilter: filter ? (i => filter.has(i.id)) : undefined });
let s3 = sum3(setA.passingIds);
ok('3c cashier A: 100 / 40 / 1 invoice (was 0 / 0 / 0)', near(s3.salesWithTax, 100) && near(s3.realizedProfit, 40) && s3.orders === 1, `got ${s3.salesWithTax}/${s3.realizedProfit}/${s3.orders}`);
const setAll = reportInvoiceSet([refundedLater], filtersAll, day1, dayOf, '-');
s3 = sum3(setAll.passingIds);
ok('3d no filter: the invoice count and the sales come from the same set (1 invoice, average 100)', setAll.inRange.length === s3.orders && s3.orders === 1 && near(s3.salesWithTax / s3.orders, 100), `got ${setAll.inRange.length}/${s3.orders}`);
const refundedInside = { ...refundedLater, refundedAt: '2026-12-01T18:00:00' };
const setIn = reportInvoiceSet([refundedInside], filtersA, day1, dayOf, '-');
// Rule changed with the review of 1.5.305 #1 (D-47 (11)): a sale refunded inside the period is still one of its invoices
// (sold that day), and its refund nets the period to 0 (was: not one of its invoices).
const s3e = computeProfitSummary({ invoices: [asEngine(refundedInside)], range: day1 });
ok('3e a sale refunded inside the period: one of its invoices, sales and profit net 0', setIn.inRange.length === 1 && s3e.orders === 1 && near(s3e.salesWithTax, 0) && near(s3e.realizedProfit, 0),
  `got ${setIn.inRange.length}/${s3e.orders}/${s3e.salesWithTax}/${s3e.realizedProfit}`);
ok('3f a cancelled invoice never counts', reportInvoiceSet([{ ...refundedLater, status: 'cancelled' }], filtersAll, day1, dayOf, '-').inRange.length === 0);
ok('3g another cashier is still filtered out', !reportInvoiceSet([refundedLater], { ...filtersA, cashierId: 'B' }, day1, dayOf, '-').passingIds?.has('R'));

// ---------- 4. write-off-only day in the chart ----------
const s4 = computeProfitSummary({ invoices: [], writeoffs: [{ invoiceId: null, amount: 45, lossAmount: 45, date: '2026-12-03T12:00:00' }], range: { from: '2026-12-03', to: '2026-12-03' } });
const chartDays = s4.days.filter(isReportDay);
ok('4a the write-off day stays in the chart (was dropped)', chartDays.length === 1 && chartDays[0].date === '2026-12-03');
const chartNet = chartDays.reduce((s, d) => s + d.realizedProfit - d.badDebtLoss, 0);
ok('4b chart days add up to the card: -45', near(chartNet, -45) && near(s4.netProfit, -45), `got ${chartNet} / ${s4.netProfit}`);
ok('4c an empty day is still left out', !isReportDay({ sales: 0, realizedProfit: 0, orders: 0, badDebtLoss: 0 }));

console.log(`\nreport-audit-1303: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
