// Android Back button / back swipe (owner 2026-12-08: «النوافذ المنبثقة ... لا تغلق بزر الرجوع ... خلي يكون في زر للرجوع»).
// One app-wide order, used by the single native backButton listener (ExitConfirmDialog):
//   1. an open Radix layer (dialog, sheet, alert, dropdown menu, select list, popover) -> close the TOP one, like Escape;
//   2. a screen that handles Back itself (registerBackHandler: a full-screen custom page, the mobile side menu) -> its handler;
//   3. otherwise the normal navigation / exit confirmation.
// Pure DOM + a small stack; no Capacitor import here (the caller owns the native listener).

/** Radix layers that close on Escape. A custom full-screen dialog has no data-state and registers a handler instead. */
export const OPEN_OVERLAY_SELECTOR = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
].join(', ');

export function hasOpenOverlay(): boolean {
  return typeof document !== 'undefined' && !!document.querySelector(OPEN_OVERLAY_SELECTOR);
}

/** Closes the top Radix layer exactly as the Escape key does (a confirmation inside a sheet closes first, then the sheet).
 *  A dialog that blocks Escape on purpose (onEscapeKeyDown preventDefault) stays open. Returns false when nothing is open. */
export function closeTopOverlay(): boolean {
  if (!hasOpenOverlay()) return false;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

const handlers: Array<() => void> = [];

/** A screen that is not a Radix layer handles Back itself while it is shown; the latest registered one runs first. */
export function registerBackHandler(handler: () => void): () => void {
  handlers.push(handler);
  return () => {
    const i = handlers.lastIndexOf(handler);
    if (i !== -1) handlers.splice(i, 1);
  };
}

/** Runs the Back order above. Returns true when Back was used here (the caller must not navigate or exit). */
export function handleAppBack(): boolean {
  if (closeTopOverlay()) return true;
  const top = handlers[handlers.length - 1];
  if (top) {
    try { top(); } catch (err) { console.warn('[BackButton] handler failed:', err); }
    return true;
  }
  return false;
}
