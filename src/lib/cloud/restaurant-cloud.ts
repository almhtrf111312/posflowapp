// Restaurant tables and orders: server access (migration 20261210110000) + the device copy + the offline queue path.
// Rules live in ../restaurant-orders (pure). The screen shows: last server copy + this device's ops still in the queue.
// No money and no stock here: an order is paid by the normal POS checkout (phase 1.4).
import { lanRestaurantState, submitLanOp, isLanWaiter, lanCloudOutcome, lanMergeServerState, lanReserveOrderPay, lanReleaseOrderPay } from '@/lib/restaurant-lan-bridge';
import { isOperationCancelled } from '@/lib/cancellation-registry';
import { isConfirmedSaleSynced, recordConfirmedSaleSync, registerConfirmedSaleListener } from '@/lib/restaurant-sale-proof';
import { supabase } from '@/integrations/supabase/client';
import { EVENTS, emitEvent } from '@/lib/events';
import { addUniqueOperation, hasQueueBacklog, loadQueue, removeFromQueue, requestQueueSync } from '@/lib/sync-queue';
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

// Only fetch the visible invoice page. No customer data or financial columns are modified.
export async function invoiceTableNames(ownerId: string, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!ownerId || !ids.length || isAppOffline()) return names;
  const { data, error } = await db.from('restaurant_orders')
    .select('sale_operation_id,restaurant_tables(name)')
    .eq('user_id', ownerId).eq('order_type', 'table').eq('status', 'paid').in('sale_operation_id', ids);
  if (error) throw error;
  for (const row of data ?? []) {
    const name = row.restaurant_tables?.name?.trim();
    if (name && ids.includes(row.sale_operation_id)) names.set(row.sale_operation_id, name);
  }
  return names;
}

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
  if (isAppOffline()) {
    const offlineState = lan ?? readCache(ownerId);
    void recoverPendingRestaurantPayments(ownerId, offlineState);
    return { state: offlineState, fromServer: false };
  }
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
    if (isLanWaiter() && lan) {
      const extOrders = state.orders.filter((o) => o.orderType !== 'table');
      const extIds = new Set(extOrders.map((o) => o.id));
      const extItems = state.items.filter((i) => extIds.has(i.orderId));
      return {
        state: {
          tables: lan.tables.length ? lan.tables : state.tables,
          orders: [...lan.orders.filter((o) => o.orderType === 'table'), ...extOrders],
          items: [...lan.items.filter((i) => !extIds.has(i.orderId)), ...extItems],
        },
        fromServer: true,
      };
    }
    const merged = await lanMergeServerState(state);
    const finalState = merged ?? state;
    void recoverPendingRestaurantPayments(ownerId, finalState);
    return { state: finalState, fromServer: true };
  } catch (e) {
    console.error('[Restaurant] load failed, using the device copy:', e);
    const fallbackState = lan ?? readCache(ownerId);
    void recoverPendingRestaurantPayments(ownerId, fallbackState);
    return { state: fallbackState, fromServer: false };
  }
}

/** What the screen shows: the loaded state plus this device's ops still waiting to upload. */
export const restaurantView = (s: RestaurantState): RestaurantState => withPendingOps(lanRestaurantState() ? { tables: lanRestaurantState()!.tables.length ? lanRestaurantState()!.tables : s.tables, orders: [...lanRestaurantState()!.orders, ...s.orders.filter((o) => o.orderType !== 'table' && !lanRestaurantState()!.orders.some((l) => l.id === o.id))], items: [...lanRestaurantState()!.items, ...s.items.filter((i) => !lanRestaurantState()!.items.some((l) => l.id === i.id))] } : s, pendingRestaurantOps());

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
export async function runRestaurantOp(input: OpInput, fixedOpId?: string, expectedOwnerId?: string): Promise<RestaurantSubmitResult> {
  const ownerId = await getOwnerIdForInsert();
  if (!ownerId || (expectedOwnerId && ownerId !== expectedOwnerId)) throw new Error('لا يوجد مالك مطابق للمتجر الحالي');
  const op = { ...input, opId: fixedOpId || crypto.randomUUID(), at: new Date(deviceNowMs()).toISOString() } as RestaurantOp;
  try {
    const lan = await submitLanOp({ ...op, ownerId });
    if (lan !== null) return lan;
    const res = await submitRestaurantOp(op, ownerId, {
      offline: () => isAppOffline() || hasQueueBacklog(),
      send: sendRequest,
      enqueue: (o) => { addUniqueOperation(RESTAURANT_QUEUE_TYPE, { ...o }, `restaurant:${o.opId}`); if (!isAppOffline()) requestQueueSync(); },
      isNetworkFailure,
    });
    if (op.kind === 'order_pay' && (res === 'done' ||
      (res === 'unchanged' && await hasMatchingCloudPay(op.id, op.saleOperationId, ownerId)))) {
      confirmOrderPayCloudClosed(op.id, op.saleOperationId, ownerId);
    }
    return res;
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
  const { error, rows } = await sendRequest(req);
  if (!error) {
    if (op.kind === 'order_pay') {
      // No update can mean a lost acknowledgement, an unopened row or a different sale.
      if (!(rows !== undefined && rows > 0) && !(await hasMatchingCloudPay(op.id, op.saleOperationId, ownerId))) {
        throw new Error('لم يؤكد الخادم إغلاق الطلب بنفس عملية البيع');
      }
      confirmOrderPayCloudClosed(op.id, op.saleOperationId, ownerId);
    }
    lanCloudOutcome(op.opId);
    emitEvent(RESTAURANT_UPDATED);
    return true;
  }
  emitEvent(RESTAURANT_UPDATED);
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

// Store-isolated durable recovery map for restaurant order payments.
// Single commit point: written and verified BEFORE any irreversible invoice/drawer/stock side-effect.
const PENDING_PAY_PREFIX = 'posflow_restaurant_pending_pay_';
export interface PendingOrderPayRecord {
  orderId: string;
  ownerId: string;
  saleOperationId: string;
  invoiceNumber?: string;
  orderPayOpId: string;
  at: string;
  status: 'staged' | 'queued' | 'committed';
  orderPayDispatched?: boolean;
  preSaleFailed?: boolean;
}

/**
 * Verifies synchronously that a sale operation was actually accepted into sync-queue
 * (pending or processing, never failed/cancelled) for the same tenant.
 */
export function verifyRestaurantSaleQueued(
  cart: PayCartLine[],
  saleOperationId: string,
  ownerId?: string | null
): void {
  if (ordersPaidByCart(cart).length === 0) return;
  if (!ownerId) throw new Error('لا يوجد معرّف متجر للتحقق من حفظ البيع');
  if (isOperationCancelled(saleOperationId)) {
    throw new Error('عملية البيع مسجلة كملغاة؛ تعذّر اعتماد الإغلاق');
  }
  const matched = loadQueue().find(
    (q) =>
      (q.type === 'invoice_create' || q.type === 'debt_sale_bundle') &&
      (q.status === 'pending' || q.status === 'processing' || q.status === 'completed') &&
      (q.data?.operationId === saleOperationId || q.data?.localId === saleOperationId) &&
      (!q.tenantId || q.tenantId === ownerId)
  );
  if (!matched && !isConfirmedSaleSynced(saleOperationId, ownerId)) {
    throw new Error('لم يُثبت وجود عملية البيع في طابور المزامنة لهذا المتجر');
  }
}

let payCommitTail: Promise<void> = Promise.resolve();
function withPayCommitLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = payCommitTail.then(fn, fn);
  payCommitTail = next.then(() => undefined, () => undefined);
  return next;
}

function pendingPayKey(ownerId: string): string {
  if (!ownerId) throw new Error('لا يوجد معرّف متجر لحفظ قيد القبض');
  return PENDING_PAY_PREFIX + ownerId;
}

function readPendingPays(ownerId: string, strict = false): Record<string, PendingOrderPayRecord> {
  if (!ownerId) return {};
  try {
    const raw = localStorage.getItem(PENDING_PAY_PREFIX + ownerId);
    if (!raw) return {};
    const entries = JSON.parse(raw);
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('Invalid payment journal');
    return entries as Record<string, PendingOrderPayRecord>;
  } catch {
    if (strict) throw new Error('تعذّر قراءة سجل القبض؛ لا تبدأ عملية بيع جديدة');
    return {};
  }
}

function writePendingPays(ownerId: string, map: Record<string, PendingOrderPayRecord>): void {
  const key = pendingPayKey(ownerId);
  if (Object.keys(map).length === 0) {
    localStorage.removeItem(key);
    if (localStorage.getItem(key) !== null) {
      throw new Error('تعذّر تحديث سجل إغلاق الطلب محلياً');
    }
    return;
  }
  const serialized = JSON.stringify(map);
  localStorage.setItem(key, serialized);
  if (localStorage.getItem(key) !== serialized) {
    throw new Error('تعذّر التحقق من حفظ قيد إغلاق الطلب محلياً؛ أعد المحاولة بعد تفريغ مساحة');
  }
}

function isSalePendingInQueue(saleOperationId: string, ownerId: string): boolean {
  if (!ownerId || isOperationCancelled(saleOperationId)) return false;
  try {
    return loadQueue().some(
      (q) =>
        (q.type === 'invoice_create' || q.type === 'debt_sale_bundle') &&
        (q.status === 'pending' || q.status === 'processing') &&
        (q.data?.operationId === saleOperationId || q.data?.localId === saleOperationId) &&
        (!q.tenantId || q.tenantId === ownerId)
    );
  } catch {
    return false;
  }
}

function isSaleFailedOrCancelled(saleOperationId: string, ownerId: string): boolean {
  if (isOperationCancelled(saleOperationId)) return true;
  try {
    return loadQueue().some(
      (q) =>
        (q.type === 'invoice_create' || q.type === 'debt_sale_bundle') &&
        q.status === 'failed' &&
        (q.data?.operationId === saleOperationId || q.data?.localId === saleOperationId) &&
        (!q.tenantId || q.tenantId === ownerId)
    );
  } catch {
    return false;
  }
}

/** Final payment proof: confirmed sync proof OR preserved completed sale op in sync-queue for same tenantId & operationId. */
function isSaleRecordedInStore(entry: PendingOrderPayRecord, ownerId: string): boolean {
  if (!ownerId || entry.ownerId !== ownerId) return false;
  if (isOperationCancelled(entry.saleOperationId)) return false;
  if (isConfirmedSaleSynced(entry.saleOperationId, ownerId)) return true;
  try {
    const completedOp = loadQueue().find(
      (q) =>
        (q.type === 'invoice_create' || q.type === 'debt_sale_bundle') &&
        q.status === 'completed' &&
        (q.data?.operationId === entry.saleOperationId || q.data?.localId === entry.saleOperationId) &&
        (!q.tenantId || q.tenantId === ownerId)
    );
    if (completedOp) {
      try {
        recordConfirmedSaleSync(entry.saleOperationId, ownerId, completedOp.id);
        removeFromQueue(completedOp.id);
      } catch {
        /* still provable via preserved completed queue record */
      }
      return true;
    }
  } catch { /* ignore */ }
  return false;
}

export function getPendingOrderPay(orderId: string, ownerId: string): PendingOrderPayRecord | null {
  if (!ownerId) return null;
  return readPendingPays(ownerId)[orderId] ?? null;
}

/**
 * Single pre-sale commit point (serialized by withPayCommitLock):
 * 1) Blocks if any order already has a pending pay record (resumes confirmed/recorded ones; points to reconciliation otherwise).
 * 2) Durably reserves LAN order_pay slots BEFORE accepting money (throws if LAN log is full).
 * 3) Writes & verifies { orderId, ownerId, saleOperationId, invoiceNumber, orderPayOpId, status: 'staged' } in localStorage;
 *    releases LAN reservation if localStorage persistence fails.
 */
export async function prepareRestaurantOrdersPayCommit(
  cart: PayCartLine[],
  saleOperationId: string,
  invoiceNumber?: string
): Promise<string | null> {
  const ids = ordersPaidByCart(cart);
  if (ids.length === 0) return null;
  return withPayCommitLock(async () => {
    const ownerId = await getOwnerIdForInsert();
    if (!ownerId) throw new Error('لا يوجد مالك للمتجر لحفظ قيد القبض');
    const map = readPendingPays(ownerId, true);
    for (const id of ids) {
      const existing = map[id];
      if (existing) {
        if (isSaleRecordedInStore(existing, ownerId)) {
          void recoverPendingRestaurantPayments(ownerId, readCache(ownerId)).catch((e) =>
            console.error('[Restaurant] recovery order_pay failed:', id, e));
          throw new Error('يوجد قبض معلق لهذا الطلب قيد الاستعادة بنفس معرّف البيع؛ لا يمكن بدء بيع جديد');
        }
        if (isSaleFailedOrCancelled(existing.saleOperationId, ownerId)) {
          throw new Error('فشلت مزامنة البيع السابق لهذا الطلب وما زال قيد التسوية؛ أعد المزامنة أو طابق من الطاولات ولا تبدأ قبضاً ثانياً');
        }
        if (isSalePendingInQueue(existing.saleOperationId, ownerId) || existing.status === 'queued') {
          throw new Error('يوجد بيع لهذا الطلب بانتظار المزامنة؛ لا يمكن بدء قبض ثانٍ قبل حسمه');
        }
        throw new Error('يوجد قبض معلق غير محسوم لهذا الطلب؛ راجع الفواتير ثم اختر المطابقة من شاشة الطاولات قبل بدء بيع جديد');
      }
    }
    await lanReserveOrderPay(ids);
    const at = new Date(deviceNowMs()).toISOString();
    for (const id of ids) {
      map[id] = {
        orderId: id,
        ownerId,
        saleOperationId,
        invoiceNumber,
        orderPayOpId: crypto.randomUUID(),
        at,
        status: 'staged',
      };
    }
    try {
      writePendingPays(ownerId, map);
    } catch (err) {
      await lanReleaseOrderPay(ids).catch(() => {});
      throw err;
    }
    return ownerId;
  });
}

/**
 * Releases staged record + LAN reservation ONLY when a pre-sale check (such as stock insufficiency)
 * aborts BEFORE any invoice, drawer movement, or queue entry is recorded.
 */
export async function releaseConfirmedPreSalePay(cart: PayCartLine[], saleOperationId: string): Promise<void> {
  const ids = ordersPaidByCart(cart);
  if (ids.length === 0) return;
  return withPayCommitLock(async () => {
    const ownerId = await getOwnerIdForInsert().catch(() => null);
    if (!ownerId) return;
    const map = readPendingPays(ownerId);
    const releasable: string[] = [];
    let changed = false;
    for (const id of ids) {
      const rec = map[id];
      if (rec && rec.status === 'staged' && rec.saleOperationId === saleOperationId && !isSaleRecordedInStore(rec, ownerId) && !isSalePendingInQueue(saleOperationId, ownerId)) {
        delete map[id];
        releasable.push(id);
        changed = true;
      }
    }
    if (changed) writePendingPays(ownerId, map);
    if (releasable.length > 0) await lanReleaseOrderPay(releasable).catch(() => {});
  });
}

async function hasMatchingCloudPay(orderId: string, saleOperationId: string, ownerId: string): Promise<boolean> {
  const { data, error } = await db.from('restaurant_orders').select('id')
    .match({ id: orderId, user_id: ownerId, status: 'paid', sale_operation_id: saleOperationId })
    .maybeSingle();
  if (error) throw error;
  return data?.id === orderId;
}

function confirmOrderPayCloudClosed(orderId: string, saleOperationId: string, ownerId: string): void {
  if (!orderId || !saleOperationId || !ownerId) return;
  if (!isConfirmedSaleSynced(saleOperationId, ownerId)) return;
  try {
    const map = readPendingPays(ownerId);
    if (map[orderId]?.saleOperationId === saleOperationId) {
      delete map[orderId];
      writePendingPays(ownerId, map);
    }
  } catch (e) {
    console.error('[Restaurant] failed to clear pending pay after cloud confirmation:', e);
  }
}

function isOrderPayInFlight(entry: PendingOrderPayRecord): boolean {
  return loadQueue().some(
    (q) =>
      q.type === RESTAURANT_QUEUE_TYPE &&
      q.data?.ownerId === entry.ownerId &&
      q.data?.opId === entry.orderPayOpId &&
      (q.status === 'pending' || q.status === 'processing')
  );
}

/** Explicit owner reconciliation when a staged pay record could not be proven recorded or aborted. */
export async function reconcilePendingOrderPay(
  orderId: string,
  resolution: 'confirm_paid' | 'void_unrecorded',
  ownerId: string
): Promise<void> {
  return withPayCommitLock(async () => {
    if (!ownerId) throw new Error('لا يوجد معرّف متجر');
    const activeOwner = await getOwnerIdForInsert().catch(() => null);
    if (activeOwner !== ownerId) {
      throw new Error('لا يمكن تسوية طلب لمتجر غير الجلسة الحالية');
    }
    const map = readPendingPays(ownerId);
    const entry = map[orderId];
    if (!entry) return;
    if (resolution === 'confirm_paid') {
      if (!isSaleRecordedInStore(entry, ownerId)) {
        throw new Error('لا يوجد تأكيد مزامنة نهائي للبيع لنفس المتجر ومعرّف العملية؛ لم تُغيّر حالة الطلب أو الصندوق');
      }
      if (isOrderPayInFlight(entry)) return;
      map[orderId] = { ...entry, status: 'committed', orderPayDispatched: true };
      writePendingPays(ownerId, map);
      await runRestaurantOp(
        { kind: 'order_pay', id: entry.orderId, saleOperationId: entry.saleOperationId },
        entry.orderPayOpId,
        ownerId
      );
      // Do NOT delete on queued/LAN-done; confirmOrderPayCloudClosed clears it only when cloud closure is confirmed.
      return;
    }
    if (isSaleRecordedInStore(entry, ownerId) || isSalePendingInQueue(entry.saleOperationId, ownerId)) {
      throw new Error('توجد فاتورة مؤكدة أو بانتظار المزامنة لهذا القبض؛ لا يجوز تحرير الحجز');
    }
    if (!entry.preSaleFailed) {
      throw new Error('عدم وجود سجل في الطابور حالة مجهولة ولا يثبت عدم تسجيل البيع؛ لا يمكن تحرير الحجز دون إثبات الفشل قبل البيع');
    }
    delete map[orderId];
    writePendingPays(ownerId, map);
    await lanReleaseOrderPay([orderId]).catch(() => {});
  });
}

export async function recoverPendingRestaurantPayments(ownerId: string, _state: RestaurantState): Promise<void> {
  if (!ownerId) return;
  const activeOwner = await getOwnerIdForInsert().catch(() => null);
  if (activeOwner !== ownerId) return;
  return withPayCommitLock(async () => {
    const latestOwner = await getOwnerIdForInsert().catch(() => null);
    if (latestOwner !== ownerId) return;
    for (const id of Object.keys(readPendingPays(ownerId))) {
      // A cloud acknowledgement can arrive after any await. Never write an older snapshot back.
      const map = readPendingPays(ownerId);
      const entry = map[id];
      if (!entry) continue;
      // Check sync failure/cancellation FIRST so reconciliation trace is never lost.
      if (isSaleFailedOrCancelled(entry.saleOperationId, ownerId)) {
        continue;
      }
      // Only resume/close once the sale is actually confirmed synced for this tenantId and operationId.
      if (!isSaleRecordedInStore(entry, ownerId)) {
        continue;
      }
      // Never delete based on local ord.status === 'paid' alone; keep until cloud closure is confirmed.
      if (isOrderPayInFlight(entry)) {
        continue;
      }
      try {
        map[entry.orderId] = { ...entry, status: 'committed', orderPayDispatched: true };
        writePendingPays(ownerId, map);
        await runRestaurantOp(
          { kind: 'order_pay', id: entry.orderId, saleOperationId: entry.saleOperationId },
          entry.orderPayOpId,
          ownerId
        );
      } catch (e) {
        console.error('[Restaurant] pending order_pay recovery failed:', entry.orderId, e);
      }
    }
  });
}

// Auto-trigger recovery ONLY for the current active session's store when sync-queue confirms a sale.
registerConfirmedSaleListener((tenantId) => {
  void getOwnerIdForInsert()
    .then((activeOwner) => {
      if (!activeOwner || activeOwner !== tenantId) return;
      const cached = readCache(tenantId);
      return recoverPendingRestaurantPayments(tenantId, cached);
    })
    .catch(() => {});
});

/**
 * Phase 1.4: called by the POS checkout right AFTER it queued the sale.
 * If the sale is only pending/processing in sync-queue, stores ONLY the waiting state
 * (ZERO order_pay, ZERO paid status locally or in cloud) and resumes automatically once sync confirms.
 */
export function markRestaurantOrdersPaid(cart: PayCartLine[], saleOperationId: string): Promise<void> {
  const ids = ordersPaidByCart(cart);
  if (ids.length === 0) return Promise.resolve();
  return withPayCommitLock(async () => {
    const ownerId = await getOwnerIdForInsert().catch(() => null);
    if (!ownerId) {
      console.error('[Restaurant] missing ownerId during markRestaurantOrdersPaid:', saleOperationId);
      return;
    }
    if (isSaleFailedOrCancelled(saleOperationId, ownerId)) {
      console.error('[Restaurant] aborted order_pay — sale is failed or cancelled:', saleOperationId);
      return;
    }
    const confirmedSynced = isConfirmedSaleSynced(saleOperationId, ownerId);
    const queuedInStore = isSalePendingInQueue(saleOperationId, ownerId);
    if (!confirmedSynced && !queuedInStore) {
      console.error('[Restaurant] aborted order_pay — sale is neither queued nor confirmed synced for tenant:', saleOperationId);
      return;
    }
    const map = readPendingPays(ownerId);
    const resolved: Record<string, PendingOrderPayRecord> = {};
    for (const id of ids) {
      const existing = map[id];
      // A staged record is mandatory. A missing record may already have been acknowledged.
      if (!existing || existing.ownerId !== ownerId || existing.saleOperationId !== saleOperationId) continue;
      const rec: PendingOrderPayRecord = { ...existing, status: confirmedSynced ? 'committed' : 'queued', orderPayDispatched: confirmedSynced };
      map[id] = rec;
      resolved[id] = rec;
    }
    if (!Object.keys(resolved).length) return;
    try {
      writePendingPays(ownerId, map);
    } catch (e) {
      console.error('[Restaurant] failed to persist queued/committed order_pay record — aborted order_pay:', e);
      return;
    }
    // Sale is still pending/processing in sync-queue: wait for confirmed sync before sending order_pay!
    if (!confirmedSynced) {
      return;
    }
    const view = restaurantView(readCache(ownerId));
    for (const id of Object.keys(resolved)) {
      const missed = view ? uncoveredOrderItems(view, id, cart) : [];
      if (missed.length > 0) {
        const list = missed.map(m => `${m.productName} × ${m.quantity}`).join('، ');
        console.warn('[Restaurant] order paid without these items:', id, list);
        import('@/hooks/use-smart-toast').then(({ showSmartToast }) => showSmartToast({
          type: 'warning', title: 'أصناف من الطلب لم تُحسب في هذه الفاتورة',
          description: `${list}. أضفها في بيع جديد إن قُدّمت للزبون.`,
        } as never)).catch(() => {});
      }
      const rec = readPendingPays(ownerId)[id];
      if (!rec || rec.saleOperationId !== saleOperationId || isOrderPayInFlight(rec)) continue;
      try {
        await runRestaurantOp({ kind: 'order_pay', id, saleOperationId: rec.saleOperationId }, rec.orderPayOpId, ownerId);
      } catch (e) {
        console.error('[Restaurant] could not record the order as paid:', id, e);
      }
    }
  });
}

// Phase 1.4 hand-off from the tables screen to the POS on the same device (session only; never stored for good).
const PAY_KEY = 'posflow_restaurant_pay_v1';
export const RESTAURANT_PAY_EVENT = 'posflow:restaurant-pay';
export interface RestaurantPayRequest { tableLabel?: string; orderId: string; label: string; lines: OrderCartLine[]; missing: string[]; at: number }

/** The tables screen asks the POS to open this order in a cart (store-scoped check only). */
export function requestRestaurantPay(req: Omit<RestaurantPayRequest, 'at'>, ownerId?: string | null): void {
  if (isLanWaiter()) throw new Error('النادل لا يقبض؛ استخدم الجهاز الرئيسي');
  const existingPay = ownerId ? readPendingPays(ownerId)[req.orderId] : undefined;
  if (existingPay) {
    if (ownerId && isSaleRecordedInStore(existingPay, ownerId)) {
      void recoverPendingRestaurantPayments(ownerId, readCache(ownerId)).catch((e) =>
        console.error('[Restaurant] recovery order_pay failed:', req.orderId, e));
      throw new Error('البيع مؤكّد وإغلاق الطلب قيد الاستعادة بنفس معرّف البيع؛ لا تبدأ قبضاً جديداً');
    }
    if (ownerId && isSaleFailedOrCancelled(existingPay.saleOperationId, ownerId)) {
      throw new Error('فشلت مزامنة البيع السابق لهذا الطلب وهو قيد التسوية؛ لا يمكن بدء قبض ثانٍ');
    }
    throw new Error('يوجد قبض معلق لهذا الطلب بانتظار تأكيد المزامنة أو المطابقة؛ لا يمكن بدء بيع جديد');
  }
  if (req.missing.length || !req.lines.length) throw new Error('لا يمكن قبض طلب ناقص');
  sessionStorage.setItem(PAY_KEY, JSON.stringify({ ...req, at: Date.now() }));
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

type FeeProduct = Pick<import('./products-cloud').Product, 'id' | 'name' | 'barcode' | 'createdAt' | 'archived'>;
export function findRestaurantSystemItems(products: FeeProduct[]): Partial<Record<PayExtraKind, { id: string; name: string }>> {
  const out: Partial<Record<PayExtraKind, { id: string; name: string }>> = {};
  for (const kind of Object.keys(RESTAURANT_SYSTEM_BARCODES) as PayExtraKind[]) {
    const p = products.filter(x => !x.archived && x.barcode === RESTAURANT_SYSTEM_BARCODES[kind])
      .sort((a,b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id))[0];
    if (p) out[kind] = { id: p.id, name: p.name };
  }
  return out;
}

const preparing = new Map<string, Promise<FeeProduct>>();
export async function ensureRestaurantSystemItems(products: FeeProduct[], extras: {kind: PayExtraKind}[]) {
  const have = findRestaurantSystemItems(products);
  const owner = await getOwnerIdForInsert();
  if (!owner) throw new Error('تعذر تحديد المتجر');
  const { resolveRestaurantFee } = await import('./products-cloud');
  for (const {kind} of extras) {
    if (have[kind]) continue;
    const code = RESTAURANT_SYSTEM_BARCODES[kind];
    const key = owner + '/' + code;
    let task = preparing.get(key);
    if (!task) {
      task = resolveRestaurantFee(owner, code, SYSTEM_ITEM_NAMES[kind]).finally(() => preparing.delete(key));
      preparing.set(key, task);
    }
    have[kind] = await task;
  }
  return have;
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
