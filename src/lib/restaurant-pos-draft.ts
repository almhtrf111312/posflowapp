import type { RestaurantOp, RestaurantState, RestaurantSubmitResult } from './restaurant-orders';

export interface PosTableTarget {
  tableId: string;
  tableName: string;
  orderId: string | null;
}

export interface PosTableLine {
  id: string;
  productId: string;
  productName: string;
  unitPrice: number;
  quantity: number;
}

export interface PosTableDraft extends PosTableTarget {
  ownerId: string;
  /** Fixed across retries even if the first acknowledgement is lost. */
  draftOrderId: string;
  lines: PosTableLine[];
}

type DraftOp = Extract<RestaurantOp, { kind: 'order_open' | 'item_add' }>;
type DraftInput = DraftOp extends infer T ? T extends DraftOp ? Omit<T, 'opId' | 'at' | 'ownerId'> : never : never;

export function appendPosTableLine(lines: PosTableLine[], incoming: PosTableLine): PosTableLine[] {
  const match = lines.find((line) => line.productId === incoming.productId && line.unitPrice === incoming.unitPrice);
  return match
    ? lines.map((line) => line.id === match.id ? { ...line, quantity: Math.round((line.quantity + incoming.quantity) * 1e8) / 1e8 } : line)
    : [...lines, incoming];
}

/** No checkout: only existing, idempotent order operations can be sent here. */
export async function confirmPosTableDraft(
  draft: PosTableDraft,
  authorName: string | null,
  current: RestaurantState,
  submit: (op: DraftInput, id: string, ownerId: string) => Promise<RestaurantSubmitResult>,
): Promise<'done' | 'queued'> {
  if (!draft.lines.length) return 'done';
  const id = draft.orderId ?? draft.draftOrderId;
  const table = current.tables.find((t) => t.id === draft.tableId && !t.archived);
  if (!table) throw new Error('الطاولة غير متاحة / Table unavailable');
  const order = current.orders.find((o) => o.id === id);
  if (order && (order.orderType !== 'table' || order.tableId !== table.id || order.status !== 'open')) {
    throw new Error('تغيّر الطلب. راجع الطاولة أولاً / Order changed. Check the table first');
  }
  if (!order && draft.orderId) throw new Error('تعذّر التحقق من الطلب الحالي / Unable to verify the current order');
  if (!order && current.orders.some((o) => o.orderType === 'table' && o.tableId === table.id && o.status === 'open')) {
    throw new Error('فُتح طلب للطاولة من جهاز آخر. راجع الطاولة أولاً / Another device opened an order. Check the table first');
  }
  let queued = false;
  async function write(op: DraftInput, stableId: string) {
    const result = await submit(op, stableId, draft.ownerId);
    if (result === 'unchanged') throw new Error('لم يتأكد التثبيت. أعد المحاولة / Save not confirmed. Please retry');
    queued ||= result === 'queued';
  }
  if (!order) await write({ kind: 'order_open', id, orderType: 'table', tableId: table.id, openedByName: authorName }, id);
  for (const line of draft.lines) {
    // If a retry already sees this exact line, there is no need to post it again.
    const existing = current.items.find((i) => i.id === line.id);
    if (existing) {
      if (existing.orderId !== id || existing.status !== 'active') throw new Error('تغيّر صنف في الطلب / An order line changed');
      continue;
    }
    await write({ ...line, kind: 'item_add', orderId: id, addedByName: authorName }, line.id);
  }
  return queued ? 'queued' : 'done';
}
