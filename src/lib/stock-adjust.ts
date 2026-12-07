// W-3 (owner 2026-12-07, migration 20261207070000): a manual stock change (product edit, quick restock, archived
// restore, stock count) goes through adjust_stock_atomic with an operation id; the app no longer writes
// products.quantity directly (the server refuses it). Pure helpers shared by products-cloud and the offline queue.

export interface StockChange {
  /** One id per user action, reused by every retry: the server applies it once. */
  operationId: string;
  /** The quantity the user typed. */
  quantity: number;
  /** The quantity the user saw when typing; the server applies the difference to the current stock (a sale made in
   *  between is kept). Null = set the quantity as typed (legacy queue items). */
  seen: number | null;
  source?: string;
}

/** Splits a products update into the plain fields and the stock change (if the quantity is part of it). */
export function splitStockUpdate(
  updates: Record<string, unknown>, seen: number | null | undefined, newOperationId: () => string, source = 'manual_adjustment',
): { rest: Record<string, unknown>; stock: StockChange | null } {
  const { quantity, ...rest } = updates;
  if (quantity === undefined || quantity === null || quantity === '') return { rest, stock: null };
  const q = Number(quantity);
  if (!Number.isFinite(q)) return { rest, stock: null };
  const s = seen === undefined || seen === null || !Number.isFinite(Number(seen)) ? null : Number(seen);
  // nothing to change when the user kept the quantity they saw
  if (s !== null && Math.abs(q - s) < 1e-9) return { rest, stock: null };
  return { rest, stock: { operationId: newOperationId(), quantity: q, seen: s, source } };
}

/** Queue replay: a new item carries `stock`; an item queued by an older version carries updates.quantity (set as typed,
 *  keyed by the queue operation id so a retry is applied once). */
export function stockChangeFromQueue(
  data: { updates?: Record<string, unknown>; stock?: StockChange | null }, queueOperationId: string,
): { rest: Record<string, unknown>; stock: StockChange | null } {
  const updates = { ...(data.updates || {}) };
  if (data.stock && typeof data.stock === 'object' && data.stock.operationId) {
    delete updates.quantity;
    return { rest: updates, stock: data.stock };
  }
  return splitStockUpdate(updates, null, () => `queue:${queueOperationId}`);
}
