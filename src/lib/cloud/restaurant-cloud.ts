// Restaurant tables and orders: server access (migration 20261210110000) + the device copy + the offline queue path.
// Rules live in ../restaurant-orders (pure). The screen shows: last server copy + this device's ops still in the queue.
// No money and no stock here: an order is paid by the normal POS checkout (phase 1.4).
import { lanRestaurantState, submitLanOp, isLanWaiter, lanCloudOutcome } from '@/lib/restaurant-lan-bridge';
import { supabase } from '@/integrations/supabase/client';
import { EVENTS, emitEvent } from '@/lib/events';
import { addUniqueOperation, hasQueueBacklog, loadQueue, requestQueueSync } from '@/lib/sync-queue';
import { isAppOffline } from '@/hooks/use-network-status';
import { getOwnerIdForInsert } from '@/lib/supabase-store';
import { isNetworkFailure } from '@/lib/store-credit-op';
import { deviceNowMs } from '@/lib/device-clock';
import {
  RESTAURANT_QUEUE_TYPE, RESTAURANT_SYSTEM_BARCODES, fromServerRows, isRestaurantRefusal, ordersPaidByCart, restaurantOpRequest, submitRestaurantOp, tipsByWaiter, uncoveredOrderItems, withPendingOps,
  type OrderCartLine, type PayCartLine, type PayExtraKind, type RestaurantOp, type RestaurantRequest, type RestaurantState, type RestaurantSubmitResult, type TipLine, type WaiterTips,
} from '@/lib/restaurant-orders';

export const RESTAURANT_UPDATED = EVENTS.RESTAURANT_UPDATED;
/** Marker the queue recognises as a final refusal (sync-queue isTerminalSyncError): shown as refused, never blocks the queue. */
export const RESTAURANT_REFUSAL_MARKER = 'طلب مطعم مرفوض';

// The generated Supabase types do not know these tables yet: one untyped door, used only in this file.
type Untyped = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as Untyped;

const CACHE_PREFIX = 'posflow_restaurant_cache_';
const EMPTY: RestaurantState = { tables: [], orders: [], items: [] };

function readCache(ownerId: string): RestaurantState {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + ownerId);
    const v = raw ? JSON.parse(raw) : null;
    return v && Array.isArray(v.tables) && Array.isArray(v.orders) && Array.isArray(v.items) ? v : EMPTY;
  } catch { return EMPTY; }
}
function writeCache(ownerId: string, s: RestaurantState) {
  try { localStorage.setItem(CACHE_PREFIX + ownerId, JSON.stringify(s)); } catch { /* storage full: the server copy still loads next time */ }
}

/** This device's restaurant ops that have not reached the server yet (refused ones are not shown). */
export function pendingRestaurantOps(): RestaurantOp[] {
  return loadQueue()
    .filter(q => q.type === RESTAURANT_QUEUE_TYPE && q.status !== 'completed' && !(q.status === 'failed' && q.retryCount >= q.maxRetries))
    .map(q => q.data as unknown as RestaurantOp);
}

/**
 * Loads the live part of the restaurant (all tables, open and sent orders, their items) and keeps a device copy.
 * Offline or on a failed load, the last device copy is used. `fromServer` says which one the caller got.
 */
export async function loadRestaurantState(): Promise<{ state: RestaurantState; fromServer: boolean }> {
  const ownerId = await getOwnerIdForInsert();
  if (!ownerId) return { state: EMPTY, fromServer: false };
  const lan = lanRestaurantState();
  if (lan) return { state: lan, fromServer: false };
  if (isAppOffline()) return { state: readCache(ownerId), fromServer: false };
  try {
    const [tables, orders] = await Promise.all([
      db.from('restaurant_tables').select('id, name, sort_order, archived').eq('user_id', ownerId),
      db.from('restaurant_orders').select('*').eq('user_id', ownerId).in('status', ['open', 'sent']),
    ]);
    if (tables.error) throw tables.error;
    if (orders.error) throw orders.error;
    const ids = (orders.data || []).map((o: { id: string }) => o.id);
    let items: unknown[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const r = await db.from('restaurant_order_items').select('*').in('order_id', ids.slice(i, i + 200));
      if (r.error) throw r.error;
      items = items.concat(r.data || []);
    }
    const state = fromServerRows({ tables: tables.data || [], orders: orders.data || [], items });
    writeCache(ownerId, state);
    return { state, fromServer: true };
  } catch (e) {
    console.error('[Restaurant] load failed, using the device copy:', e);
    return { state: readCache(ownerId), fromServer: false };
  }
}

/** What the screen shows: the loaded state plus this device's ops still waiting to upload. */
export const restaurantView = (s: RestaurantState): RestaurantState => lanRestaurantState() ?? withPendingOps(s, pendingRestaurantOps());

/** The single server write of an op (online call and queue replay). `rows` = rows an update changed. */
async function sendRequest(req: RestaurantRequest): Promise<{ error: unknown; rows?: number }> {
  if (req.mode === 'insert') {
    // The device id makes a repeat harmless: an existing id is ignored (ON CONFLICT DO NOTHING).
    const { error } = await db.from(req.table).upsert(req.row, { onConflict: 'id', ignoreDuplicates: true });
    return { error };
  }
  let q = db.from(req.table).update(req.patch).match(req.match);
  if (req.statusIn) q = q.in('status', req.statusIn);
  const { data, error } = await q.select('id');
  return { error, rows: Array.isArray(data) ? data.length : undefined };
}

type OpInput = RestaurantOp extends infer T ? T extends RestaurantOp ? Omit<T, 'opId' | 'at' | 'ownerId'> : never : never;

/**
 * One user action. Validated first (an invalid op is never queued). Offline, or while older operations still wait in the
 * queue, it is queued and shown at once; a lost connection queues it with the same op id; a server refusal is thrown.
 */
export async function runRestaurantOp(input: OpInput): Promise<RestaurantSubmitResult> {
  const ownerId = await getOwnerIdForInsert();
  if (!ownerId) throw new Error('لا يوجد مالك للمتجر');
  const op = { ...input, opId: crypto.randomUUID(), at: new Date(deviceNowMs()).toISOString() } as RestaurantOp;
  try {
    const lan = await submitLanOp({ ...op, ownerId });
    if (lan !== null) return lan;
    return await submitRestaurantOp(op, ownerId, {
      offline: () => isAppOffline() || hasQueueBacklog(),
      send: sendRequest,
      enqueue: (o) => { addUniqueOperation(RESTAURANT_QUEUE_TYPE, { ...o }, `restaurant:${o.opId}`); if (!isAppOffline()) requestQueueSync(); },
      isNetworkFailure,
    });
  } finally {
    emitEvent(RESTAURANT_UPDATED);
  }
}

/**
 * Queue replay of one op with its ORIGINAL ids. A repeat is harmless (see sendRequest). A refusal by the server rules is
 * final: the error carries RESTAURANT_REFUSAL_MARKER so the queue shows it as refused and never blocks other operations
 * on it. An insert whose row already exists (an earlier attempt landed, its reply was lost) counts as done.
 */
export async function replayRestaurantOp(data: Record<string, unknown>): Promise<boolean> {
  const op = data as unknown as RestaurantOp;
  const ownerId = (typeof op.ownerId === 'string' && op.ownerId) || await getOwnerIdForInsert();
  if (!ownerId) throw new Error('No owner id');
  const req = restaurantOpRequest(op, ownerId);
  const { error } = await sendRequest(req);
  emitEvent(RESTAURANT_UPDATED);
  if (!error) { lanCloudOutcome(op.opId); return true; }
  if (isRestaurantRefusal(error)) {
    if (req.mode === 'insert') {
      const { data: existing } = await db.from(req.table).select('id').eq('id', req.row.id).maybeSingle();
      if (existing) return true;
    }
    const msg = (error as { message?: string }).message || '';
    lanCloudOutcome(op.opId, msg);
    throw new Error(`${RESTAURANT_REFUSAL_MARKER}: ${msg}`);
  }
  const e = error as { message?: string; code?: string };
  throw new Error(`${e.code ? `[${e.code}] ` : ''}${e.message || 'فشل حفظ طلب المطعم'}`);
}

/**
 * Phase 1.4: called by the POS checkout right AFTER it queued the sale. Every restaurant order with a line in the cart gets
 * an 'order_pay' op with the sale's operation id. The sale is in the queue, so this op is queued behind it (oldest first):
 * the server marks the order paid only once the invoice exists; if the sale is refused for good, the order stays open.
 * Never throws (the sale is already done); failures are logged.
 */
export function markRestaurantOrdersPaid(cart: PayCartLine[], saleOperationId: string): void {
  const ids = ordersPaidByCart(cart);
  if (ids.length === 0) return;
  void (async () => {
    // What this device knows of the orders now (another device may have added items after the order was sent to the POS).
    const ownerId = await getOwnerIdForInsert().catch(() => null);
    const view = ownerId ? restaurantView(readCache(ownerId)) : null;
    for (const id of ids) {
      const missed = view ? uncoveredOrderItems(view, id, cart) : [];
      if (missed.length > 0) {
        const list = missed.map(m => `${m.productName} × ${m.quantity}`).join('، ');
        console.warn('[Restaurant] order paid without these items:', id, list);
        import('@/hooks/use-smart-toast').then(({ showSmartToast }) => showSmartToast({
          type: 'warning', title: 'أصناف من الطلب لم تُحسب في هذه الفاتورة',
          description: `${list}. أضفها في بيع جديد إن قُدّمت للزبون.`,
        } as never)).catch(() => {});
      }
      await runRestaurantOp({ kind: 'order_pay', id, saleOperationId })
        .catch((e) => console.error('[Restaurant] could not record the order as paid:', id, e));
    }
  })();
}

// Phase 1.4 hand-off from the tables screen to the POS on the same device (session only; never stored for good).
const PAY_KEY = 'posflow_restaurant_pay_v1';
export const RESTAURANT_PAY_EVENT = 'posflow:restaurant-pay';
export interface RestaurantPayRequest { orderId: string; label: string; lines: OrderCartLine[]; missing: string[]; at: number }

/** The tables screen asks the POS to open this order in a cart. */
export function requestRestaurantPay(req: Omit<RestaurantPayRequest, 'at'>): void {
  if (isLanWaiter()) throw new Error('النادل لا يقبض؛ استخدم الجهاز الرئيسي');
  try { sessionStorage.setItem(PAY_KEY, JSON.stringify({ ...req, at: Date.now() })); } catch { /* the POS then shows nothing */ }
  emitEvent(RESTAURANT_PAY_EVENT);
}

/** The POS takes the request once (removed when read); a request older than 10 minutes is ignored. */
export function takeRestaurantPayRequest(): RestaurantPayRequest | null {
  try {
    const raw = sessionStorage.getItem(PAY_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PAY_KEY);
    const r = JSON.parse(raw) as RestaurantPayRequest;
    if (!r || !r.orderId || !Array.isArray(r.lines) || !(Date.now() - Number(r.at) < 10 * 60 * 1000)) return null;
    return r;
  } catch { return null; }
}

// Phase 2: the three system items (tip, service charge, delivery fee). Found by their fixed barcode; the owner's device creates
// the missing ones once (kind 'dish': not counted so quantity 0 is fine, cost 0, price 0 — each sale line carries its own amount).
const SYSTEM_ITEM_NAMES: Record<PayExtraKind, string> = { service: 'رسوم خدمة', delivery: 'أجرة توصيل', tip: 'بقشيش' };

export function findRestaurantSystemItems(products: { id: string; name: string; barcode?: string | null }[]): Partial<Record<PayExtraKind, { id: string; name: string }>> {
  const out: Partial<Record<PayExtraKind, { id: string; name: string }>> = {};
  for (const kind of Object.keys(RESTAURANT_SYSTEM_BARCODES) as PayExtraKind[]) {
    const p = products.find(x => x.barcode === RESTAURANT_SYSTEM_BARCODES[kind]);
    if (p) out[kind] = { id: p.id, name: p.name };
  }
  return out;
}

/** Creates the missing system items (owner only; a cashier without the products permission would be refused by the server). */
export async function ensureRestaurantSystemItems(products: { id: string; name: string; barcode?: string | null }[]): Promise<number> {
  const have = findRestaurantSystemItems(products);
  const { addProductCloud } = await import('./products-cloud');
  let created = 0;
  for (const kind of Object.keys(RESTAURANT_SYSTEM_BARCODES) as PayExtraKind[]) {
    if (have[kind]) continue;
    const p = await addProductCloud({
      name: SYSTEM_ITEM_NAMES[kind], barcode: RESTAURANT_SYSTEM_BARCODES[kind], category: 'خدمات المطعم',
      costPrice: 0, salePrice: 0, quantity: 0, itemKind: 'dish',
    });
    if (p) created++;
  }
  return created;
}

/**
 * 2.1b: tips per waiter for a period (sale time from..to). Online read only: tip lines on the tip system item → their invoices
 * (status, operation id, time) → the restaurant orders those sales paid (waiter). Null when offline or the read failed.
 */
export async function loadTipReport(fromMs: number, toMs: number): Promise<WaiterTips[] | null> {
  if (isAppOffline()) return null;
  try {
    const tipItems = await db.from('products').select('id').eq('barcode', RESTAURANT_SYSTEM_BARCODES.tip);
    if (tipItems.error) throw tipItems.error;
    const tipIds = (tipItems.data || []).map((p: { id: string }) => p.id);
    if (tipIds.length === 0) return [];
    const lines = await db.from('invoice_items').select('invoice_id, amount_usd').in('product_id', tipIds);
    if (lines.error) throw lines.error;
    const invoiceIds = [...new Set((lines.data || []).map((l: { invoice_id: string }) => l.invoice_id))] as string[];
    const invoices = new Map<string, { operation_id: string | null; status: string; created_at: string }>();
    for (let i = 0; i < invoiceIds.length; i += 200) {
      const r = await db.from('invoices').select('id, operation_id, status, created_at').in('id', invoiceIds.slice(i, i + 200));
      if (r.error) throw r.error;
      for (const inv of r.data || []) invoices.set(inv.id, inv);
    }
    const inPeriod: TipLine[] = [];
    for (const l of lines.data || []) {
      const inv = invoices.get(l.invoice_id);
      const t = inv ? Date.parse(inv.created_at) : NaN;
      if (!inv || !(t >= fromMs && t < toMs)) continue;
      inPeriod.push({ invoiceId: l.invoice_id, operationId: inv.operation_id, invoiceStatus: inv.status, amountUsd: Number(l.amount_usd) || 0 });
    }
    const opIds = [...new Set(inPeriod.map(l => l.operationId).filter((v): v is string => !!v))];
    const orders: { saleOperationId: string; openedByName: string | null }[] = [];
    for (let i = 0; i < opIds.length; i += 200) {
      const r = await db.from('restaurant_orders').select('sale_operation_id, opened_by_name').in('sale_operation_id', opIds.slice(i, i + 200));
      if (r.error) throw r.error;
      for (const o of r.data || []) orders.push({ saleOperationId: o.sale_operation_id, openedByName: o.opened_by_name });
    }
    return tipsByWaiter(inPeriod, orders);
  } catch (e) {
    console.error('[Restaurant] tip report failed:', e);
    return null;
  }
}
