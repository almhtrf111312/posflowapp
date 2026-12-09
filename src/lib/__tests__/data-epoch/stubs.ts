// Stubs for data-epoch.test.ts: the server (epoch RPC, sign-out counter), the session ids and the local wipe.
type G = { __epoch: number | null; __signOuts: number; __uid: string | null; __wipes: number };
const g = globalThis as unknown as G;

export const supabase = {
  rpc: async (fn: string) => {
    if (fn !== 'get_store_data_epoch') return { data: null, error: { message: 'unexpected rpc ' + fn } };
    return g.__epoch === null ? { data: null, error: { message: 'offline' } } : { data: g.__epoch, error: null };
  },
  auth: { signOut: async () => { g.__signOuts++; return { error: null }; } },
};

export const getCurrentUserId = (): string | null => g.__uid;
export const getKnownTenantId = (): string | null => g.__uid;

// Same key rules as clear-demo-data.clearLocalStorageData(true): Supabase auth (sb-*) and hp_* survive, posflow_* go.
export const clearLocalStorageData = (): void => {
  g.__wipes++;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) keys.push(k); }
  keys.filter((k) => k.startsWith('posflow_') && k !== 'posflow_session_cache').forEach((k) => localStorage.removeItem(k));
};
export const clearIndexedDBData = async (): Promise<void> => {};
