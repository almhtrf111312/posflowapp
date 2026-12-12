// Stubs for offline-adds.test.ts. The server either never answers ('hang') or answers at once ('ok'), switched by
// globalThis.__net. Every write that reaches the "server" and every queued operation is recorded.
type Op = { id: string; type: string; data: Record<string, unknown>; timestamp: string };
type G = { __net: 'hang' | 'ok'; __server: { kind: string; table: string; payload: unknown }[]; __queue: Op[]; __toasts: string[]; __rpcError?: string; __writeError?: { code: string; message: string } | null };
const g = globalThis as unknown as G;
g.__net = 'hang'; g.__server = []; g.__queue = []; g.__toasts = [];
const never = <T,>() => new Promise<T>(() => {});
const answer = <T,>(v: T): Promise<T> => (g.__net === 'hang' ? never<T>() : Promise.resolve(v));

// ../supabase-store
export async function fetchFromSupabase<T>(): Promise<T[]> { return answer<T[]>([]); }
export async function insertToSupabase<T>(table: string, data: Record<string, unknown>): Promise<T | null> {
  if (g.__net === 'hang') return never<T | null>();
  g.__server.push({ kind: 'insert', table, payload: data });
  return { ...data, user_id: 'owner', created_at: new Date().toISOString(), updated_at: new Date().toISOString() } as unknown as T;
}
export async function updateInSupabase() { return true; }
export async function deleteFromSupabase() { return true; }
export const getCurrentUserId = () => 'user-1';
export const isCashierUser = async () => false;
export const getOwnerIdForInsert = async () => 'owner-1';
export const filterTablePayload = (_t: string, d: Record<string, unknown>) => ({ ...d });
// ../sync-queue
export const addToQueue = (type: string, data: Record<string, unknown>) => {
  const op = { id: `op${g.__queue.length}`, type, data, timestamp: new Date().toISOString() }; g.__queue.push(op); return op;
};
export const addToQueueIfNotExists = addToQueue;
export const getPendingOperations = () => g.__queue;
// ../events
export const emitEvent = () => {};
export const EVENTS = new Proxy({}, { get: (_t, k) => String(k) });
// @/lib/subscription-lock
export const isLocalOnlyMode = () => false;
// @/lib/sonner-bridge
export const toast = { error: (m: string) => { g.__toasts.push(m); }, success: () => {}, info: () => {}, warning: () => {} };
// ../money-engine, ../utils, ../partner-fx
export const assertCurrencyUsable = () => {};
export const round8 = (n: number) => Math.round(n * 1e8) / 1e8;
export const capitalOriginalRate = () => 1;
export const capitalUsdFromForeign = (n: number) => n;
export const capitalWithdrawalRate = () => ({ rate: 1, source: 'original' as const });
// ../recurring-expenses-store
export const recurringIntervals = [{ value: 7, interval: 'weekly' }, { value: 30, interval: 'monthly' }];
// ./cashbox-cloud, ./products-cloud, ./purchase-invoices-cloud, ../cashbox-store (purchase replay)
export const writeShiftTransactionRow = async () => true;
export const invalidateProductsCache = () => {};
export const invalidatePurchaseInvoicesCache = () => {};
export const finalizePurchaseInvoiceCloud = async (id: string, items?: unknown[]) => { g.__server.push({ kind: 'finalize', table: 'purchase_invoices', payload: { id, items } }); return true; };
export const addWithdrawalFromShift = () => {};
export const getActiveShift = () => null;
// ./pos-sale-atomic (the processor only needs the posting-time rule)
export const saleAtForPosting = (s: string | null | undefined, now: number = Date.now()) => { if (!s) return null; const t = Date.parse(s); return Number.isFinite(t) && now - t > 120000 ? new Date(t).toISOString() : null; };
export const extractErrorMessage = (e: unknown) => String((e as { message?: string } | null)?.message || e || '');
// @/integrations/supabase/client: a query builder that records the final write and answers per __net
function builder(table: string) {
  let write: { kind: string; payload: unknown; options?: unknown } | null = null;
  let one = false;
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'range', 'limit', 'in', 'match']) b[m] = () => b;
  for (const m of ['single', 'maybeSingle']) b[m] = () => { one = true; return b; };
  for (const k of ['insert', 'upsert', 'update', 'delete']) b[k] = (payload: unknown, options?: unknown) => { write = { kind: k, payload, options }; return b; };
  b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
    if (g.__net === 'hang') return never();
    if (write) g.__server.push({ kind: write.kind, table, payload: write.payload });
    if (write && g.__writeError) return Promise.resolve({ data: null, error: g.__writeError }).then(res, rej); // a server rule refused the write
    const p = (write?.payload ?? {}) as Record<string, unknown>;
    const data = write ? { ...p, created_at: new Date().toISOString() } : (one ? null : []); // a single-row read finds nothing
    return Promise.resolve({ data, count: Array.isArray(data) ? data.length : null, error: null }).then(res, rej);
  };
  return b;
}
export const supabase = {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }), getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
  from: (table: string) => builder(table),
  rpc: (fn: string, args: unknown) => {
    if (g.__net === 'hang') return never();
    g.__server.push({ kind: 'rpc', table: fn, payload: args });
    if (g.__rpcError) return Promise.resolve({ data: null, error: { message: String(g.__rpcError) } });
    if (fn === 'process_maintenance_invoice_atomic') return Promise.resolve({ data: { success: true, invoice_number: 'srv-m-1' }, error: null });
    return Promise.resolve({ data: 'srv-supplier-1', error: null });
  },
};
