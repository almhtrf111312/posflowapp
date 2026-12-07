/**
 * مقاييس موحّدة للتقارير (دالة نقية بلا تخزين ولا شبكة).
 *
 * القاعدة المعتمدة في كل التقارير:
 * - المبيعات المعروضة = إجمالي الفاتورة شاملاً الضريبة (قرار المالك 2026-11-26)، مثل الإغلاق اليومي.
 *   الضريبة تُعرض منفصلة في تقرير الضريبة، والربح يُحسب دائماً بدون الضريبة (F-07).
 * - الفاتورة المعدومة تبقى ضمن المبيعات؛ المستردة والملغاة تُستبعد.
 * - تكلفة البند هي تكلفته لحظة البيع (item.costPrice)، ولا يُرجع لتكلفة الكتالوج الحالية
 *   إلا إذا لم تُحفظ مع البند، حتى لا يتغير التاريخ عند تعديل سعر التكلفة لاحقاً.
 * - الربح السالب (بيع بخسارة) يظهر بقيمته ولا يُخفى كصفر.
 */

import { isCountedAsOf } from './profit-engine';

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export interface MetricInvoice {
  type?: string;
  status?: string;
  total?: number;
  taxAmount?: number;
  taxRate?: number;
  taxMode?: 'inclusive' | 'exclusive' | string;
  /** Lines total before the invoice discount (to share the discount between lines). */
  subtotal?: number;
  /** Invoice-level discount (USD). */
  discount?: number;
}

export interface MetricItem {
  id?: string;
  name?: string;
  price?: number;
  quantity?: number;
  total?: number;
  costPrice?: number | null;
  profit?: number | null;
  refunded?: boolean;
}

/** هل تدخل الفاتورة في المبيعات؟ (بيع أو صيانة، غير مستردة ولا ملغاة) */
export function isSalesInvoice(inv: MetricInvoice): boolean {
  if (inv.status === 'refunded' || inv.status === 'cancelled') return false;
  if (inv.type && inv.type !== 'sale' && inv.type !== 'maintenance') return false;
  return true;
}

/** مبيعات الفاتورة شاملة الضريبة (الرقم المعروض كـ«المبيعات» في كل التقارير) */
export function invoiceGrossSales(inv: MetricInvoice): number {
  return num(inv.total);
}

/** مبيعات الفاتورة بدون الضريبة (تقرير الضريبة وإقفال الفترة فقط) */
export function invoiceNetSales(inv: MetricInvoice): number {
  return num(inv.total) - num(inv.taxAmount);
}

const isInclusive = (inv: MetricInvoice) =>
  inv.taxMode === 'inclusive' || Boolean((inv as { tax_inclusive?: boolean }).tax_inclusive);

/** إيراد البند بدون الضريبة */
export function itemNetRevenue(item: MetricItem, inv: MetricInvoice): number {
  const qty = num(item.quantity ?? 1);
  const gross = item.total !== undefined && item.total !== null ? num(item.total) : num(item.price) * qty;
  const rate = num(inv.taxRate);
  return isInclusive(inv) && rate > 0 ? gross / (1 + rate / 100) : gross;
}

/** تكلفة البند لحظة البيع، أو تكلفة الكتالوج إن لم تُحفظ مع البند */
export function itemUnitCost(item: MetricItem, catalogCost?: number | null): number {
  if (item.costPrice !== undefined && item.costPrice !== null && Number.isFinite(Number(item.costPrice))) {
    return Number(item.costPrice);
  }
  return num(catalogCost);
}

/** حصة البند من خصم الفاتورة بدون الضريبة (F-07/F-08: الخصم يُوزَّع نسبياً، وجزؤه الضريبي ليس ربحاً) */
export function itemDiscountShare(item: MetricItem, inv: MetricInvoice): number {
  const discount = num(inv.discount);
  const sub = num(inv.subtotal);
  if (discount <= 0 || sub <= 0) return 0;
  const qty = num(item.quantity ?? 1);
  const gross = item.total !== undefined && item.total !== null ? num(item.total) : num(item.price) * qty;
  const share = discount * Math.min(1, Math.max(0, gross / sub));
  const rate = num(inv.taxRate);
  return isInclusive(inv) && rate > 0 ? share / (1 + rate / 100) : share;
}

/** ربح البند: المحفوظ مع البند إن وُجد (بما فيه السالب)، وإلا الإيراد الصافي − حصة الخصم − التكلفة */
export function itemProfit(item: MetricItem, inv: MetricInvoice, catalogCost?: number | null): number {
  const stored = item.profit;
  if (stored !== undefined && stored !== null && Number.isFinite(Number(stored)) && Number(stored) !== 0) {
    return Number(stored);
  }
  return itemNetRevenue(item, inv) - itemDiscountShare(item, inv) - itemUnitCost(item, catalogCost) * num(item.quantity ?? 1);
}

export interface ReportInvoice extends MetricInvoice {
  profit?: number | null;
  discountAmount?: number;
  items?: MetricItem[];
}

/** Catalog cost of a line, used only when the line has no stored cost (Reports passes its product lookup). */
export type CatalogCostOf = (item: MetricItem) => number | null | undefined;

/** The invoice with its lines' total as subtotal when none is stored, so the discount is still shared (F-08). */
function withLineSubtotal<T extends ReportInvoice>(inv: T): T {
  if (num(inv.subtotal) > 0 || !Array.isArray(inv.items)) return inv;
  const sub = inv.items.reduce((s, it) => s + (it.total !== undefined && it.total !== null ? num(it.total) : num(it.price) * num(it.quantity ?? 1)), 0);
  return { ...inv, subtotal: sub };
}

/**
 * ربح الفاتورة في التقارير: المحفوظ إن كان غير صفر (بما فيه السالب)، وإلا يُعاد حسابه من البنود
 * (عمود الربح افتراضيه 0، فالصفر قد يعني صفاً قديماً بلا ربح محفوظ).
 * إعادة الحساب = مجموع ربح البنود بعد حصة كل بند من الخصم (F-08)، وفي الضريبة الشاملة يُستبعد الجزء الضريبي من
 * السعر ومن الخصم (F-09): (المجموع − الخصم)·f − التكلفة. ربح البند المحفوظ هو بعد حصته من الخصم فلا يُخصم الخصم مرتين.
 * (تدقيق 1.5.303 #1: فاتورة تعادل شاملة الضريبة بخصم 11 ظهرت بربح 9، ومع الوضع الشامل −1، والصحيح 0.)
 */
export function invoiceReportProfit(inv: ReportInvoice, catalogCostOf?: CatalogCostOf): number {
  if (inv.profit !== undefined && inv.profit !== null && Number.isFinite(Number(inv.profit)) && Number(inv.profit) !== 0) {
    return Number(inv.profit);
  }
  if (!Array.isArray(inv.items) || inv.items.length === 0) return 0;
  const base = withLineSubtotal(inv);
  return round8m(inv.items.reduce((s, item) => s + itemProfit(item, base, catalogCostOf?.(item)), 0));
}

export type ProductSalesRow = { name: string; sales: number; revenue: number; profit: number };

/** تقرير المنتجات: الوحدات والإيراد بدون الضريبة والربح لكل منتج، مرتبة بالإيراد. */
export function productSalesRows(invoices: ReportInvoice[], catalogCostOf?: CatalogCostOf): ProductSalesRow[] {
  const map: Record<string, ProductSalesRow> = {};
  invoices.forEach(inv => {
    if (!Array.isArray(inv.items)) return;
    const base = withLineSubtotal(inv);
    inv.items.forEach(item => {
      // A fully returned line sold nothing (audit 1.5.303 #6: `quantity || 1` turned its 0 into one unit); only a line with
      // no stored quantity counts as 1.
      const qty = item.quantity === undefined || item.quantity === null ? 1 : num(item.quantity);
      if (item.refunded || qty <= 0) return;
      const key = item.id || item.name || '';
      if (!map[key]) map[key] = { name: item.name || '', sales: 0, revenue: 0, profit: 0 };
      map[key].sales += qty;
      // F-08: the line's revenue is net of its share of the invoice discount, so the lines add up to the invoice (audit #5)
      map[key].revenue += itemNetRevenue(item, base) - itemDiscountShare(item, base);
      map[key].profit += itemProfit(item, base, catalogCostOf?.(item));
    });
  });
  return Object.values(map).sort((a, b) => b.revenue - a.revenue);
}

export interface ReportFilters { status: string; cashierId: string; paymentType: string; search?: string }

type FilterableInvoice = ReportInvoice & {
  id: string; createdAt: string; paymentType?: string; cashierName?: string; customerName?: string;
  /** From withProfitSnapshots: a sale refunded after the period end is still a sale of that period (D-12). */
  originalProfit?: number | null; refundedAt?: string | null;
};

/**
 * فلاتر تقرير المبيعات (الحالة، البائع، طريقة الدفع، البحث) بدون التاريخ، ثم فواتير الفترة.
 * `passingIds` يُمرَّر لمحرك الربح عند وجود فلتر (ربح الآجل يقع في أيام التحصيل، خارج يوم البيع).
 */
export function reportInvoiceSet<T extends FilterableInvoice>(
  invoices: T[], filters: ReportFilters, range: { from: string; to: string }, dayOf: DayOf, unspecifiedLabel: string,
): { inRange: T[]; passingIds?: Set<string> } {
  const passes = (inv: T) => {
    if (!(inv.type === 'sale' || inv.type === 'maintenance')) return false;
    // A refunded invoice is NOT dropped here: it is still a sale of a period that ended before its refund (D-12). The
    // as-of-period-end check below decides, like the profit engine (audit 1.5.303 #3: cashier filter dropped it).
    if (inv.status === 'cancelled') return false;
    if (filters.status !== 'all' && inv.status !== filters.status) return false;
    if (filters.cashierId !== 'all' && (inv.cashierName || unspecifiedLabel) !== filters.cashierId) return false;
    if (filters.paymentType !== 'all' && inv.paymentType !== filters.paymentType) return false;
    if (filters.search) {
      const q = filters.search.toLowerCase();
      if (!((inv.customerName || '').toLowerCase().includes(q) || inv.id.toLowerCase().includes(q))) return false;
    }
    return true;
  };
  const hasActiveFilter = filters.status !== 'all' || filters.cashierId !== 'all' || filters.paymentType !== 'all' || !!filters.search;
  const inRange: T[] = [];
  const passingIds = hasActiveFilter ? new Set<string>() : undefined;
  for (const inv of invoices) {
    if (!passes(inv)) continue;
    passingIds?.add(inv.id);
    const day = dayOf(inv.createdAt);
    if (day && range.from && range.to && day >= range.from && day <= range.to
      && isCountedAsOf({ ...inv, total: num(inv.total), createdAt: inv.createdAt }, range, dayOf)) inRange.push(inv);
  }
  return { inRange, passingIds };
}

/** هل يظهر اليوم في جدول التقرير ورسم صافي الربح؟ */
export function isReportDay(day: { sales: number; realizedProfit: number; orders: number; badDebtLoss?: number }): boolean {
  // A day with only a write-off loss stays, so the chart's days add up to the net-profit card (audit 1.5.303 #4, D-39)
  return !(day.sales === 0 && day.realizedProfit === 0 && day.orders === 0 && !num(day.badDebtLoss));
}

/** يوم من تاريخ (تمرَّر toLocalDateString من date-utils حتى تبقى الدالة نقية). */
export type DayOf = (date: string) => string;

const round8m = (n: number) => Math.round(n * 1e8) / 1e8;

/**
 * مجموع سطور دفتر الأرباح (فرق الصرف، تسوية تقييم المخزون…) لكل يوم داخل الفترة [from, to] (أيام بصيغة YYYY-MM-DD).
 * يستخدمه صافي الربح ومخطط الاتجاه حتى يطابق مجموعُ الأيام البطاقةَ (D-06، ACC-08).
 */
export function ledgerByDay(rows: Array<{ date: string; amountUsd: number }> | undefined, from: string, to: string, dayOf: DayOf): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows ?? []) {
    const d = dayOf(r.date);
    if (!d || d < from || d > to) continue;
    out.set(d, round8m((out.get(d) || 0) + num(r.amountUsd)));
  }
  return out;
}

/** مجموع سطور الدفتر داخل الفترة. */
export function ledgerTotal(rows: Array<{ date: string; amountUsd: number }> | undefined, from: string, to: string, dayOf: DayOf): number {
  let s = 0;
  for (const v of ledgerByDay(rows, from, to, dayOf).values()) s += v;
  return round8m(s);
}

export type ReturnRow = { id: string; day: string; saleDay: string; customer: string; cashier: string; amount: number; partial: boolean };

/**
 * صفوف تقرير المرتجعات (ACC-09، قرار المالك 2026-12-06):
 * - كل استرداد جزئي سطرٌ بمبلغه ويومه الحقيقي (من سجل النشاط الذي يكتبه الخادم).
 * - الفاتورة المستردة كلياً سطرٌ بإجماليها في يوم آخر تعديل لها؛ إن صار إجماليها صفراً لأن كل بنودها أُرجعت
 *   بمرتجعات جزئية فلا سطر لها (مرتجعاتها الجزئية تمثّلها) — قبلها كانت تظهر بمبلغ صفر وتغيب المرتجعات الجزئية.
 */
export function returnsReportRows(
  invoices: Array<MetricInvoice & { id: string; createdAt: string; updatedAt?: string; customerName?: string; cashierName?: string }>,
  partialRefunds: Array<{ invoiceNumber: string; date: string; amountUsd: number }> | undefined,
  from: string, to: string, dayOf: DayOf,
): ReturnRow[] {
  const byId = new Map(invoices.map(inv => [inv.id, inv]));
  const rows: ReturnRow[] = [];
  for (const inv of invoices) {
    if (!(inv.type === 'sale' || inv.type === 'maintenance') || inv.status !== 'refunded') continue;
    if (num(inv.total) <= 0) continue;
    const day = dayOf(inv.updatedAt || inv.createdAt);
    if (day < from || day > to) continue;
    rows.push({ id: inv.id, day, saleDay: dayOf(inv.createdAt), customer: inv.customerName || 'عميل نقدي', cashier: inv.cashierName || '-', amount: invoiceGrossSales(inv), partial: false });
  }
  for (const r of partialRefunds ?? []) {
    const day = dayOf(r.date);
    if (!day || day < from || day > to) continue;
    const inv = byId.get(r.invoiceNumber);
    rows.push({ id: r.invoiceNumber, day, saleDay: inv ? dayOf(inv.createdAt) : '-', customer: inv?.customerName || 'عميل نقدي', cashier: inv?.cashierName || '-', amount: round8m(num(r.amountUsd)), partial: true });
  }
  return rows.sort((a, b) => b.day.localeCompare(a.day));
}
