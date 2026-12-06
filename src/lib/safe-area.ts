import { Capacitor } from '@capacitor/core';

/**
 * يثبّت ارتفاع شريط حالة النظام (البطارية/الواي فاي) كمتغير CSS ثابت: --native-status-bar-height
 * بعض إصدارات WebView على أندرويد (edge-to-edge) تعيد env(safe-area-inset-top)=0 فتبدأ النوافذ خلف الشريط.
 * القيمة تُقاس مرة واحدة عند الإقلاع فلا تتغير لاحقاً (فلا يتحرك أي زر ثابت).
 */
const FALLBACK_ANDROID_STATUS_BAR_PX = 28;

const OVERRIDE_KEY = 'posflow_safe_top_below_bar';
let lastOffset: number | null = null;

/** For diagnostics: the last measured distance (CSS px) between the screen top and the WebView top, and the active override. */
export function getSafeAreaDebug(): string {
  let stored = '-';
  try { stored = localStorage.getItem(OVERRIDE_KEY) ?? '-'; } catch { /* ignore */ }
  return `webviewOffset=${lastOffset === null ? '-' : Math.round(lastOffset * 10) / 10} belowBar=${stored}`;
}

/**
 * Some Android devices place the WebView BELOW the status bar (env(safe-area-inset-top)=0 and the system bar is opaque) while the
 * boot-time measurement/fallback still reserved the bar's height again → content, menus and dialogs sat one bar too low (owner
 * diagnostics 2026-12-06: env=0, native=40px, system bar drawn outside the page). The true distance between the screen top and the
 * page top is screenY − clientY of any touch. Only a clear match (≈ the bar's height) removes the reserved space; any other
 * reading leaves the previous behaviour untouched.
 */
function watchWebViewOffset(): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  const root = document.documentElement;
  const apply = (below: boolean) => {
    if (below) root.style.setProperty('--app-safe-top', '0px');
    else root.style.removeProperty('--app-safe-top');
  };
  try { if (localStorage.getItem(OVERRIDE_KEY) === '1') apply(true); } catch { /* ignore */ }
  let samples = 0;
  const onDown = (e: PointerEvent) => {
    const bar = parseFloat(getComputedStyle(root).getPropertyValue('--native-status-bar-height')) || 0;
    const off = e.screenY - e.clientY;
    if (!(bar > 0) || !Number.isFinite(off)) return;
    lastOffset = off;
    const below = off >= bar * 0.75 && off <= bar + 8;
    const edgeToEdge = off >= -2 && off <= bar * 0.25;
    if (below) { apply(true); try { localStorage.setItem(OVERRIDE_KEY, '1'); } catch { /* ignore */ } }
    else if (edgeToEdge) { apply(false); try { localStorage.setItem(OVERRIDE_KEY, '0'); } catch { /* ignore */ } }
    if (++samples >= 3) window.removeEventListener('pointerdown', onDown, true);
  };
  window.addEventListener('pointerdown', onDown, { capture: true, passive: true });
}

export function initSafeArea(): void {
  if (typeof document === 'undefined') return;
  try {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding-top:env(safe-area-inset-top,0px)';
    document.body.appendChild(probe);
    const envTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    probe.remove();

    let top = envTop;
    if (top < 1 && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      top = FALLBACK_ANDROID_STATUS_BAR_PX;
    }
    document.documentElement.style.setProperty('--native-status-bar-height', `${Math.round(top)}px`);
    watchWebViewOffset();
  } catch {
    /* ignore */
  }
}
