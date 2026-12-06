import { invoiceGrossSales, invoiceNetSales, isSalesInvoice, itemNetRevenue, itemProfit, itemUnitCost } from '../report-metrics';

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
