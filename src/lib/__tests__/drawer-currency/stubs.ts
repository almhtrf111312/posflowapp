// Stubs for drawer-currency.test.ts: everything around the REAL sync-queue, cashbox-store, cashbox-cloud and
// sync-operation-processor. The "server" records every RPC; globalThis.__rpcError makes it refuse (a Postgres error),
// globalThis.__rpcDown makes the request never reach it (a fetch failure); globalThis.__offline is the device's offline flag.
type G = { __offline: boolean; __rpc: { fn: string; args: Record<string, unknown> }[]; __rpcError?: string; __rpcDown?: boolean };
const g = globalThis as unknown as G;
g.__offline = false; g.__rpc = [];

// ./secure-storage (the queue's storage), kept in memory
const box = new Map<string, string>();
const k = (key: string, o?: { namespace?: string }) => `${o?.namespace || 'hp_sec'}:${key}`;
export const secureSet = (key: string, data: unknown, o?: { namespace?: string }) => { box.set(k(key, o), JSON.stringify(data)); return true; };
export const secureGet = <T,>(key: string, o?: { namespace?: string }): T | null => { const v = box.get(k(key, o)); return v ? JSON.parse(v) as T : null; };
export const secureRemove = (key: string, o?: { namespace?: string }) => { box.delete(k(key, o)); };
// ./events
export const emitEvent = () => {};
export const EVENTS = new Proxy({}, { get: (_t, p) => String(p) });
// ./sync-history
export const addToHistory = () => {};
export const updateHistoryStatus = () => {};
export const logDirectSync = () => {};
// ./demo-data, ./subscription-lock, ./cancellation-registry, ./data-epoch
export const isGuestDemoMode = () => false;
export const isCloudWriteBlocked = () => false;
export const isLocalOnlyMode = () => false;
export const isOperationCancelled = () => false;
export const enforceDataEpoch = async () => false;
// ./supabase-store
export const getCurrentUserId = () => 'user-1';
export const setCurrentUserId = () => {};
export const getKnownTenantId = () => 'tenant-1';
export const getOwnerIdForInsert = async () => 'tenant-1';
export const filterTablePayload = (_t: string, d: Record<string, unknown>) => ({ ...d });
// @/hooks/user-role-context, @/hooks/use-network-status, @/hooks/use-smart-toast, ./partners-cloud
export const getCachedRole = () => 'admin';
export const isLocalDataMode = () => g.__offline;
export const isAppOffline = () => g.__offline;
export const showSmartToast = () => {};
export const invalidatePartnersCache = () => {};
// @/integrations/supabase/client
export const supabase = {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
  rpc: async (fn: string, args: Record<string, unknown>) => {
    if (g.__rpcDown) throw new TypeError('Failed to fetch');
    g.__rpc.push({ fn, args });
    if (g.__rpcError) return { data: null, error: { message: g.__rpcError, code: 'P0001' } };
    return { data: null, error: null };
  },
  from: () => { throw new Error('no direct table access in this test'); },
};
