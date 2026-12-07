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

import { isCountedAsOf, computeProfitSummary, type ProfitEngineInput } from './profit-engine';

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
  /** 'bulk' lines move stock in base units (quantity x conversionFactor). */
  unit?: string;
  conversionFactor?: number;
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

/** A partial refund as the ledger reads it (activity log `partial_refund`). */
export interface ProductRefundEvent { invoiceNumber: string; date: string; amountUsd: number; profitReduction?: number | null; restoredUnits?: number | null }
/** A product returned by a partial refund (stock_movements, same timestamp as its log row). Quantity in base units. */
export interface ProductRefundMovement { invoiceNumber: string; productId: string; quantity: number; date: string }

/** What dates the products list (D-47): sales on the sale day as sold, returns on the refund day. */
export interface DatedProductInput {
  partialRefunds?: ProductRefundEvent[];
  movements?: ProductRefundMovement[];
  range: { from: string; to: string };
  dayOf: DayOf;
  /** Invoices whose partial refunds in the range count: the profit engine's set (filters passed, counted as of the end). */
  refundInvoices: Array<ReportInvoice & { id: string }>;
  /** Name of the row for a return whose products are unknown (no stock movement that explains it). */
  unattributedLabel: string;
}

const sameInstant = (a: string, b: string) => a === b || (Date.parse(a) === Date.parse(b) && !Number.isNaN(Date.parse(a)));
const lineGross = (it: MetricItem) => (it.total !== undefined && it.total !== null ? num(it.total) : num(it.price) * num(it.quantity ?? 1));
const lineQty = (it: MetricItem) => (it.quantity === undefined || it.quantity === null ? 1 : num(it.quantity));

/**
 * Lines of one invoice as sold, and each partial refund's returned lines (D-47). A refund's products come from its stock
 * movements, accepted only when every product is a line of the invoice, the units match the log's restored_units and the
 * value matches the refunded amount (amount = returned gross x total / subtotal, refund_invoice_partial_atomic); otherwise
 * the refund stays one unattributed amount. Returned units go back on the first line of their product.
 */
function invoiceProductHistory(inv: ReportInvoice & { id: string }, events: ProductRefundEvent[], movements: ProductRefundMovement[]) {
  const items = Array.isArray(inv.items) ? inv.items : [];
  const total = num(inv.total);
  const sub = num(inv.subtotal) > 0 ? num(inv.subtotal) : items.reduce((s, it) => s + lineGross(it), 0);
  const factor = total > 0 && sub > 0 ? total / sub : null;
  const rate = num(inv.taxRate);
  const taxShare = total > 0 ? Math.min(1, Math.max(0, num(inv.taxAmount) / total)) : (rate > 0 ? rate / (100 + rate) : 0);
  const returned = items.map(() => 0);
  const perEvent = events.map(e => {
    const moves = movements.filter(m => m.invoiceNumber === inv.id && sameInstant(m.date, e.date));
    const lines = new Map<number, number>();
    let units = 0;
    let gross = 0;
    let valid = moves.length > 0;
    for (const m of moves) {
      const idx = items.findIndex(it => it.id === m.productId);
      if (idx < 0) { valid = false; break; }
      const it = items[idx];
      const f = it.unit === 'bulk' ? Math.max(1, num(it.conversionFactor) || 1) : 1;
      const q = num(m.quantity) / f;
      lines.set(idx, (lines.get(idx) || 0) + q);
      units += q;
      gross += q * num(it.price);
    }
    if (valid && e.restoredUnits !== null && e.restoredUnits !== undefined && Math.abs(units - num(e.restoredUnits)) > 0.0005) valid = false;
    if (valid && factor !== null && Math.abs(gross * factor - num(e.amountUsd)) > 0.01) valid = false;
    if (valid) for (const [idx, q] of lines) returned[idx] += q;
    return { event: e, lines: valid ? lines : null };
  });
  // Sold quantities, the invoice as sold (subtotal and discount before the refunds: the server scales both together).
  const sold = items.map((it, i) => ({ ...it, quantity: lineQty(it) + returned[i], total: num(it.price) * (lineQty(it) + returned[i]) }));
  const soldSub = Math.max(sub + returned.reduce((s, q, i) => s + q * num(items[i].price), 0), sold.reduce((s, it) => s + lineGross(it), 0));
  const discountRatio = sub > 0 ? num(inv.discount) / sub : 0;
  const soldInv: ReportInvoice = { ...inv, subtotal: soldSub, discount: discountRatio * soldSub };
  return { items, sold, soldInv, perEvent, taxShare };
}

/** Net revenue (after its discount share) and profit of `qty` units of a line, the server's line formula. */
function lineValue(item: MetricItem, qty: number, base: ReportInvoice, catalogCost?: number | null) {
  const part = { ...item, quantity: qty, total: num(item.price) * qty, profit: null };
  const revenue = itemNetRevenue(part, base) - itemDiscountShare(part, base);
  return { revenue, profit: revenue - itemUnitCost(item, catalogCost) * qty };
}

/**
 * تقرير المنتجات: الوحدات والإيراد بدون الضريبة والربح لكل منتج، مرتبة بالإيراد.
 * With `dated` (D-47): each invoice sold in the range counts as sold (before its partial refunds), and each partial refund
 * made in the range is taken off its products on its own day, so a past period keeps what it sold.
 */
export function productSalesRows(invoices: ReportInvoice[], catalogCostOf?: CatalogCostOf, dated?: DatedProductInput): ProductSalesRow[] {
  const map: Record<string, ProductSalesRow> = {};
  const add = (key: string, name: string, units: number, revenue: number, profit: number) => {
    if (!map[key]) map[key] = { name, sales: 0, revenue: 0, profit: 0 };
    map[key].sales += units;
    map[key].revenue += revenue;
    map[key].profit += profit;
  };
  // Indexed once by invoice (a report can hold thousands of invoices and refunds).
  const refundsByInvoice = new Map<string, ProductRefundEvent[]>();
  for (const r of dated?.partialRefunds ?? []) {
    if (!r.invoiceNumber || !(num(r.amountUsd) > 0)) continue;
    const list = refundsByInvoice.get(r.invoiceNumber);
    if (list) list.push(r); else refundsByInvoice.set(r.invoiceNumber, [r]);
  }
  for (const list of refundsByInvoice.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const movesByInvoice = new Map<string, ProductRefundMovement[]>();
  for (const m of dated?.movements ?? []) {
    const list = movesByInvoice.get(m.invoiceNumber);
    if (list) list.push(m); else movesByInvoice.set(m.invoiceNumber, [m]);
  }
  const eventsOf = (id: string) => refundsByInvoice.get(id) ?? [];
  const unattributed = (e: ProductRefundEvent, taxShare: number, sign: 1 | -1) =>
    add('\u0000unattributed', dated?.unattributedLabel || '', 0, sign * num(e.amountUsd) * (1 - taxShare), sign * num(e.profitReduction));

  invoices.forEach(inv => {
    if (!Array.isArray(inv.items)) return;
    const id = (inv as { id?: string }).id;
    const events = dated && id ? eventsOf(id) : [];
    if (dated && id && events.length > 0) {
      const h = invoiceProductHistory({ ...inv, id }, events, movesByInvoice.get(id) ?? []);
      h.sold.forEach((item, i) => {
        const qty = item.quantity;
        if (qty <= 0) return;
        const current = h.items[i];
        const stored = current.profit;
        const v = lineValue(item, qty, h.soldInv, catalogCostOf?.(current));
        // The stored line profit is the server's for the quantity left; the returned part is added back with the same formula.
        const profit = lineQty(current) > 0 && stored !== undefined && stored !== null && Number(stored) !== 0
          ? Number(stored) + lineValue(item, qty - lineQty(current), h.soldInv, catalogCostOf?.(current)).profit
          : v.profit;
        add(item.id || item.name || '', item.name || '', qty, v.revenue, profit);
      });
      h.perEvent.forEach(p => { if (!p.lines) unattributed(p.event, h.taxShare, 1); });
      return;
    }
    const base = withLineSubtotal(inv);
    inv.items.forEach(item => {
      // A fully returned line sold nothing (audit 1.5.303 #6: `quantity || 1` turned its 0 into one unit); only a line with
      // no stored quantity counts as 1.
      const qty = lineQty(item);
      if (item.refunded || qty <= 0) return;
      // F-08: the line's revenue is net of its share of the invoice discount, so the lines add up to the invoice (audit #5)
      add(item.id || item.name || '', item.name || '', qty,
        itemNetRevenue(item, base) - itemDiscountShare(item, base), itemProfit(item, base, catalogCostOf?.(item)));
    });
  });

  // Returns made in the range, on their own day (the sale may be in an earlier period).
  if (dated) {
    const inRange = (d: string) => Boolean(d) && d >= dated.range.from && d <= dated.range.to;
    for (const inv of dated.refundInvoices) {
      const events = eventsOf(inv.id);
      if (events.length === 0 || !events.some(e => inRange(dated.dayOf(e.date)))) continue;
      const h = invoiceProductHistory(inv, events, movesByInvoice.get(inv.id) ?? []);
      for (const p of h.perEvent) {
        if (!inRange(dated.dayOf(p.event.date))) continue;
        if (!p.lines) { unattributed(p.event, h.taxShare, -1); continue; }
        for (const [idx, q] of p.lines) {
          const item = h.items[idx];
          const v = lineValue(item, q, h.soldInv, catalogCostOf?.(item));
          add(item.id || item.name || '', item.name || '', -q, -v.revenue, -v.profit);
        }
      }
    }
  }
  return Object.values(map)
    .filter(r => !(Math.abs(r.sales) < 1e-9 && Math.abs(r.revenue) < 1e-9 && Math.abs(r.profit) < 1e-9))
    .sort((a, b) => b.revenue - a.revenue);
}

/**
 * Customers list (D-47): each customer's sales in the range from the profit engine's per-invoice figures (a sale on its
 * sale day, a partial refund on its own day), so the list adds up to the sales card.
 */
export function customerSalesRows(
  invoiceSales: Array<{ id: string; salesWithTax: number; orders: number }>,
  invoices: Array<{ id: string; customerName?: string }>,
  cashLabel: string,
): Array<{ name: string; orders: number; total: number }> {
  const nameOf = new Map(invoices.map(inv => [inv.id, inv.customerName || cashLabel]));
  const map: Record<string, { name: string; orders: number; total: number }> = {};
  for (const r of invoiceSales) {
    const name = nameOf.get(r.id) || cashLabel;
    if (!map[name]) map[name] = { name, orders: 0, total: 0 };
    map[name].orders += r.orders;
    map[name].total = round8m(map[name].total + num(r.salesWithTax));
  }
  return Object.values(map).sort((a, b) => b.total - a.total);
}

/** Daily closing figures of one day (D-47): every bucket from the profit engine, so partial refunds land on their day. */
export interface DailyClosingFigures {
  sales: number; maintenance: number; cash: number; digital: number; debt: number;
  orders: number; realizedProfit: number; netProfit: number;
}

/**
 * The daily closing's revenue split (sales, maintenance, cash, digital, credit) with the tax, from the engine's
 * per-invoice figures of that day: a sale as sold on its sale day, a partial refund on its own day. Cash + digital + credit
 * = sales + maintenance always (one invoice is in exactly one of each pair).
 */
export function dailyClosingFigures(
  input: Omit<ProfitEngineInput, 'range' | 'invoices'> & {
    invoices: Array<ProfitEngineInput['invoices'][number] & { paymentMethod?: string }>;
    day: string;
  },
): DailyClosingFigures {
  const { day, ...rest } = input;
  const summary = computeProfitSummary({ ...rest, range: { from: day, to: day } });
  const byId = new Map(input.invoices.map(inv => [inv.id, inv]));
  const out: DailyClosingFigures = { sales: 0, maintenance: 0, cash: 0, digital: 0, debt: 0, orders: summary.orders, realizedProfit: summary.realizedProfit, netProfit: summary.netProfit };
  for (const r of summary.invoiceSales) {
    const inv = byId.get(r.id);
    if (!inv) continue;
    const v = num(r.salesWithTax);
    if (inv.type === 'maintenance') out.maintenance += v; else out.sales += v;
    if (inv.paymentType === 'debt') out.debt += v;
    else if (inv.paymentMethod === 'digital') out.digital += v;
    else out.cash += v;
  }
  out.sales = round8m(out.sales); out.maintenance = round8m(out.maintenance);
  out.cash = round8m(out.cash); out.digital = round8m(out.digital); out.debt = round8m(out.debt);
  return out;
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
