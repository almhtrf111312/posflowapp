// Store "data number" (stores.data_epoch, owner decision 2026-12-01). A data reset increases it on the server. A device
// that still holds an older number has data from before the reset: it wipes its local copy (unsent operations too, they
// belong to deleted data), keeps the backup files, and reloads with fresh data. Checked at app start and before the sync
// queue sends.
// Owner request 2026-12-10: it no longer signs out. The sign-out hit right after a fresh login (the 4 s start-up check),
// so the user was thrown back to the login screen with no message and had to sign in twice. The session stays; the
// device reloads, says why, and fetches the store again from the cloud.
import { supabase } from '@/integrations/supabase/client';
import { getKnownTenantId, getCurrentUserId } from './supabase-store';
import { isSetupCompleteFor, markSetupComplete } from './setup-flag';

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

const EPOCH_NOTICE_KEY = 'hp_data_epoch_notice';

/** After the reload: tell the user once why the data was refreshed (true = the notice was pending). */
export const takeDataEpochNotice = (): boolean => {
  try {
    if (sessionStorage.getItem(EPOCH_NOTICE_KEY) !== '1') return false;
    sessionStorage.removeItem(EPOCH_NOTICE_KEY);
    return true;
  } catch {
    return false;
  }
};

let checking = false;
/**
 * true = this device's data is from before a reset and was wiped (the caller must stop; the app reloads, still signed in).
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

    // The wipe removes the per-user setup flag; keep it so the reload does not open the setup wizard for a set-up store.
    const uid = getCurrentUserId();
    const wasSetUp = uid ? isSetupCompleteFor(uid) : false;
    const { clearLocalStorageData, clearIndexedDBData } = await import('./clear-demo-data');
    clearLocalStorageData(true);
    await clearIndexedDBData();
    let stored = false;
    try { localStorage.setItem(key, String(server)); stored = localStorage.getItem(key) === String(server); } catch { /* ignore */ }
    if (wasSetUp) markSetupComplete(uid);
    if (typeof window !== 'undefined') {
      try { sessionStorage.setItem(EPOCH_NOTICE_KEY, '1'); } catch { /* ignore */ }
      // A reload only when the new number was saved; otherwise the next start would wipe and reload again.
      if (stored) {
        window.location.hash = '#/';
        window.location.reload();
      }
    }
    return true;
  } finally {
    checking = false;
  }
};
