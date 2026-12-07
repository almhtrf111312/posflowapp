// D-47 (owner 2026-12-07): partial refunds dated everywhere a past period is read. Runs the REAL modules the screens use:
//  A. credit invoice with a partial refund: realized and pending profit replayed like the server's accounting events
//     (_invoice_accounting_state: profit x collected / total, each change on its own day)
//  B. daily closing: sale day keeps the sale, refund day carries the refund, cash + digital + credit = revenue
//  C. customers list = the engine's per-invoice sales (adds up to the sales card)
//  D. products list: sold on the sale day, returned products (stock movements) on the refund day
import { computeProfitSummary, type ProfitInvoiceInput, type ProfitPartialRefundInput } from '../profit-engine';
import { productSalesRows, customerSalesRows, dailyClosingFigures, type ReportInvoice } from '../report-metrics';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const day = (v: string) => v.slice(0, 10);

// ---------- A. credit invoice ----------
// Sold 12-01 for 100 (no tax), profit 20, 40 paid at sale. 12-03 paid 30 (open debt 30). 12-05 partial refund 40,
// profit reduction 8: the server takes min(40, 30) = 30 off the debt and 10 out of what was collected.
// Now: total 60, profit 12, collected 60, debt 0 -> status paid.
// Server (_invoice_accounting_state): 12-01 realized 20x40/100 = 8; 12-03 20x70/100 = 14 (+6); 12-05 12x60/60 = 12 (-2).
const credit: ProfitInvoiceInput = {
  id: 'C1', type: 'sale', status: 'paid', paymentType: 'debt', total: 60, taxAmount: 0, profit: 12, debtPaid: 60, paidAtSale: 40,
  createdAt: '2026-12-01T10:00:00',
};
const pay = [{ invoiceId: 'C1', amount: 30, date: '2026-12-03T10:00:00' }];
const refund: ProfitPartialRefundInput[] = [{ invoiceId: 'C1', date: '2026-12-05T10:00:00', amountWithTax: 40, profitReduction: 8, debtReduced: 30 }];
const run = (from: string, to: string, refunds = refund) =>
  computeProfitSummary({ invoices: [credit], payments: pay, partialRefunds: refunds, range: { from, to }, dayOf: day });

const d1 = run('2026-12-01', '2026-12-01');
ok('A1 sale day keeps the sale: sales 100 (was 60)', near(d1.salesWithTax, 100), `got ${d1.salesWithTax}`);
ok('A2 sale day realized 8 = 20 x 40/100 (was 6)', near(d1.realizedProfit, 8), `got ${d1.realizedProfit}`);
ok('A3 pending at the end of 12-01 = 20 x 60/100 = 12 (was 6)', near(d1.pendingProfit, 12), `got ${d1.pendingProfit}`);
const d3 = run('2026-12-03', '2026-12-03');
ok('A4 collection day realized +6', near(d3.realizedProfit, 6), `got ${d3.realizedProfit}`);
ok('A5 pending at the end of 12-03 = 20 x 30/100 = 6', near(d3.pendingProfit, 6), `got ${d3.pendingProfit}`);
const d5 = run('2026-12-05', '2026-12-05');
ok('A6 refund day: sales -40 (was 0)', near(d5.salesWithTax, -40), `got ${d5.salesWithTax}`);
ok('A7 refund day realized -2 = 12 x 60/60 - 14 (was 0)', near(d5.realizedProfit, -2), `got ${d5.realizedProfit}`);
const all = run('2026-12-01', '2026-12-31');
ok('A8 whole period: sales 60, realized 12 = the invoice now, pending 0', near(all.salesWithTax, 60) && near(all.realizedProfit, 12) && near(all.pendingProfit, 0),
  `got ${all.salesWithTax} / ${all.realizedProfit} / ${all.pendingProfit}`);
const sumDays = all.days.reduce((s, d) => s + d.realizedProfit, 0);
ok('A9 the days add up to the period', near(sumDays, all.realizedProfit), `got ${sumDays}`);
// an older log without debt_reduced: the server rule min(amount, open debt) is replayed and gives the same result
const noDebtPart = run('2026-12-05', '2026-12-05', [{ ...refund[0], debtReduced: null }]);
const noDebtPart1 = run('2026-12-01', '2026-12-01', [{ ...refund[0], debtReduced: null }]);
ok('A10 without debt_reduced: same refund day (-2) and sale day (8)', near(noDebtPart.realizedProfit, -2) && near(noDebtPart1.realizedProfit, 8),
  `got ${noDebtPart.realizedProfit} / ${noDebtPart1.realizedProfit}`);
// the ledger also holds the down payment as its own `:down` row, stamped at the sale's instant (same transaction): without
// debt_reduced the replay starts from paid_at_sale and must not count that row a second time (found by the PGlite cross-check
// against the server's invoice_accounting_events, 2026-12-07)
const withDown = [{ invoiceId: 'C1', amount: 40, date: '2026-12-01T10:00:00' }, ...pay];
const dn = (from: string, to: string) => computeProfitSummary({ invoices: [credit], payments: withDown, partialRefunds: [{ ...refund[0], debtReduced: null }], range: { from, to }, dayOf: day });
ok('A13 down-payment row + no debt_reduced: sale day 8, refund day -2, period 12 (not 16 / -6)',
  near(dn('2026-12-01', '2026-12-01').realizedProfit, 8) && near(dn('2026-12-05', '2026-12-05').realizedProfit, -2) && near(dn('2026-12-01', '2026-12-31').realizedProfit, 12),
  `got ${dn('2026-12-01', '2026-12-01').realizedProfit} / ${dn('2026-12-05', '2026-12-05').realizedProfit} / ${dn('2026-12-01', '2026-12-31').realizedProfit}`);
// refund taken wholly off the debt, before any later payment: collected stays 40, profit share unchanged
const credit2: ProfitInvoiceInput = { ...credit, id: 'C2', status: 'pending', total: 80, profit: 16, debtPaid: 40 };
const r2 = computeProfitSummary({ invoices: [credit2], partialRefunds: [{ invoiceId: 'C2', date: '2026-12-02T09:00:00', amountWithTax: 20, profitReduction: 4, debtReduced: 20 }],
  range: { from: '2026-12-01', to: '2026-12-01' }, dayOf: day });
ok('A11 sale day of a credit invoice refunded later off the debt: sales 100, realized 8, pending 12', near(r2.salesWithTax, 100) && near(r2.realizedProfit, 8) && near(r2.pendingProfit, 12),
  `got ${r2.salesWithTax} / ${r2.realizedProfit} / ${r2.pendingProfit}`);
const r2b = computeProfitSummary({ invoices: [credit2], partialRefunds: [{ invoiceId: 'C2', date: '2026-12-02T09:00:00', amountWithTax: 20, profitReduction: 4, debtReduced: 20 }],
  range: { from: '2026-12-02', to: '2026-12-02' }, dayOf: day });
ok('A12 its refund day: sales -20, realized 0 (16 x 40/80 = 8 before and after), pending 8', near(r2b.salesWithTax, -20) && near(r2b.realizedProfit, 0) && near(r2b.pendingProfit, 8),
  `got ${r2b.salesWithTax} / ${r2b.realizedProfit} / ${r2b.pendingProfit}`);

// ---------- B. daily closing ----------
// cash invoice K1 sold 12-01 for 50 (now 30 after a 20 refund on 12-02), credit C1 above, digital invoice G1 12-01 for 25
const cash = { id: 'K1', type: 'sale', status: 'paid', paymentType: 'cash', paymentMethod: 'cash', total: 30, taxAmount: 0, profit: 6, createdAt: '2026-12-01T11:00:00' };
const digital = { id: 'G1', type: 'maintenance', status: 'paid', paymentType: 'cash', paymentMethod: 'digital', total: 25, taxAmount: 0, profit: 5, createdAt: '2026-12-01T12:00:00' };
const refunds = [...refund, { invoiceId: 'K1', date: '2026-12-02T10:00:00', amountWithTax: 20, profitReduction: 4 }];
const closing = (d: string) => dailyClosingFigures({ invoices: [credit, cash, digital], payments: pay, partialRefunds: refunds, day: d, dayOf: day });
const c1 = closing('2026-12-01');
ok('B1 12-01: cash 50 (was 30), digital 25, credit 100 (was 60)', near(c1.cash, 50) && near(c1.digital, 25) && near(c1.debt, 100), `got ${c1.cash} / ${c1.digital} / ${c1.debt}`);
ok('B2 12-01: sales 150 + maintenance 25 = cash + digital + credit', near(c1.sales, 150) && near(c1.maintenance, 25) && near(c1.sales + c1.maintenance, c1.cash + c1.digital + c1.debt),
  `got ${c1.sales} + ${c1.maintenance}`);
const c2 = closing('2026-12-02');
ok('B3 12-02: the cash refund lands here: cash -20, profit -4', near(c2.cash, -20) && near(c2.sales, -20) && near(c2.realizedProfit, -4), `got ${c2.cash} / ${c2.realizedProfit}`);
const c5 = closing('2026-12-05');
ok('B4 12-05: the credit refund lands here: credit -40, realized -2, split adds up', near(c5.debt, -40) && near(c5.realizedProfit, -2) && near(c5.sales, c5.cash + c5.digital + c5.debt),
  `got ${c5.debt} / ${c5.realizedProfit}`);

// ---------- C. customers ----------
const sumAll = computeProfitSummary({ invoices: [credit, cash, digital], payments: pay, partialRefunds: refunds, range: { from: '2026-12-01', to: '2026-12-01' }, dayOf: day });
const customers = customerSalesRows(sumAll.invoiceSales, [{ id: 'C1', customerName: 'Ali' }, { id: 'K1' }, { id: 'G1', customerName: 'Ali' }], 'cash');
const ali = customers.find(c => c.name === 'Ali');
ok('C1 customer Ali on 12-01: 100 + 25 = 125, 2 invoices (credit sold for 100, was 60)', !!ali && near(ali.total, 125) && ali.orders === 2, JSON.stringify(customers));
ok('C2 customers add up to the sales card', near(customers.reduce((s, c) => s + c.total, 0), sumAll.salesWithTax));
const sum5 = computeProfitSummary({ invoices: [credit, cash, digital], payments: pay, partialRefunds: refunds, range: { from: '2026-12-05', to: '2026-12-05' }, dayOf: day });
const cust5 = customerSalesRows(sum5.invoiceSales, [{ id: 'C1', customerName: 'Ali' }], 'cash');
ok('C3 the refund day carries the customer\'s return (-40, no new invoice)', cust5.length === 1 && near(cust5[0].total, -40) && cust5[0].orders === 0, JSON.stringify(cust5));

// ---------- D. products ----------
// Invoice P1 sold 12-01: 2 x A at 10 (cost 6) + 1 x B at 20 (cost 15), no tax, no discount: total 40, profit 13.
// 12-04: 1 x A returned (stock movement of A, same timestamp). Now: A qty 1 (profit 4), B qty 1 (profit 5), total 30, profit 9.
const pInv: ReportInvoice & { id: string; createdAt: string } = {
  id: 'P1', type: 'sale', status: 'paid', taxMode: 'exclusive', subtotal: 30, discount: 0, total: 30, taxAmount: 0, profit: 9, createdAt: '2026-12-01T10:00:00',
  items: [{ id: 'A', name: 'A', price: 10, quantity: 1, total: 10, costPrice: 6, profit: 4 }, { id: 'B', name: 'B', price: 20, quantity: 1, total: 20, costPrice: 15, profit: 5 }],
};
const at = '2026-12-04 09:00:00.123456+00';
const pRefund = [{ invoiceNumber: 'P1', date: at, amountUsd: 10, profitReduction: 4, restoredUnits: 1 }];
const moves = [{ invoiceNumber: 'P1', productId: 'A', quantity: 1, date: at }];
const dated = (from: string, to: string, m = moves) => ({ partialRefunds: pRefund, movements: m, range: { from, to }, dayOf: day, refundInvoices: [pInv], unattributedLabel: 'UNK' });
const p1 = productSalesRows([pInv], undefined, dated('2026-12-01', '2026-12-01'));
const a1 = p1.find(r => r.name === 'A');
ok('D1 sale day: A sold 2 units, revenue 20, profit 8 (was 1 / 10 / 4)', !!a1 && near(a1.sales, 2) && near(a1.revenue, 20) && near(a1.profit, 8), JSON.stringify(p1));
ok('D2 sale-day products add up to the sale (40, profit 13)', near(p1.reduce((s, r) => s + r.revenue, 0), 40) && near(p1.reduce((s, r) => s + r.profit, 0), 13));
const p4 = productSalesRows([], undefined, dated('2026-12-04', '2026-12-04'));
ok('D3 refund day: A -1 unit, revenue -10, profit -4', p4.length === 1 && p4[0].name === 'A' && near(p4[0].sales, -1) && near(p4[0].revenue, -10) && near(p4[0].profit, -4), JSON.stringify(p4));
const pAll = productSalesRows([pInv], undefined, dated('2026-12-01', '2026-12-31'));
const aAll = pAll.find(r => r.name === 'A');
ok('D4 whole period: A 1 unit, revenue 10, profit 4 (= the invoice now)', !!aAll && near(aAll.sales, 1) && near(aAll.revenue, 10) && near(aAll.profit, 4), JSON.stringify(pAll));
// no stock movement (an untracked product): the return is one unattributed amount on both days, never a guessed product
const pNo = productSalesRows([pInv], undefined, dated('2026-12-01', '2026-12-01', []));
const unk = pNo.find(r => r.name === 'UNK');
ok('D5 without a movement: sale day = lines left + unattributed 10 (profit 4); total still 40', !!unk && near(unk.revenue, 10) && near(unk.profit, 4)
  && near(pNo.reduce((s, r) => s + r.revenue, 0), 40), JSON.stringify(pNo));
// a movement that does not explain the refund (units differ from restored_units) is not trusted
const pBad = productSalesRows([], undefined, dated('2026-12-04', '2026-12-04', [{ ...moves[0], quantity: 2 }]));
ok('D6 a movement that disagrees with the log is ignored (unattributed -10)', pBad.length === 1 && pBad[0].name === 'UNK' && near(pBad[0].revenue, -10), JSON.stringify(pBad));
// with tax (exclusive 10%) and a discount, the product revenue of the sale day = the engine's sales net of tax
const tInv: ReportInvoice & { id: string; createdAt: string } = {
  // sold: 2 lines of 10, discount 2, tax 10% -> net 18, tax 1.8, total 19.8, profit 2 (each line 10 x 0.9 - 8 = 1).
  // A returned on 12-04: the server scales subtotal, discount and tax -> subtotal 10, discount 1, tax 0.9, total 9.9, profit 1.
  id: 'T1', type: 'sale', status: 'paid', taxMode: 'exclusive', taxRate: 10, subtotal: 10, discount: 1, total: 9.9, taxAmount: 0.9, profit: 1, createdAt: '2026-12-01T10:00:00',
  items: [{ id: 'A', name: 'A', price: 10, quantity: 0, total: 0, costPrice: 8, profit: 0, refunded: true }, { id: 'B', name: 'B', price: 10, quantity: 1, total: 10, costPrice: 8, profit: 1 }],
};
const tAt = '2026-12-04 10:00:00+00';
const tDated = { partialRefunds: [{ invoiceNumber: 'T1', date: tAt, amountUsd: 9.9, profitReduction: 1, restoredUnits: 1 }],
  movements: [{ invoiceNumber: 'T1', productId: 'A', quantity: 1, date: tAt }], range: { from: '2026-12-01', to: '2026-12-01' }, dayOf: day, refundInvoices: [tInv], unattributedLabel: 'UNK' };
const tRows = productSalesRows([tInv], undefined, tDated);
const tEngine = computeProfitSummary({ invoices: [{ ...tInv, paymentType: 'cash', total: 9.9 }], partialRefunds: [{ invoiceId: 'T1', date: tAt, amountWithTax: 9.9, profitReduction: 1 }],
  range: { from: '2026-12-01', to: '2026-12-01' }, dayOf: day });
ok('D7 tax + discount: sale-day product revenue = engine sales net of tax (18)', near(tRows.reduce((s, r) => s + r.revenue, 0), tEngine.sales) && near(tEngine.sales, 18),
  `got ${tRows.reduce((s, r) => s + r.revenue, 0)} vs ${tEngine.sales}`);
ok('D8 tax + discount: sale-day product profit = engine profit (2)', near(tRows.reduce((s, r) => s + r.profit, 0), tEngine.realizedProfit) && near(tEngine.realizedProfit, 2),
  `got ${tRows.reduce((s, r) => s + r.profit, 0)} vs ${tEngine.realizedProfit}`);

const tEngine4 = computeProfitSummary({ invoices: [{ ...tInv, paymentType: 'cash', total: 9.9 }], partialRefunds: [{ invoiceId: 'T1', date: tAt, amountWithTax: 9.9, profitReduction: 1 }],
  range: { from: '2026-12-04', to: '2026-12-04' }, dayOf: day });
const tRows4 = productSalesRows([], undefined, { ...tDated, range: { from: '2026-12-04', to: '2026-12-04' } });
ok('D9 refund day with tax + discount: products -9 revenue, -1 profit = the engine', near(tRows4.reduce((s, r) => s + r.revenue, 0), tEngine4.sales) && near(tEngine4.sales, -9)
  && near(tRows4.reduce((s, r) => s + r.profit, 0), tEngine4.realizedProfit) && near(tEngine4.realizedProfit, -1), JSON.stringify(tRows4) + ` engine ${tEngine4.sales}/${tEngine4.realizedProfit}`);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
