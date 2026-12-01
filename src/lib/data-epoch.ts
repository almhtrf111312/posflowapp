// Store "data number" (stores.data_epoch, owner decision 2026-12-01). A data reset increases it on the server. A device
// that still holds an older number has data from before the reset: it wipes its local copy (unsent operations too, they
// belong to deleted data), keeps the backup files, and signs out. Checked at app start and before the sync queue sends.
import { supabase } from '@/integrations/supabase/client';
import { getKnownTenantId, getCurrentUserId } from './supabase-store';

// Not a posflow_ key on purpose: clearLocalStorageData() keeps it.
const KEY_PREFIX = 'hp_data_epoch_';

const keyFor = (): string | null => {
  const owner = getKnownTenantId() || getCurrentUserId();
  return owner ? KEY_PREFIX + owner : null;
};

const fetchServerEpoch = async (): Promise<number | null> => {
  try {
    const { data, error } = await supabase.rpc('get_store_data_epoch' as never);
    if (error) return null;
    const n = Number(data);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
};

/** Store the current number (after this device's own reset, or the first check). */
export const rememberDataEpoch = async (epoch?: number): Promise<void> => {
  const key = keyFor();
  if (!key) return;
  const value = typeof epoch === 'number' ? epoch : await fetchServerEpoch();
  if (value === null) return;
  try { localStorage.setItem(key, String(value)); } catch { /* ignore */ }
};

let checking = false;
/**
 * true = this device's data is from before a reset and was wiped (the caller must stop; the app goes to login).
 * Offline or unknown = false (never blocks work).
 */
export const enforceDataEpoch = async (): Promise<boolean> => {
  if (checking) return false;
  checking = true;
  try {
    const key = keyFor();
    if (!key) return false;
    const server = await fetchServerEpoch();
    if (server === null) return false;
    let local: number | null = null;
    try { const v = localStorage.getItem(key); local = v === null ? null : Number(v); } catch { /* ignore */ }
    if (local === null || !Number.isFinite(local)) {
      try { localStorage.setItem(key, String(server)); } catch { /* ignore */ }
      return false;
    }
    if (server <= local) return false;

    const { clearLocalStorageData, clearIndexedDBData } = await import('./clear-demo-data');
    clearLocalStorageData(true);
    await clearIndexedDBData();
    try { localStorage.setItem(key, String(server)); } catch { /* ignore */ }
    try { await supabase.auth.signOut(); } catch { /* ignore */ }
    if (typeof window !== 'undefined') window.location.hash = '#/login';
    return true;
  } finally {
    checking = false;
  }
};
