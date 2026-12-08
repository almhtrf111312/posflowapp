// Stubs for invoice-realtime.test.ts: everything around the REAL invoices-cloud and the REAL use-realtime-sync table list.
// The "server" holds globalThis.__rows (invoice rows); each read is counted in __reads and can be held open with __hold
// (a promise the read waits for) to model a fetch that is still running when the realtime signal arrives.
type Row = Record<string, unknown>;
type G = { __rows: Row[]; __reads: number; __hold?: Promise<void>; __events: { name: string; payload: unknown }[] };
const g = globalThis as unknown as G;
g.__rows = []; g.__reads = 0; g.__events = [];

// ../supabase-store
export const getCurrentUserId = () => 'owner-1';
export const setCurrentUserId = () => {};
export const isCashierUser = async () => false;
export const getOwnerIdForInsert = async () => 'owner-1';
export const fetchFromSupabase = async () => {
  g.__reads++;
  const snapshot = g.__rows.map(r => ({ ...r }));
  if (g.__hold) await g.__hold;
  return snapshot;
};
export const insertToSupabase = async () => null;
export const updateInSupabase = async () => false;
export const deleteFromSupabase = async () => false;
// @/integrations/supabase/client: invoice_items come back empty (a list read only needs the invoice rows here)
const itemsChain = { select: () => itemsChain, in: () => itemsChain, order: () => itemsChain, range: async () => ({ data: [], error: null }) };
export const supabase = {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'owner-1' } } } }) },
  rpc: async () => ({ data: null, error: null }),
  from: () => itemsChain,
  channel: () => ({ on() { return this; }, subscribe() { return this; } }),
  removeChannel: () => {},
};
// ../events
export const emitEvent = (name: string, payload?: unknown) => { g.__events.push({ name, payload }); };
export const EVENTS = new Proxy({}, { get: (_t, p) => String(p) });
// @/hooks/use-network-status, ../demo-data, ../subscription-lock, ../cancellation-registry
export const isLocalDataMode = () => false;
export const isAppOffline = () => false;
export const isGuestDemoMode = () => false;
export const isLocalOnlyMode = () => false;
export const isOperationCancelled = () => false;
// ../sync-queue
export const getPendingOperations = () => [];
export const addToQueue = () => 'q-1';
// ../utils, ../money-engine, ../currencies
const r = (n: number) => Math.round(n * 1e8) / 1e8;
export const roundCurrency = r;
export const round8 = r;
export const addCurrency = (a: number, b: number) => r(a + b);
export const subtractCurrency = (a: number, b: number) => r(a - b);
export const roundForCurrency = (n: number) => r(n);
export const fromUsd = (n: number, _c: string, rate: number) => r(n * rate);
export const resolveHistoricalCurrency = (x: { currency?: string; exchangeRate?: number }) => ({ code: x.currency || 'USD', symbol: '$', rate: x.exchangeRate || 1 });
// ../local-auto-backup, ../activity-log
export const triggerAutoBackup = () => {};
export const logActivity = async () => {};
export const diffFields = () => ({});
// use-realtime-sync: ./auth-context, @/lib/store-settings-sync
export const useAuth = () => ({ user: null });
export const pullStoreSettingsWithGuard = async () => {};
