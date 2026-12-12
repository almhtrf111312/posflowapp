// Restaurant tables and orders (owner 2026-12-10, docs/HANDOFF.md R-4..R-9; server tables: migration 20261210110000).
// Pure: no network, no storage. One user action = one RestaurantOp with its own op id. The same op is
//   1) applied to the screen at once (applyRestaurantOp, optimistic and offline),
//   2) sent to the server (restaurantOpRequest = the single mapping, used online AND by the queue replay).
// An order is NOT an invoice: it moves no money and no stock. Paying it is the normal POS checkout (phase 1.4).
// Every write is idempotent: inserts use the device-made id (a repeat is ignored), updates match the row's current
// state (a repeat matches nothing), so a retry after a lost reply never doubles anything.
import { round8 } from './money-engine';

export type OrderType = 'table' | 'takeaway' | 'delivery';
export type OrderStatus = 'open' | 'sent' | 'paid' | 'cancelled';
export type ItemStatus = 'active' | 'cancelled';

export interface RestaurantTable { id: string; name: string; sortOrder: number; archived: boolean; seats?: number }
export interface RestaurantOrder {
  id: string; orderType: OrderType; tableId: string | null; status: OrderStatus;
  customerName?: string | null; customerPhone?: string | null; deliveryAddress?: string | null; driverName?: string | null;
  notes?: string | null; openedByName?: string | null; invoiceNumber?: string | null; saleOperationId?: string | null;
  createdAt: string;
}
export interface RestaurantOrderItem {
  id: string; orderId: string; productId: string | null; productName: string; unitPrice: number; quantity: number;
  notes?: string | null; status: ItemStatus; addedByName?: string | null; createdAt: string;
}
export interface RestaurantState { tables: RestaurantTable[]; orders: RestaurantOrder[]; items: RestaurantOrderItem[] }

/** One user action. `opId` is made once per action and is the queue key; `at` = device time (screen order only). */
export type RestaurantOp = { opId: string; at: string; ownerId?: string } & (
  | { kind: 'table_add'; id: string; name: string; sortOrder: number }
  | { kind: 'table_rename'; id: string; name: string }
  | { kind: 'table_archive'; id: string }
  | { kind: 'order_open'; id: string; orderType: OrderType; tableId: string | null; customerName?: string | null;
      customerPhone?: string | null; deliveryAddress?: string | null; notes?: string | null; openedByName?: string | null }
  | { kind: 'order_move'; id: string; tableId: string }
  | { kind: 'order_cancel'; id: string; reason?: string | null }
  /** Phase 1.5 (R-9): a delivery order leaves with the driver; nothing is added after; paid when the driver returns. */
  | { kind: 'order_send'; id: string; driverName?: string | null }
  /** Phase 1.4: paid by the POS sale with this operation id (= invoices.operation_id). Queued AFTER that sale. */
  | { kind: 'order_pay'; id: string; saleOperationId: string }
  | { kind: 'item_add'; id: string; orderId: string; productId: string | null; productName: string; unitPrice: number;
      quantity: number; notes?: string | null; addedByName?: string | null }
  | { kind: 'item_cancel'; id: string; orderId: string; reason?: string | null }
);

export const RESTAURANT_QUEUE_TYPE = 'restaurant_op' as const;
export const RESTAURANT_TABLES = ['restaurant_tables', 'restaurant_orders', 'restaurant_order_items'] as const;
export type RestaurantTableName = typeof RESTAURANT_TABLES[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const clean = (v: unknown): string | null => { const s = typeof v === 'string' ? v.trim() : ''; return s ? s : null; };
const LIVE: OrderStatus[] = ['open', 'sent'];

/** A table name as the server keeps it (trimmed, 1..60 characters), or an error. */
export function validTableName(name: unknown): string {
  const n = typeof name === 'string' ? name.trim() : '';
  if (n.length < 1 || n.length > 60) throw new Error('اسم الطاولة يجب أن يكون بين 1 و60 حرفاً');
  return n;
}

export type RestaurantRequest =
  | { table: RestaurantTableName; mode: 'insert'; row: Record<string, unknown> }
  | { table: RestaurantTableName; mode: 'update'; patch: Record<string, unknown>; match: Record<string, unknown>; statusIn?: string[] };

/** The single mapping from an op to its server write (online call and queue replay). Throws on an invalid op. */
export function restaurantOpRequest(op: RestaurantOp, ownerId: string): RestaurantRequest {
  if (!isUuid(op.id)) throw new Error('معرّف غير صالح');
  if (!isUuid(ownerId)) throw new Error('لا يوجد مالك للمتجر');
  switch (op.kind) {
    case 'table_add':
      return { table: 'restaurant_tables', mode: 'insert', row: {
        id: op.id, user_id: ownerId, name: validTableName(op.name), sort_order: Math.trunc(Number(op.sortOrder) || 0) } };
    case 'table_rename':
      return { table: 'restaurant_tables', mode: 'update', patch: { name: validTableName(op.name) }, match: { id: op.id, archived: false } };
    case 'table_archive':
      return { table: 'restaurant_tables', mode: 'update', patch: { archived: true }, match: { id: op.id, archived: false } };
    case 'order_open': {
      if (!['table', 'takeaway', 'delivery'].includes(op.orderType)) throw new Error('نوع الطلب غير صالح');
      if ((op.orderType === 'table') !== isUuid(op.tableId)) throw new Error('طلب الطاولة يحتاج طاولة، والطلب الخارجي بلا طاولة');
      return { table: 'restaurant_orders', mode: 'insert', row: {
        id: op.id, user_id: ownerId, order_type: op.orderType, table_id: op.orderType === 'table' ? op.tableId : null, status: 'open',
        customer_name: clean(op.customerName), customer_phone: clean(op.customerPhone), delivery_address: clean(op.deliveryAddress),
        notes: clean(op.notes), opened_by_name: clean(op.openedByName) } };
    }
    case 'order_move':
      if (!isUuid(op.tableId)) throw new Error('الطاولة غير صالحة');
      return { table: 'restaurant_orders', mode: 'update', patch: { table_id: op.tableId }, match: { id: op.id, status: 'open' } };
    case 'order_cancel':
      return { table: 'restaurant_orders', mode: 'update', patch: { status: 'cancelled', cancel_reason: clean(op.reason) },
        match: { id: op.id }, statusIn: LIVE };
    case 'order_send':
      return { table: 'restaurant_orders', mode: 'update', patch: { status: 'sent', driver_name: clean(op.driverName) },
        match: { id: op.id, status: 'open', order_type: 'delivery' } };
    case 'order_pay': {
      const sale = typeof op.saleOperationId === 'string' ? op.saleOperationId.trim() : '';
      if (sale.length < 8) throw new Error('معرّف عملية البيع غير صالح');
      // The server guard accepts 'paid' only when the store has an invoice with this operation id (the sale reached it first).
      return { table: 'restaurant_orders', mode: 'update', patch: { status: 'paid', sale_operation_id: sale }, match: { id: op.id, user_id: ownerId }, statusIn: LIVE };
    }
    case 'item_add': {
      if (!isUuid(op.orderId)) throw new Error('الطلب غير صالح');
      const name = clean(op.productName);
      if (!name) throw new Error('اسم الصنف مطلوب');
      const price = Number(op.unitPrice), qty = Number(op.quantity);
      if (!Number.isFinite(price) || price < 0) throw new Error('سعر الصنف غير صالح');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من الصفر');
      return { table: 'restaurant_order_items', mode: 'insert', row: {
        id: op.id, order_id: op.orderId, user_id: ownerId, product_id: isUuid(op.productId) ? op.productId : null, product_name: name,
        unit_price: round8(price), quantity: round8(qty), notes: clean(op.notes), status: 'active', added_by_name: clean(op.addedByName) } };
    }
    case 'item_cancel':
      return { table: 'restaurant_order_items', mode: 'update', patch: { status: 'cancelled', cancel_reason: clean(op.reason) },
        match: { id: op.id, status: 'active' } };
  }
}

const hasOpenOrder = (s: RestaurantState, tableId: string) => s.orders.some(o => o.tableId === tableId && o.status === 'open');

/**
 * The op's effect on the screen, the same rules as the server guards (migration 20261210110000): an op the server would
 * refuse changes nothing here either. Returns a new state; never mutates the input.
 */
export function applyRestaurantOp(s: RestaurantState, op: RestaurantOp): RestaurantState {
  const at = op.at || new Date(0).toISOString();
  switch (op.kind) {
    case 'table_add': {
      let name: string; try { name = validTableName(op.name); } catch { return s; }
      const taken = s.tables.some(t => t.id === op.id || (!t.archived && t.name.toLowerCase() === name.toLowerCase()));
      return taken ? s : { ...s, tables: [...s.tables, { id: op.id, name, sortOrder: Math.trunc(Number(op.sortOrder) || 0), archived: false }] };
    }
    case 'table_rename': {
      let name: string; try { name = validTableName(op.name); } catch { return s; }
      if (s.tables.some(t => t.id !== op.id && !t.archived && t.name.toLowerCase() === name.toLowerCase())) return s;
      return { ...s, tables: s.tables.map(t => t.id === op.id && !t.archived ? { ...t, name } : t) };
    }
    case 'table_archive':
      if (hasOpenOrder(s, op.id)) return s;
      return { ...s, tables: s.tables.map(t => t.id === op.id ? { ...t, archived: true } : t) };
    case 'order_open': {
      if (s.orders.some(o => o.id === op.id)) return s;
      if (op.orderType === 'table' && !s.tables.some(t => t.id === op.tableId && !t.archived)) return s;
      if (op.orderType !== 'table' && op.tableId) return s;
      return { ...s, orders: [...s.orders, {
        id: op.id, orderType: op.orderType, tableId: op.orderType === 'table' ? op.tableId : null, status: 'open',
        customerName: clean(op.customerName), customerPhone: clean(op.customerPhone), deliveryAddress: clean(op.deliveryAddress),
        notes: clean(op.notes), openedByName: clean(op.openedByName), createdAt: at }] };
    }
    case 'order_move':
      if (!s.tables.some(t => t.id === op.tableId && !t.archived)) return s;
      return { ...s, orders: s.orders.map(o => o.id === op.id && o.status === 'open' && o.orderType === 'table' ? { ...o, tableId: op.tableId } : o) };
    case 'order_cancel':
      return { ...s, orders: s.orders.map(o => o.id === op.id && LIVE.includes(o.status) ? { ...o, status: 'cancelled' } : o) };
    case 'order_send':
      return { ...s, orders: s.orders.map(o => o.id === op.id && o.status === 'open' && o.orderType === 'delivery'
        ? { ...o, status: 'sent', driverName: clean(op.driverName) } : o) };
    case 'order_pay':
      return { ...s, orders: s.orders.map(o => o.id === op.id && LIVE.includes(o.status) ? { ...o, status: 'paid', saleOperationId: op.saleOperationId } : o) };
    case 'item_add': {
      if (s.items.some(i => i.id === op.id)) return s;
      const order = s.orders.find(o => o.id === op.orderId);
      const price = Number(op.unitPrice), qty = Number(op.quantity);
      if (!order || order.status !== 'open' || !clean(op.productName) || !(price >= 0) || !(qty > 0)) return s;
      return { ...s, items: [...s.items, {
        id: op.id, orderId: op.orderId, productId: op.productId ?? null, productName: clean(op.productName) as string,
        unitPrice: round8(price), quantity: round8(qty), notes: clean(op.notes), status: 'active', addedByName: clean(op.addedByName), createdAt: at }] };
    }
    case 'item_cancel': {
      const order = s.orders.find(o => o.id === op.orderId);
      if (!order || !LIVE.includes(order.status)) return s;
      return { ...s, items: s.items.map(i => i.id === op.id && i.status === 'active' ? { ...i, status: 'cancelled' } : i) };
    }
  }
}

/** Server rows + the ops still waiting to upload (oldest first) = what the screen shows. */
export function withPendingOps(s: RestaurantState, ops: RestaurantOp[]): RestaurantState {
  return [...ops].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0)).reduce(applyRestaurantOp, s);
}

/** Sum of the order's active items in USD (cancelled items count nothing). */
export function orderTotal(s: RestaurantState, orderId: string): number {
  return round8(s.items.filter(i => i.orderId === orderId && i.status === 'active')
    .reduce((sum, i) => sum + round8(i.unitPrice * i.quantity), 0));
}

export interface TableCard { table: RestaurantTable; busy: boolean; openOrders: RestaurantOrder[]; total: number; since: string | null }

/** The tables screen: active tables in the owner's order; busy = at least one open order (R-8). */
export function tableBoard(s: RestaurantState): TableCard[] {
  return s.tables.filter(t => !t.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map(table => {
      const openOrders = s.orders.filter(o => o.tableId === table.id && o.status === 'open')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { table, busy: openOrders.length > 0, openOrders, total: round8(openOrders.reduce((sum, o) => sum + orderTotal(s, o.id), 0)),
        since: openOrders[0]?.createdAt ?? null };
    });
}

/** Open takeaway/delivery orders and delivery orders out with the driver (the side panel). */
export function externalOrders(s: RestaurantState): RestaurantOrder[] {
  return s.orders.filter(o => o.orderType !== 'table' && LIVE.includes(o.status)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * A refusal by the server's rules or permissions (the request arrived and was answered "no"). Never retried: the replay
 * drops the op and tells the user. Anything else (network, server down) is retried.
 */
export function isRestaurantRefusal(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && ['23514', '23503', '23505', '42501', '22001', '22P02'].includes(code);
}

/** Server row → screen row. */
export function fromServerRows(rows: { tables?: unknown[]; orders?: unknown[]; items?: unknown[] }): RestaurantState {
  const r = (x: unknown) => x as Record<string, unknown>;
  return {
    tables: (rows.tables || []).map(r).map(t => ({ id: String(t.id), name: String(t.name ?? ''), sortOrder: Number(t.sort_order) || 0, archived: !!t.archived })),
    orders: (rows.orders || []).map(r).map(o => ({
      id: String(o.id), orderType: o.order_type as OrderType, tableId: (o.table_id as string) ?? null, status: o.status as OrderStatus,
      customerName: (o.customer_name as string) ?? null, customerPhone: (o.customer_phone as string) ?? null,
      deliveryAddress: (o.delivery_address as string) ?? null, driverName: (o.driver_name as string) ?? null, notes: (o.notes as string) ?? null,
      openedByName: (o.opened_by_name as string) ?? null, invoiceNumber: (o.invoice_number as string) ?? null,
      saleOperationId: (o.sale_operation_id as string) ?? null, createdAt: String(o.created_at ?? '') })),
    items: (rows.items || []).map(r).map(i => ({
      id: String(i.id), orderId: String(i.order_id), productId: (i.product_id as string) ?? null, productName: String(i.product_name ?? ''),
      unitPrice: Number(i.unit_price) || 0, quantity: Number(i.quantity) || 0, notes: (i.notes as string) ?? null,
      status: i.status as ItemStatus, addedByName: (i.added_by_name as string) ?? null, createdAt: String(i.created_at ?? '') })),
  };
}

/** A POS cart line as far as paying an order is concerned (src/pages/POS.tsx CartItem). */
export interface PayCartLine { id: string; quantity?: number; restaurantOrderId?: string | null }

/** The restaurant orders a checkout pays: every order that has at least one line in the cart (phase 1.4). */
export function ordersPaidByCart(cart: PayCartLine[]): string[] {
  return [...new Set(cart.map(l => l.restaurantOrderId).filter((v): v is string => isUuid(v)))];
}

/**
 * Items of the order that the cart does not cover (added after the order was sent to the POS, or a quantity lowered in the
 * cart): product name + quantity not charged. The checkout warns with this list; it never charges by itself.
 */
export function uncoveredOrderItems(s: RestaurantState, orderId: string, cart: PayCartLine[]): { productName: string; quantity: number }[] {
  const inCart = new Map<string, number>();
  for (const l of cart) if (l.restaurantOrderId === orderId) inCart.set(l.id, round8((inCart.get(l.id) || 0) + (Number(l.quantity) || 0)));
  const ordered = new Map<string, { qty: number; name: string }>();
  for (const i of s.items) {
    if (i.orderId !== orderId || i.status !== 'active') continue;
    const key = i.productId || `name:${i.productName}`;
    const g = ordered.get(key) || { qty: 0, name: i.productName };
    g.qty = round8(g.qty + i.quantity);
    ordered.set(key, g);
  }
  const out: { productName: string; quantity: number }[] = [];
  for (const [key, g] of ordered) {
    const short = round8(g.qty - (inCart.get(key) || 0));
    if (short > 0) out.push({ productName: g.name, quantity: short });
  }
  return out;
}

export interface OrderCartLine { productId: string; quantity: number; unitPrice: number; productName: string }

/**
 * The order's active items as POS cart lines: one line per product (the POS cart keeps one line per product), quantity summed,
 * price = what the order showed (total of the product's lines / quantity, 8 decimals). Items without a product, or whose product
 * the POS does not know any more, are returned in `missing` and are NOT charged silently: the caller tells the cashier.
 */
export function orderCartLines(s: RestaurantState, orderId: string, knownProductIds: Set<string>): { lines: OrderCartLine[]; missing: string[] } {
  const groups = new Map<string, { qty: number; amount: number; name: string }>();
  const missing: string[] = [];
  for (const i of s.items) {
    if (i.orderId !== orderId || i.status !== 'active') continue;
    if (!i.productId || !knownProductIds.has(i.productId)) { missing.push(i.productName); continue; }
    const g = groups.get(i.productId) || { qty: 0, amount: 0, name: i.productName };
    g.qty = round8(g.qty + i.quantity);
    g.amount = round8(g.amount + round8(i.unitPrice * i.quantity));
    groups.set(i.productId, g);
  }
  const lines = [...groups.entries()].map(([productId, g]) => ({ productId, quantity: g.qty, productName: g.name, unitPrice: g.qty > 0 ? round8(g.amount / g.qty) : 0 }));
  return { lines, missing };
}

export interface RestaurantSubmitDeps {
  /** Offline, or older operations still wait in the queue: this op takes its turn behind them. */
  offline: () => boolean;
  send: (req: RestaurantRequest) => Promise<{ error: unknown; rows?: number }>;
  enqueue: (op: RestaurantOp) => void;
  isNetworkFailure: (error: unknown) => boolean;
}
export type RestaurantSubmitResult = 'done' | 'queued' | 'unchanged';

/**
 * Sends one op: offline (or behind a backlog) it is queued; a network failure queues it with the same op id; a refusal is
 * thrown to the caller. 'unchanged' = an update that matched nothing (another device changed the row first).
 */
export async function submitRestaurantOp(op: RestaurantOp, ownerId: string, deps: RestaurantSubmitDeps): Promise<RestaurantSubmitResult> {
  const req = restaurantOpRequest(op, ownerId); // validates before anything is queued
  if (deps.offline()) { deps.enqueue({ ...op, ownerId }); return 'queued'; }
  let res: { error: unknown; rows?: number };
  try { res = await deps.send(req); } catch (e) { res = { error: e }; }
  if (res.error) {
    if (deps.isNetworkFailure(res.error)) { deps.enqueue({ ...op, ownerId }); return 'queued'; }
    throw res.error;
  }
  return req.mode === 'update' && res.rows === 0 ? 'unchanged' : 'done';
}

// ---- Phase 2 (owner answers 2026-12-10, docs/HANDOFF.md §3a): tip, service charge, delivery fee ----
// They are extra lines of the SAME atomic POS sale, on three system items of kind 'dish' (not counted, cost 0): the sale's
// existing rules then post them as revenue and profit, cash into the drawer, partner shares, and reverse them on a refund.
export type PayExtraKind = 'service' | 'delivery' | 'tip';
/** Fixed barcodes that identify the store's system items (one each, created once by the owner). */
export const RESTAURANT_SYSTEM_BARCODES: Record<PayExtraKind, string> = {
  service: 'POSFLOW-RESTAURANT-SERVICE', delivery: 'POSFLOW-RESTAURANT-DELIVERY', tip: 'POSFLOW-RESTAURANT-TIP',
};
export const parseRestaurantAmount = (v: string): number | null => {
  const t = v.trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,٫]/, '.');
  if (!t) return 0;
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export interface PayExtrasInput { orderType: OrderType; subtotalUsd: number; servicePct: number; deliveryFeeUsd?: number; tipUsd?: number }

/**
 * The extra charges of one order at payment, in USD (8 decimals), zero ones left out:
 * service = R-14: the settings percentage of the order's items, table orders only; delivery = R-11a: typed fee, delivery orders
 * only; tip = R-10a: typed amount, any order. A negative amount or a percentage outside 0..100 is refused.
 */
export function payExtras(i: PayExtrasInput): { kind: PayExtraKind; amountUsd: number }[] {
  const { servicePct: pct, deliveryFeeUsd: fee = 0, tipUsd: tip = 0, subtotalUsd: sub } = i;
  if (![pct, fee, tip, sub].every(Number.isFinite)) throw new Error('قيمة الطلب أو الرسوم غير صالحة');
  if (pct < 0 || pct > 100) throw new Error('نسبة الخدمة يجب أن تكون بين 0 و100');
  if (fee < 0) throw new Error('أجرة التوصيل لا تكون سالبة');
  if (tip < 0) throw new Error('البقشيش لا يكون سالباً');
  if (sub < 0) throw new Error('مجموع الطلب غير صالح');
  const out: { kind: PayExtraKind; amountUsd: number }[] = [];
  const service = i.orderType === 'table' ? round8(sub * pct / 100) : 0;
  if (service > 0) out.push({ kind: 'service', amountUsd: service });
  if (i.orderType === 'delivery' && round8(fee) > 0) out.push({ kind: 'delivery', amountUsd: round8(fee) });
  if (round8(tip) > 0) out.push({ kind: 'tip', amountUsd: round8(tip) });
  return out;
}

/** The extras as POS cart lines on the system items; an extra whose system item is missing is returned in `missing` (never dropped silently). */
export function payExtraCartLines(extras: { kind: PayExtraKind; amountUsd: number }[], systemItems: Partial<Record<PayExtraKind, { id: string; name: string }>>): { lines: OrderCartLine[]; missing: PayExtraKind[] } {
  const lines: OrderCartLine[] = [], missing: PayExtraKind[] = [];
  for (const e of extras) {
    const item = systemItems[e.kind];
    if (!item || !isUuid(item.id)) { missing.push(e.kind); continue; }
    lines.push({ productId: item.id, quantity: 1, unitPrice: round8(e.amountUsd), productName: item.name });
  }
  return { lines, missing };
}

/** One tip line of an invoice (2.1b): the sale's operation id links it to the restaurant order and its waiter. */
export interface TipLine { invoiceId: string; operationId: string | null; invoiceStatus: string; amountUsd: number }
export interface WaiterTips { waiter: string; amountUsd: number; count: number }

/**
 * Tips per waiter (R-10a, D-59): the waiter is who opened the order the sale paid (`opened_by_name`, matched by the sale's
 * operation id). A fully refunded invoice gives its tip back, so it is left out. A tip without a known order or waiter is
 * grouped under '' (the screen shows «unknown»). Biggest first.
 */
export function tipsByWaiter(lines: TipLine[], orders: { saleOperationId?: string | null; openedByName?: string | null }[]): WaiterTips[] {
  const waiterOf = new Map<string, string>();
  for (const o of orders) if (o.saleOperationId) waiterOf.set(o.saleOperationId, (o.openedByName || '').trim());
  const by = new Map<string, WaiterTips>();
  for (const l of lines) {
    if (l.invoiceStatus === 'refunded') continue;
    const amount = round8(Number(l.amountUsd) || 0);
    if (amount <= 0) continue;
    const waiter = (l.operationId && waiterOf.get(l.operationId)) || '';
    const g = by.get(waiter) || { waiter, amountUsd: 0, count: 0 };
    g.amountUsd = round8(g.amountUsd + amount);
    g.count += 1;
    by.set(waiter, g);
  }
  return [...by.values()].sort((a, b) => b.amountUsd - a.amountUsd || a.waiter.localeCompare(b.waiter));
}
