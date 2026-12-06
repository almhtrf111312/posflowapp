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
