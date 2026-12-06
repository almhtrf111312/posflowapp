import { invoiceGrossSales, invoiceNetSales, isSalesInvoice, itemNetRevenue, itemProfit, itemUnitCost, ledgerByDay, ledgerTotal, returnsReportRows } from '../report-metrics';

function eq(actual: number | boolean, expected: number | boolean, message: string) {
  const ok = typeof expected === 'number' ? Math.abs(Number(actual) - expected) < 1e-6 : actual === expected;
  if (!ok) throw new Error(`${message}: expected ${expected}, got ${actual}`);
  console.log(`PASS ${message}`);
}

// المبيعات بدون الضريبة
eq(invoiceNetSales({ total: 118, taxAmount: 18 }), 100, 'net sales excludes tax');
// T-4 (owner 2026-11-26): the sales figure in every report includes tax, like the daily closing ($57.00, not $56.62)
eq(invoiceGrossSales({ total: 118, taxAmount: 18 }), 118, 'displayed sales include tax');
eq([{ total: 8, taxAmount: 0.38095238 }, { total: 49, taxAmount: 0 }].reduce((s, i) => s + invoiceGrossSales(i), 0), 57, 'live day: sales 57.00 = sum of invoice totals');
// المعدومة ضمن المبيعات، المستردة والملغاة والمشتريات لا
eq(isSalesInvoice({ type: 'sale', status: 'written_off' }), true, 'written-off counts as sales');
eq(isSalesInvoice({ type: 'sale', status: 'refunded' }), false, 'refunded excluded');
eq(isSalesInvoice({ type: 'sale', status: 'cancelled' }), false, 'cancelled excluded');
eq(isSalesInvoice({ type: 'purchase', status: 'paid' }), false, 'purchase excluded');
// إيراد البند مع ضريبة شاملة 10%
eq(itemNetRevenue({ price: 110, quantity: 2, total: 220 }, { taxMode: 'inclusive', taxRate: 10 }), 200, 'inclusive tax removed from item');
eq(itemNetRevenue({ price: 100, quantity: 2 }, { taxMode: 'exclusive', taxRate: 10 }), 200, 'exclusive price already net');
// تكلفة لحظة البيع تتقدم على تكلفة الكتالوج الحالية
eq(itemUnitCost({ costPrice: 60 }, 80), 60, 'sale-time cost wins over catalog');
eq(itemUnitCost({}, 80), 80, 'catalog cost used when sale-time cost missing');
// البيع بخسارة يظهر سالباً
eq(itemProfit({ price: 50, quantity: 2, total: 100, costPrice: 70 }, {}), -40, 'loss shown as negative');
eq(itemProfit({ price: 50, quantity: 1, total: 50, profit: 12 }, {}), 12, 'stored item profit used');
// Gemini audit ACC-09 (2026-12-06): a line whose stored profit is 0 (the discount ate it) is recomputed WITH its share of
// the invoice discount, never as a phantom profit. Inclusive tax: only the net part of the discount lowers the profit.
eq(itemProfit({ price: 100, quantity: 1, total: 100, costPrice: 80, profit: 0 }, { subtotal: 100, discount: 20 }), 0, 'stored 0 after discount stays 0 (no phantom 20)');
eq(itemProfit({ price: 115, quantity: 1, total: 115, costPrice: 70, profit: 0 }, { subtotal: 115, discount: 23, taxMode: 'inclusive', taxRate: 15 }), 10, 'inclusive: 100 net - 20 net discount - 70 cost = 10');
eq(itemProfit({ price: 50, quantity: 2, total: 100, costPrice: 30 }, { subtotal: 200, discount: 20 }), 30, 'half the lines take half the discount: 100 - 10 - 60');
eq(itemProfit({ price: 50, quantity: 2, total: 100, costPrice: 30 }, {}), 40, 'no discount: unchanged');

// ACC-08 (owner 2026-12-06): inventory valuation adjustment (purchase return/cancel/edit) is its own report line, in the net
const dayOf = (d: string) => d.slice(0, 10);
const adj = [
  { date: '2026-12-01T10:00:00Z', amountUsd: -12.5 },
  { date: '2026-12-01T18:00:00Z', amountUsd: 2.5 },
  { date: '2026-12-03T09:00:00Z', amountUsd: 7 },
  { date: '2026-11-30T23:00:00Z', amountUsd: 100 },
];
eq(ledgerTotal(adj, '2026-12-01', '2026-12-03', dayOf), -3, 'valuation total in range: -12.5 + 2.5 + 7 (out-of-range 100 ignored)');
eq(ledgerByDay(adj, '2026-12-01', '2026-12-03', dayOf).get('2026-12-01') ?? NaN, -10, 'valuation per day sums same-day rows');
eq([...ledgerByDay(adj, '2026-12-01', '2026-12-03', dayOf).values()].reduce((s, v) => s + v, 0), ledgerTotal(adj, '2026-12-01', '2026-12-03', dayOf), 'sum of days = card total');
eq(ledgerTotal(undefined, '2026-12-01', '2026-12-03', dayOf), 0, 'no ledger rows → 0');
// Net profit like the period close: realized − expenses − bad debt + valuation
eq(100 - 30 - 5 + ledgerTotal(adj, '2026-12-01', '2026-12-03', dayOf), 62, 'net includes valuation adjustment');

// ACC-09 (owner 2026-12-06): returns report shows every partial refund with its own day and amount
const invs = [
  { id: 'INV-1', type: 'sale', status: 'refunded', total: 50, createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-02T08:00:00Z' },
  // fully refunded through partials → total 0 → no zero row; its partials represent it
  { id: 'INV-2', type: 'sale', status: 'refunded', total: 0, createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-03T09:00:00Z' },
  { id: 'INV-3', type: 'sale', status: 'paid', total: 80, createdAt: '2026-12-01T10:00:00Z', customerName: 'Ali' },
  { id: 'INV-4', type: 'purchase', status: 'refunded', total: 999, createdAt: '2026-12-01T10:00:00Z' },
];
const partials = [
  { invoiceNumber: 'INV-2', date: '2026-12-02T10:00:00Z', amountUsd: 30 },
  { invoiceNumber: 'INV-2', date: '2026-12-03T09:00:00Z', amountUsd: 20 },
  { invoiceNumber: 'INV-3', date: '2026-12-03T11:00:00Z', amountUsd: 15.25 },
  { invoiceNumber: 'INV-3', date: '2026-12-09T11:00:00Z', amountUsd: 4 },
];
const rr = returnsReportRows(invs, partials, '2026-12-01', '2026-12-05', dayOf);
eq(rr.length, 4, 'rows: 1 full refund + 3 in-range partials (no zero row, no purchase)');
eq(rr.reduce((s, r) => s + r.amount, 0), 115.25, 'returns total = 50 + 30 + 20 + 15.25');
eq(rr.filter(r => r.partial).length, 3, 'partial rows flagged');
eq(rr.some(r => r.id === 'INV-2' && !r.partial), false, 'fully-partial-refunded invoice with total 0 has no zero row');
eq(rr.find(r => r.id === 'INV-3')?.customer === 'Ali', true, 'partial row takes the invoice customer');
eq(rr.find(r => r.id === 'INV-3')?.saleDay === '2026-12-01', true, 'partial row keeps the sale day');
eq(rr[0].day >= rr[rr.length - 1].day, true, 'newest first');
eq(returnsReportRows(invs, undefined, '2026-12-01', '2026-12-05', dayOf).length, 1, 'without the activity log only full refunds (old behaviour)');
