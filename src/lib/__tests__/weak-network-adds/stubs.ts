// Stubs for weak-network-adds.test.ts. The server either never answers ('hang') or answers at once ('ok'),
// switched by globalThis.__net. Calls are recorded so the test can check what was written where.
type G = { __net: 'hang' | 'ok'; __inserted: Record<string, unknown>[]; __queued: { type: string; data: Record<string, unknown> }[] };
const g = globalThis as unknown as G;
g.__net = 'hang'; g.__inserted = []; g.__queued = [];
const never = <T,>() => new Promise<T>(() => {});

// ../supabase-store
export async function fetchFromSupabase<T>(): Promise<T[]> { return g.__net === 'hang' ? never<T[]>() : []; }
export async function insertToSupabase<T>(_t: string, data: Record<string, unknown>): Promise<T | null> {
  if (g.__net === 'hang') return never<T | null>();
  g.__inserted.push(data);
  return { ...data, user_id: 'owner', created_at: new Date().toISOString(), updated_at: new Date().toISOString() } as unknown as T;
}
export async function updateInSupabase() { return true; }
export async function deleteFromSupabase() { return true; }
export const getCurrentUserId = () => 'user-1';
// ../sync-queue
export const addToQueue = (type: string, data: Record<string, unknown>) => { g.__queued.push({ type, data }); return 'q'; };
export const getPendingOperations = () => g.__queued.map((q, i) => ({ id: `op${i}`, type: q.type, data: q.data, timestamp: new Date().toISOString() }));
// ../demo-data, ../local-auto-backup, ../events
export const isGuestDemoMode = () => false;
export const triggerAutoBackup = () => {};
export const emitEvent = () => {};
export const EVENTS = new Proxy({}, { get: (_t, k) => String(k) });
// @/integrations/supabase/client
export const supabase = { auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) } };
// @/lib/subscription-lock
export const isLocalOnlyMode = () => false;
