import { useSyncExternalStore } from 'react';

/**
 * Quick-access menu on phones (Appearance → «قائمة الوصول السريع»): the bottom bar or the classic side menu.
 * Stored per device. Tablet/desktop always use the side menu. Default: bottom bar.
 */
export type QuickNavMode = 'bottom' | 'side';

const KEY = 'posflow_quick_nav_mode';
const EVENT = 'posflow:quick-nav-mode';

export function getQuickNavMode(): QuickNavMode {
  try {
    return localStorage.getItem(KEY) === 'side' ? 'side' : 'bottom';
  } catch {
    return 'bottom';
  }
}

export function setQuickNavMode(mode: QuickNavMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* storage may be unavailable */ }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

export function useQuickNavMode(): QuickNavMode {
  return useSyncExternalStore(subscribe, getQuickNavMode, () => 'bottom' as QuickNavMode);
}
