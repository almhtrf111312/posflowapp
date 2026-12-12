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

import { isCountedAsOf, computeProfitSummary, defaultDayOf, type ProfitEngineInput } from './profit-engine';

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
  /** Invoice line id (invoice_items.id): matches the server's returned_lines. */
  lineId?: string;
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
  /** The sale's profit snapshot (profit_records, withProfitSnapshots); null/undefined = none. */
  originalProfit?: number | null;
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
  // Review of 1.5.305: a stored 0 is the server's figure (a sale at cost) when the invoice has a profit snapshot
  // (profit_records), so it is trusted; only a 0 with no snapshot may be an old row with no stored profit.
  const hasSnapshot = inv.originalProfit !== undefined && inv.originalProfit !== null;
  if (inv.profit !== undefined && inv.profit !== null && Number.isFinite(Number(inv.profit)) && (Number(inv.profit) !== 0 || hasSnapshot)) {
    return Number(inv.profit);
  }
  if (!Array.isArray(inv.items) || inv.items.length === 0) return 0;
  const base = withLineSubtotal(inv);
  return round8m(inv.items.reduce((s, item) => s + itemProfit(item, base, catalogCostOf?.(item)), 0));
}

export type ProductSalesRow = { name: string; sales: number; revenue: number; profit: number };

/** A line a partial refund returned, as the server logs it since migration 20261207130000 (`returned_lines`). */
export interface ReturnedLine {
  lineId?: string | null; productId?: string | null; productName?: string | null;
  /** Units in invoice-line units. */
  quantity: number;
  /** Net of tax and of the line's discount share (server: take x price x (1 - discount ratio) x f). */
  netRevenue: number;
  /** Server: net revenue - take x cost. */
  profit: number;
}
/** A partial refund as the ledger reads it (activity log `partial_refund`). */
export interface ProductRefundEvent {
  invoiceNumber: string; date: string; amountUsd: number; profitReduction?: number | null; restoredUnits?: number | null;
  /** The lines it returned (server log); null/empty on logs written before 20261207130000. */
  returnedLines?: ReturnedLine[] | null;
}
/** A product returned by a partial refund (stock_movements, same timestamp as its log row). Quantity in base units. */
export interface ProductRefundMovement { invoiceNumber: string; productId: string; quantity: number; date: string }

/** What dates the products list (D-47): sales on the sale day as sold, returns on the refund day. */
export interface DatedProductInput {
  partialRefunds?: ProductRefundEvent[];
  movements?: ProductRefundMovement[];
  range: { from: string; to: string };
  dayOf: DayOf;
  /** Invoices whose returns in the range count: the profit engine's set (filters passed, a sale or a dated full refund). */
  refundInvoices: Array<ReportInvoice & { id: string; status?: string; refundedAt?: string | null; originalProfit?: number | null }>;
  /** Name of the row for a return whose products are unknown (an old log with no lines and no stock movement). */
  unattributedLabel: string;
}

const sameInstant = (a: string, b: string) => a === b || (Date.parse(a) === Date.parse(b) && !Number.isNaN(Date.parse(a)));
const lineGross = (it: MetricItem) => (it.total !== undefined && it.total !== null ? num(it.total) : num(it.price) * num(it.quantity ?? 1));
const lineQty = (it: MetricItem) => (it.quantity === undefined || it.quantity === null ? 1 : num(it.quantity));
const lineKey = (it: MetricItem) => it.id || it.name || '';

/** One refund's returned value per invoice line (index), or null when its lines are unknown. */
type EventLines = Map<number, { qty: number; revenue: number; profit: number }> | null;

/**
 * Lines of one invoice and what each partial refund returned from them (D-47):
 *  1. the server's `returned_lines` (exact: line id, units, net revenue, profit);
 *  2. else its stock movements (same timestamp), accepted only when every product is a line of the invoice, the units equal
 *     the log's restored_units and the value equals the refunded amount (amount = gross x total / subtotal); valued with
 *     the line formula on the invoice as sold;
 *  3. else unknown: the refund stays one unattributed amount.
 */
function invoiceProductHistory(
  inv: ReportInvoice & { id: string }, events: ProductRefundEvent[], movements: ProductRefundMovement[], catalogCostOf?: CatalogCostOf,
) {
  const items = Array.isArray(inv.items) ? inv.items : [];
  const total = num(inv.total);
  const sub = num(inv.subtotal) > 0 ? num(inv.subtotal) : items.reduce((s, it) => s + lineGross(it), 0);
  const factor = total > 0 && sub > 0 ? total / sub : null;
  const rate = num(inv.taxRate);
  const taxShare = total > 0 ? Math.min(1, Math.max(0, num(inv.taxAmount) / total)) : (rate > 0 ? rate / (100 + rate) : 0);
  const findLine = (r: ReturnedLine) => {
    let idx = r.lineId ? items.findIndex(it => it.lineId === r.lineId) : -1;
    if (idx < 0 && r.productId) idx = items.findIndex(it => it.id === r.productId);
    if (idx < 0 && r.productName) idx = items.findIndex(it => it.name === r.productName);
    return idx;
  };

  // Pass 1: units per line, from the server lines or the checked movements.
  const units: Array<Map<number, number> | null> = events.map(e => {
    if (Array.isArray(e.returnedLines) && e.returnedLines.length > 0) {
      const m = new Map<number, number>();
      for (const r of e.returnedLines) {
        const idx = findLine(r);
        if (idx < 0) return null;
        m.set(idx, (m.get(idx) || 0) + num(r.quantity));
      }
      return m;
    }
    const moves = movements.filter(m => m.invoiceNumber === inv.id && sameInstant(m.date, e.date));
    if (moves.length === 0) return null;
    const m = new Map<number, number>();
    let count = 0;
    let gross = 0;
    for (const mv of moves) {
      const idx = items.findIndex(it => it.id === mv.productId);
      if (idx < 0) return null;
      const it = items[idx];
      const f = it.unit === 'bulk' ? Math.max(1, num(it.conversionFactor) || 1) : 1;
      const q = num(mv.quantity) / f;
      m.set(idx, (m.get(idx) || 0) + q);
      count += q;
      gross += q * num(it.price);
    }
    if (e.restoredUnits !== null && e.restoredUnits !== undefined && Math.abs(count - num(e.restoredUnits)) > 0.0005) return null;
    if (factor !== null && Math.abs(gross * factor - num(e.amountUsd)) > 0.01) return null;
    return m;
  });
  const returnedUnits = items.map((_, i) => units.reduce((s, m) => s + (m?.get(i) || 0), 0));
  // The invoice as sold (the server scales subtotal and discount together, so their ratio is the sale's).
  const soldSub = sub + returnedUnits.reduce((s, q, i) => s + q * num(items[i].price), 0);
  const soldInv: ReportInvoice = { ...inv, subtotal: soldSub, discount: (sub > 0 ? num(inv.discount) / sub : 0) * soldSub };

  // Pass 2: value per event and line (server values when logged, else the line formula on the invoice as sold).
  const perEvent = events.map((e, k) => {
    const m = units[k];
    if (!m) return { event: e, lines: null as EventLines };
    const lines: NonNullable<EventLines> = new Map();
    if (Array.isArray(e.returnedLines) && e.returnedLines.length > 0) {
      for (const r of e.returnedLines) {
        const idx = findLine(r);
        const cur = lines.get(idx) || { qty: 0, revenue: 0, profit: 0 };
        lines.set(idx, { qty: cur.qty + num(r.quantity), revenue: cur.revenue + num(r.netRevenue), profit: cur.profit + num(r.profit) });
      }
    } else {
      for (const [idx, q] of m) {
        const v = lineValue(items[idx], q, soldInv, catalogCostOf?.(items[idx]));
        lines.set(idx, { qty: q, revenue: v.revenue, profit: v.profit });
      }
    }
    return { event: e, lines };
  });
  return { items, perEvent, taxShare, base: withLineSubtotal(inv) };
}

/** Net revenue (after its discount share) and profit of `qty` units of a line, the server's line formula. */
function lineValue(item: MetricItem, qty: number, base: ReportInvoice, catalogCost?: number | null) {
  const part = { ...item, quantity: qty, total: num(item.price) * qty, profit: null };
  const revenue = itemNetRevenue(part, base) - itemDiscountShare(part, base);
  return { revenue, profit: revenue - itemUnitCost(item, catalogCost) * qty };
}

/** A line as it stands now: units, net revenue after its discount share, profit (stored when there is one). */
function currentLine(item: MetricItem, base: ReportInvoice, catalogCost?: number | null) {
  const qty = lineQty(item);
  if (item.refunded || qty <= 0) return { qty: 0, revenue: 0, profit: 0 };
  return { qty, revenue: itemNetRevenue(item, base) - itemDiscountShare(item, base), profit: itemProfit(item, base, catalogCost) };
}

/**
 * تقرير المنتجات: الوحدات والإيراد بدون الضريبة والربح لكل منتج، مرتبة بالإيراد.
 * With `dated` (D-47): each invoice sold in the range counts as sold (lines now + what its partial refunds returned), and
 * each return made in the range (partial, or the full refund of what was left) is taken off its products on its own day,
 * so a past period keeps what it sold and the list adds up to the sales.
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
  const UNATTRIBUTED = '\u0000unattributed';
  const unattributed = (e: ProductRefundEvent, taxShare: number, sign: 1 | -1) =>
    add(UNATTRIBUTED, dated?.unattributedLabel || '', 0, sign * num(e.amountUsd) * (1 - taxShare), sign * num(e.profitReduction));

  invoices.forEach(inv => {
    if (!Array.isArray(inv.items)) return;
    const id = (inv as { id?: string }).id;
    const events = dated && id ? eventsOf(id) : [];
    const h = dated && id && events.length > 0 ? invoiceProductHistory({ ...inv, id }, events, movesByInvoice.get(id) ?? [], catalogCostOf) : null;
    // F-08: the line's revenue is net of its share of the invoice discount, so the lines add up to the invoice (audit #5).
    // A fully returned line sells 0 now (audit 1.5.303 #6); only a line with no stored quantity counts as 1.
    const base = withLineSubtotal(inv);
    inv.items.forEach((item, i) => {
      const now = currentLine(item, base, catalogCostOf?.(item));
      let qty = now.qty, revenue = now.revenue, profit = now.profit;
      for (const p of h?.perEvent ?? []) {
        const r = p.lines?.get(i);
        if (r) { qty += r.qty; revenue += r.revenue; profit += r.profit; }
      }
      if (qty <= 0 && Math.abs(revenue) < 1e-9) return;
      add(lineKey(item), item.name || '', qty, revenue, profit);
    });
    h?.perEvent.forEach(p => { if (!p.lines) unattributed(p.event, h.taxShare, 1); });
  });

  // Returns made in the range, on their own day (the sale may be in an earlier period).
  if (dated) {
    const inRange = (d: string) => Boolean(d) && d >= dated.range.from && d <= dated.range.to;
    for (const inv of dated.refundInvoices) {
      const events = eventsOf(inv.id);
      // The full refund (refund_invoice_atomic, or what the partials left) takes back the lines as they stand now.
      const fullDay = inv.status === 'refunded' && inv.refundedAt ? dated.dayOf(inv.refundedAt) : '';
      const fullInRange = inRange(fullDay);
      if (!fullInRange && !events.some(e => inRange(dated.dayOf(e.date)))) continue;
      const h = invoiceProductHistory(inv, events, movesByInvoice.get(inv.id) ?? [], catalogCostOf);
      for (const p of h.perEvent) {
        if (!inRange(dated.dayOf(p.event.date))) continue;
        if (!p.lines) { unattributed(p.event, h.taxShare, -1); continue; }
        for (const [idx, r] of p.lines) {
          const item = h.items[idx];
          add(lineKey(item), item.name || '', -r.qty, -r.revenue, -r.profit);
        }
      }
      if (fullInRange) {
        h.items.forEach(item => {
          const now = currentLine(item, h.base, catalogCostOf?.(item));
          if (now.qty <= 0 && Math.abs(now.revenue) < 1e-9) return;
          add(lineKey(item), item.name || '', -now.qty, -now.revenue, -now.profit);
        });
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
    if (r.orders === 0 && Math.abs(num(r.salesWithTax)) < 1e-9) continue; // a collection-only share is not a sale
    const name = nameOf.get(r.id) || cashLabel;
    if (!map[name]) map[name] = { name, orders: 0, total: 0 };
    map[name].orders += r.orders;
    map[name].total = round8m(map[name].total + num(r.salesWithTax));
  }
  return Object.values(map).sort((a, b) => b.total - a.total);
}

/** One cashier's row in the cashier performance report. */
export interface CashierPerformanceRow {
  name: string; invoiceCount: number; totalSales: number; totalProfit: number;
  /** Cash drawer sales only (review of 1.5.307: digital payments were counted here). */
  cashSales: number; digitalSales: number; debtSales: number;
}

/**
 * Cashier performance (review of 1.5.305): from the profit engine's per-invoice figures, so each cashier's invoices,
 * sales (a sale on its sale day, a refund on its own day) and realized profit add up to the report's cards (D-47).
 * Was: current totals of the invoices created in the range and their profit to date.
 */
export function cashierPerformanceRows(
  invoiceSales: Array<{ id: string; salesWithTax: number; orders: number; realizedProfit?: number }>,
  invoices: Array<{ id: string; cashierName?: string; paymentType?: string; paymentMethod?: string }>,
  unknownLabel: string,
): CashierPerformanceRow[] {
  const byId = new Map(invoices.map(inv => [inv.id, inv]));
  const map: Record<string, CashierPerformanceRow> = {};
  for (const r of invoiceSales) {
    const inv = byId.get(r.id);
    const name = inv?.cashierName || unknownLabel;
    if (!map[name]) map[name] = { name, invoiceCount: 0, totalSales: 0, totalProfit: 0, cashSales: 0, digitalSales: 0, debtSales: 0 };
    const row = map[name];
    row.invoiceCount += r.orders;
    row.totalSales = round8m(row.totalSales + num(r.salesWithTax));
    row.totalProfit = round8m(row.totalProfit + num(r.realizedProfit));
    // Same split as the daily closing: cash drawer / digital / credit (an invoice is in exactly one)
    const kind = inv ? invoicePaymentKind(inv) : 'debt';
    if (kind === 'cash') row.cashSales = round8m(row.cashSales + num(r.salesWithTax));
    else if (kind === 'digital') row.digitalSales = round8m(row.digitalSales + num(r.salesWithTax));
    else row.debtSales = round8m(row.debtSales + num(r.salesWithTax));
  }
  return Object.values(map).sort((a, b) => b.totalSales - a.totalSales);
}

/** Daily closing figures of one day (D-47): every bucket from the profit engine, so partial refunds land on their day. */
export interface DailyClosingFigures {
  sales: number; maintenance: number; cash: number; digital: number; debt: number;
  orders: number; realizedProfit: number; netProfit: number;
  /** Invoices sold that day per type, from the engine (a sale refunded later still counts on its sale day, D-47 (11)). */
  saleOrders: number; maintenanceOrders: number;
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
  const out: DailyClosingFigures = {
    sales: 0, maintenance: 0, cash: 0, digital: 0, debt: 0, orders: summary.orders, realizedProfit: summary.realizedProfit, netProfit: summary.netProfit,
    saleOrders: 0, maintenanceOrders: 0,
  };
  for (const r of summary.invoiceSales) {
    const inv = byId.get(r.id);
    if (!inv) continue;
    const v = num(r.salesWithTax);
    if (inv.type === 'maintenance') { out.maintenance += v; out.maintenanceOrders += r.orders; } else { out.sales += v; out.saleOrders += r.orders; }
    const kind = invoicePaymentKind(inv);
    if (kind === 'debt') out.debt += v;
    else if (kind === 'digital') out.digital += v;
    else out.cash += v;
  }
  out.sales = round8m(out.sales); out.maintenance = round8m(out.maintenance);
  out.cash = round8m(out.cash); out.digital = round8m(out.digital); out.debt = round8m(out.debt);
  return out;
}

/**
 * The day's final net result (review of 1.5.307): engine net (realized − counted expenses − bad-debt loss) + the FX difference
 * of the day's collections (D-06) + the inventory valuation adjustment (ACC-08), 8 decimals. ONE formula for the daily
 * closing card, the daily closing report and the dashboard (each had its own copy).
 */
export function netWithAdjustments(engineNetProfit: number, fxDifference: number, inventoryAdjustment: number): number {
  return round8m(num(engineNetProfit) + num(fxDifference) + num(inventoryAdjustment));
}

/** Daily closing figures of one day plus its FX difference, inventory adjustment and final net (one source for card + report). */
export function dailyClosingResult(
  input: Parameters<typeof dailyClosingFigures>[0] & {
    fxDifferences?: Array<{ date: string; amountUsd: number }>;
    inventoryAdjustments?: Array<{ date: string; amountUsd: number }>;
  },
): DailyClosingFigures & { fxDifference: number; inventoryAdjustment: number; finalNetProfit: number } {
  const { fxDifferences, inventoryAdjustments, ...rest } = input;
  const figures = dailyClosingFigures(rest);
  const dayOf = input.dayOf ?? defaultDayOf;
  const fxDifference = ledgerTotal(fxDifferences, input.day, input.day, dayOf);
  const inventoryAdjustment = ledgerTotal(inventoryAdjustments, input.day, input.day, dayOf);
  return { ...figures, fxDifference, inventoryAdjustment, finalNetProfit: netWithAdjustments(figures.netProfit, fxDifference, inventoryAdjustment) };
}

/** The period right before `from..to`, with the same number of days (sales growth comparison). Dates are local YYYY-MM-DD. */
export function previousPeriodRange(from: string, to: string): { from: string; to: string } {
  const parse = (v: string) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); };
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromDate = parse(from);
  const durationDays = Math.max(1, Math.round((parse(to).getTime() - fromDate.getTime()) / 86400000) + 1);
  const prevTo = new Date(fromDate); prevTo.setDate(prevTo.getDate() - 1);
  const prevFrom = new Date(prevTo); prevFrom.setDate(prevFrom.getDate() - durationDays + 1);
  return { from: ymd(prevFrom), to: ymd(prevTo) };
}

/** Sales growth in percent vs the previous period; null when the previous period had no positive sales (no base). */
export function salesGrowthPercent(current: number, previous: number): number | null {
  if (!(num(previous) > 0)) return null;
  return ((num(current) - num(previous)) / num(previous)) * 100;
}

/** How an invoice was paid: cash drawer, digital (paymentType cash + paymentMethod digital) or credit. */
export type PaymentKind = 'cash' | 'digital' | 'debt';
const isDigitalMethod = (method?: string) => ['digital', 'card', 'network'].includes(method || '');
export function invoicePaymentKind(inv: { paymentType?: string; paymentMethod?: string }): PaymentKind {
  if (inv.paymentType === 'debt') return 'debt';
  if (isDigitalMethod(inv.paymentMethod) || isDigitalMethod(inv.paymentType)) return 'digital';
  return 'cash';
}

/**
 * Report payment filter (review of 1.5.307): 'cash' = cash drawer only, 'digital' = digital payments, 'debt' = credit — the
 * daily closing's split. Was a literal paymentType compare: a digital sale passed 'cash' and 'digital' did not exist.
 */
export function matchesPaymentFilter(inv: { paymentType?: string; paymentMethod?: string }, filter: string): boolean {
  if (!filter || filter === 'all') return true;
  if (filter === 'cash' || filter === 'digital' || filter === 'debt') return invoicePaymentKind(inv) === filter;
  return inv.paymentType === filter || inv.paymentMethod === filter;
}

/**
 * Report status filter (review of 1.5.307): the UI option 'completed' means a settled sale, stored as 'paid' (the data has
 * no 'completed', so the filter emptied the report); 'pending' also matches 'partially_paid'. Other values compare literally.
 */
export function matchesStatusFilter(status: string | undefined, filter: string): boolean {
  if (!filter || filter === 'all') return true;
  if (filter === 'completed') return status === 'paid' || status === 'completed';
  if (filter === 'pending') return status === 'pending' || status === 'partially_paid';
  return status === filter;
}

/**
 * The same status filter on debts (debts export): 'completed' = fully paid, 'pending' = still open (due, partially paid or
 * overdue). Was a literal compare: debts are never 'completed'/'pending', so either option exported nothing.
 */
export function matchesDebtStatusFilter(status: string | undefined, filter: string): boolean {
  if (!filter || filter === 'all') return true;
  if (filter === 'completed') return status === 'fully_paid';
  if (filter === 'pending') return status === 'due' || status === 'partially_paid' || status === 'overdue';
  return status === filter;
}

/** What a row of the sales export / detailed sales list is in the range. */
export type MovementKind = 'sale' | 'maintenance' | 'refund' | 'collection';
export interface PeriodInvoiceRow {
  /** Unique per row (an invoice can have a sale, refunds and collections in one range). */
  key: string;
  id: string;
  /** The MOVEMENT's date: the sale's own time; a refund or a collection = its day (local noon, same day in any zone). */
  createdAt: string;
  /** The invoice's own creation time (the sale). */
  invoiceDate: string;
  customerName?: string; cashierName?: string; paymentType?: string; paymentKind: PaymentKind;
  type?: string; movement: MovementKind;
  /** 1 for the sale, 0 for a refund or a collection. */
  orders: number;
  itemsCount: number;
  /** Sales with tax of the movement (negative for a refund), its realized profit, discount (sale row only). */
  total: number; profit: number; discount: number;
  /** Collection row: the amount collected; 0 otherwise. */
  collected: number;
}

/**
 * Rows of the sales/profit export and the detailed sales list: ONE ROW PER MOVEMENT from the engine
 * (`ProfitSummary.invoiceMovements`), each on its own day — the sale on its sale day, every refund (partial or full) and
 * every dated collection on its day. The rows add up to the cards (sales, realized profit, invoices) and a refund or a
 * collection of an earlier sale keeps its own date. Was (review of 1.5.307, audit 2026-12-08): one row per invoice with the
 * period's net and the invoice's creation date (a sale + refund in the range = one «sale» row of the net; a refund-only
 * range = a refund row dated on the sale day; two collections = one row).
 */
export function periodInvoiceRows(
  movements: Array<{ id: string; kind: 'sale' | 'refund' | 'collection'; day: string; salesWithTax: number; orders: number; realizedProfit: number; collected?: number }>,
  invoices: Array<{
    id: string; createdAt: string; type?: string; paymentType?: string; paymentMethod?: string; customerName?: string;
    cashierName?: string; discount?: number; items?: unknown[];
  }>,
): PeriodInvoiceRow[] {
  const byId = new Map(invoices.map(inv => [inv.id, inv]));
  const rows: PeriodInvoiceRow[] = [];
  movements.forEach((m, i) => {
    const inv = byId.get(m.id);
    if (!inv) return;
    const isSale = m.kind === 'sale';
    const movement: MovementKind = isSale ? (inv.type === 'maintenance' ? 'maintenance' : 'sale') : m.kind;
    rows.push({
      key: `${m.id}:${m.kind}:${m.day}:${i}`,
      id: inv.id,
      createdAt: isSale ? inv.createdAt : `${m.day}T12:00:00`,
      invoiceDate: inv.createdAt,
      customerName: inv.customerName, cashierName: inv.cashierName,
      paymentType: inv.paymentType, paymentKind: invoicePaymentKind(inv), type: inv.type, movement,
      orders: m.orders, itemsCount: isSale && Array.isArray(inv.items) ? inv.items.length : 0,
      total: round8m(num(m.salesWithTax)), profit: round8m(num(m.realizedProfit)), discount: isSale ? num(inv.discount) : 0,
      collected: round8m(num(m.collected)),
    });
  });
  return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/** Labels of the sales/profit export (PDF and Excel): payment kind and movement, as shown in the detailed list. */
export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = { cash: 'نقدي', digital: 'رقمي', debt: 'آجل' };
export const MOVEMENT_LABEL: Record<MovementKind, string> = { sale: 'بيع', maintenance: 'صيانة', refund: 'مرتجع', collection: 'تحصيل دين' };

/** The rows handed to exportInvoicesToPDF / exportInvoicesToExcel: one per movement, dated on the movement (periodInvoiceRows). */
export function salesExportRows(
  movements: Parameters<typeof periodInvoiceRows>[0], invoices: Parameters<typeof periodInvoiceRows>[1],
): Array<{ id: string; customerName: string; total: number; discount: number; profit: number; paymentType: string; paymentLabel: string;
  collected?: number; movement: string; type: string; createdAt: string; cashierName: string }> {
  return periodInvoiceRows(movements, invoices).map(r => ({
    id: r.id, customerName: r.customerName || 'عميل نقدي', total: r.total, discount: r.discount, profit: r.profit,
    collected: r.movement === 'collection' ? r.collected : undefined,
    paymentType: r.paymentType || '', paymentLabel: PAYMENT_KIND_LABEL[r.paymentKind], movement: MOVEMENT_LABEL[r.movement],
    type: r.type || 'sale', createdAt: r.createdAt, cashierName: r.cashierName || '-',
  }));
}

/**
 * Does the sales/profit report of a period have anything to export (audit 2026-12-08)? Any money movement counts, not only
 * invoice rows: a day with only an expense, only a bad-debt write-off, an FX difference or an inventory adjustment has a
 * net result (e.g. −15) and is exported with 0 invoices. Only a period where every figure is 0 has nothing to export.
 * Was: no invoice row → «no data to export», even with a non-zero net.
 */
export function periodHasMoney(p: {
  rows: number; sales?: number; realizedProfit?: number; orders?: number; expenses?: number; badDebtLoss?: number;
  fxDifference?: number; inventoryAdjustment?: number;
}): boolean {
  if (p.rows > 0) return true;
  return [p.sales, p.realizedProfit, p.orders, p.expenses, p.badDebtLoss, p.fxDifference, p.inventoryAdjustment]
    .some(v => Math.abs(num(v)) > 1e-9);
}

export interface ReportFilters { status: string; cashierId: string; paymentType: string; search?: string }

type FilterableInvoice = ReportInvoice & {
  id: string; createdAt: string; paymentType?: string; paymentMethod?: string; cashierName?: string; customerName?: string;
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
    if (!matchesStatusFilter(inv.status, filters.status)) return false;
    if (filters.cashierId !== 'all' && (inv.cashierName || unspecifiedLabel) !== filters.cashierId) return false;
    if (!matchesPaymentFilter(inv, filters.paymentType)) return false;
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

/** One tax-summary row (per rate or per day): orders, sales net of tax, tax. */
export interface TaxSummaryRow { invoices: number; netSales: number; tax: number }

/**
 * Tax summary from the profit engine (review of 1.5.305): a sale's tax on its sale day as sold, a refund's tax taken off on
 * the refund day (partial or full, D-47), so a past period keeps the tax it reported and the days add up to the period.
 * Tax = sales with tax - sales. One engine run per rate (the invoice's stored tax rate).
 */
export function taxSummaryRows(input: ProfitEngineInput, range: { from: string; to: string }) {
  const s = computeProfitSummary({ ...input, range });
  const row = (x: { orders: number; sales: number; salesWithTax: number }): TaxSummaryRow =>
    ({ invoices: x.orders, netSales: round8m(x.sales), tax: round8m(x.salesWithTax - x.sales) });
  const byDay = s.days
    .filter(d => d.orders !== 0 || Math.abs(d.sales) > 1e-9 || Math.abs(d.salesWithTax) > 1e-9)
    .map(d => ({ day: d.date, ...row(d) }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const base = input.invoiceFilter;
  const rates = Array.from(new Set(input.invoices.filter(inv => !base || base(inv)).map(inv => num(inv.taxRate))));
  const byRate = rates
    .map(rate => ({ rate: `${rate}%`, ...row(computeProfitSummary({ ...input, range, invoiceFilter: inv => (!base || base(inv)) && num(inv.taxRate) === rate })) }))
    .filter(r => r.invoices !== 0 || Math.abs(r.netSales) > 1e-9 || Math.abs(r.tax) > 1e-9)
    .sort((a, b) => b.tax - a.tax);
  return { byRate, byDay, totals: row(s) };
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

/** Estimated liquid capital inputs. Cash received can differ from credit applied (FX and transfers). */
export function cashCollections(
  debts: Array<{id: string; invoiceId: string; totalPaid: number; isCashDebt?: boolean; isCancelled?: boolean}>,
  invoices: Array<{id: string; paymentMethod?: string; paymentType?: string; status?: string; paidAtSale?: number; debtPaid?: number}>,
  details: Array<{debtId: string; cash: number; settled: number; down: boolean}> = [],
) {
  const sales = new Map(invoices.map(i => [i.id, i]));
  const seen = new Set<string>();
  const receipts = new Map<string, typeof details>();
  for (const p of details) {
    const rows = receipts.get(p.debtId) || [];
    rows.push(p);
    receipts.set(p.debtId, rows);
  }
  let total = 0;
  for (const d of debts) {
    const inv = d.isCashDebt ? undefined : sales.get(d.invoiceId);
    if (inv) seen.add(inv.id);
    if (d.isCancelled || inv?.status === 'cancelled' || inv?.status === 'refunded' || !d.totalPaid) continue;
    const rows = receipts.get(d.id) || [];
    const digital = isDigitalMethod(inv?.paymentMethod);
    const settled = rows.reduce((s,p) => s + p.settled, 0);
    const cash = rows.reduce((s,p) => s + (digital && p.down ? 0 : p.cash), 0);
    // Older debts can have an opening payment without a ledger row.
    const opening = digital && !rows.some(p => p.down) ? inv?.paidAtSale || 0 : 0;
    total += settled > d.totalPaid + 1e-8 ? 0 : cash + Math.max(0, d.totalPaid - settled - opening);
  }
  for (const i of invoices) {
    if (i.paymentType !== 'debt' || seen.has(i.id) || i.status === 'cancelled' || i.status === 'refunded') continue;
    total += Math.max(0, (i.debtPaid || 0) - (isDigitalMethod(i.paymentMethod) ? i.paidAtSale || 0 : 0));
  }
  return round8m(total);
}

export function cashPurchasePaid(pi: {status: string; payment_method?: string; amount_paid?: number; actual_grand_total?: number | null; expected_grand_total?: number; notes?: string | null}) {
  if (pi.status !== 'finalized' || isDigitalMethod(pi.payment_method) || ['transfer','bank'].includes(pi.payment_method || '')) return 0;
  if (pi.amount_paid != null) return Math.max(0, Number(pi.amount_paid) || 0);
  if (['credit','debt'].includes(pi.payment_method || '') || (!pi.payment_method && /آجل|دين/.test(pi.notes || ''))) return 0;
  return Number(pi.actual_grand_total ?? pi.expected_grand_total) || 0;
}
