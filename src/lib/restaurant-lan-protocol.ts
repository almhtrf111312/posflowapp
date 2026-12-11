// Authoritative LAN rules, independent of native transport. Orders only: never a sale RPC.
import { applyRestaurantOp, restaurantOpRequest, type RestaurantOp, type RestaurantState } from './restaurant-orders';
import { round8 } from './money-engine';
export interface LanMenuItem { id: string; name: string; salePrice: number; fractional: boolean }
export interface LanReceipt { sequence: number; error?: string; cloud: 'waiting' | 'queued' | 'synced' | 'refused' }
export interface LanHub {
  ownerId: string; epoch: string; hubId: string; sequence: number; snapshot: RestaurantState; menu: LanMenuItem[];
  receipts: Record<string, LanReceipt>; outbox: RestaurantOp[]; lockedOrders: string[];
  reservedPay?: Record<string, { orderId: string; at: string }>;
}
export const LAN_WAITER_KINDS = ['order_open', 'order_move', 'order_cancel', 'item_add', 'item_cancel'];
const uuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function acceptLanEvent(hub: LanHub, input: RestaurantOp, waiter: string | null): LanHub {
  if (!uuid(input.opId)) throw new Error('معرّف الحدث غير صالح');
  if (hub.receipts[input.opId]) return hub; // retry after a lost acknowledgement
  const orderIdForCap = input.kind === 'item_add' || input.kind === 'item_cancel' ? input.orderId : input.id;
  const hasPayReservation = input.kind === 'order_pay' && !!hub.reservedPay?.[orderIdForCap];
  const reservedCount = Object.keys(hub.reservedPay || {}).length;
  // Receipts are never silently pruned: refuse new events at capacity, preserving dedup across restarts.
  if (!hasPayReservation && Object.keys(hub.receipts).length + reservedCount >= 10000) {
    throw new Error('امتلأ سجل الشبكة. أوقف العمل وصدّر نسخة للمراجعة');
  }
  if (input.ownerId && input.ownerId !== hub.ownerId) throw new Error('متجر مختلف');
  if (waiter !== null && !LAN_WAITER_KINDS.includes(input.kind)) throw new Error('النادل لا يقبض ولا يعدّل إعدادات المتجر');
  let op: RestaurantOp = { ...input, ownerId: hub.ownerId };
  restaurantOpRequest(op, hub.ownerId); // identifiers, finite numbers and domain shape
  const orderId = op.kind === 'item_add' || op.kind === 'item_cancel' ? op.orderId : op.id;
  if (op.kind !== 'order_pay' && hub.lockedOrders.includes(orderId)) throw new Error('الطلب عند المحاسب؛ لا يمكن تعديله الآن');
  if (op.kind === 'item_add') {
    const productId = op.productId;
    const product = hub.menu.find(p => p.id === productId);
    if (!product) throw new Error('الصنف غير موجود في قائمة الجهاز الرئيسي');
    if (!product.fractional && !Number.isInteger(op.quantity)) throw new Error('هذا الصنف يباع بالقطعة، أدخل عدداً صحيحاً');
    if (!Number.isFinite(op.quantity) || op.quantity <= 0 || op.quantity > 100000 || round8(op.quantity) === 0) throw new Error('كمية غير صالحة');
    // Waiters always use authoritative host menu price; owner may keep custom/wholesale/manual prices
    const resolvedPrice = waiter !== null ? product.salePrice : (Number.isFinite(op.unitPrice) && op.unitPrice >= 0 ? op.unitPrice : product.salePrice);
    op = { ...op, productName: product.name, unitPrice: resolvedPrice, addedByName: waiter ?? op.addedByName };
    if (hub.snapshot.items.some(i => i.id === op.id)) throw new Error('معرّف الصنف مستخدم سابقاً');
  }
  if (op.kind === 'order_open') {
    if (hub.snapshot.orders.some(o => o.id === op.id)) throw new Error('معرّف الطلب مستخدم سابقاً');
    if (waiter !== null) op = { ...op, openedByName: waiter };
  }
  if (op.kind === 'item_cancel' && !hub.snapshot.items.some(i => i.id === op.id && i.orderId === op.orderId)) throw new Error('الصنف لا ينتمي لهذا الطلب');
  const order = hub.snapshot.orders.find(o => o.id === orderId);
  if (['order_move','order_cancel','order_send','order_pay','item_add','item_cancel'].includes(op.kind)) {
    if (!order || !['open','sent'].includes(order.status)) throw new Error('الطلب مغلق أو غير موجود');
    if ((op.kind === 'item_add' || op.kind === 'order_move') && order.status !== 'open') throw new Error('الطلب خرج مع السائق');
  }
  if (op.kind === 'order_move' && !hub.snapshot.tables.some(t => t.id === op.tableId && !t.archived)) throw new Error('الطاولة غير متاحة');
  if (op.kind === 'order_send' && (order?.status !== 'open' || order.orderType !== 'delivery')) throw new Error('لا يمكن إرسال هذا الطلب');
  if (op.kind === 'order_move' && order?.orderType !== 'table') throw new Error('الطلب ليس لطاولة');
  const snapshot = applyRestaurantOp(hub.snapshot, op);
  if (op.kind === 'order_open' && !snapshot.orders.some(o => o.id === op.id)) throw new Error('الطاولة غير متاحة');
  const seq = hub.sequence + 1;
  const lockedOrders = (op.kind === 'order_pay' || op.kind === 'order_cancel')
    ? hub.lockedOrders.filter(id => id !== orderId)
    : hub.lockedOrders;
  let reservedPay = hub.reservedPay;
  if (reservedPay && (op.kind === 'order_pay' || op.kind === 'order_cancel') && reservedPay[orderId]) {
    const nextReserved = { ...reservedPay };
    delete nextReserved[orderId];
    reservedPay = nextReserved;
  }
  return { ...hub, sequence: seq, snapshot, lockedOrders, reservedPay, outbox: [...hub.outbox, op], receipts: { ...hub.receipts, [op.opId]: { sequence: seq, cloud: 'waiting' } } };
}
