import { Capacitor } from '@capacitor/core';

/**
 * يثبّت ارتفاع شريط حالة النظام (البطارية/الواي فاي) كمتغير CSS ثابت: --native-status-bar-height
 * بعض إصدارات WebView على أندرويد (edge-to-edge) تعيد env(safe-area-inset-top)=0 فتبدأ النوافذ خلف الشريط.
 * القيمة تُقاس مرة واحدة عند الإقلاع فلا تتغير لاحقاً (فلا يتحرك أي زر ثابت).
 */
const FALLBACK_ANDROID_STATUS_BAR_PX = 28;

/** Capacitor 8 (SystemBars, insetsHandling "css") lets the page draw under the status bar only on Android WebView 140+
 *  (with viewport-fit=cover). On an older WebView it pads the WebView natively, so the page already starts below the bar,
 *  yet that WebView may still report env(safe-area-inset-top) > 0. Adding our own top padding there doubles the gap
 *  (owner video 2026-12-06: an empty band as tall as the status bar under it). Same cut-off as SystemBars.java. */
export const WEBVIEW_DRAWS_UNDER_STATUS_BAR_FROM = 140;

export function chromeMajorVersion(userAgent: string): number | null {
  const m = /Chrome\/(\d+)/.exec(userAgent || '');
  return m ? parseInt(m[1], 10) : null;
}

/** True when the native layer already keeps the WebView below the status bar (no web padding must be added). */
export function nativePadsStatusBar(isAndroidNative: boolean, userAgent: string): boolean {
  if (!isAndroidNative) return false;
  const major = chromeMajorVersion(userAgent);
  return major !== null && major < WEBVIEW_DRAWS_UNDER_STATUS_BAR_FROM;
}

export function initSafeArea(): void {
  if (typeof document === 'undefined') return;
  try {
    const isAndroidNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    if (nativePadsStatusBar(isAndroidNative, typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
      // Inline style wins over the :root rule in index.css, so env() is ignored too.
      document.documentElement.style.setProperty('--native-status-bar-height', '0px');
      document.documentElement.style.setProperty('--app-safe-top', '0px');
      return;
    }
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding-top:env(safe-area-inset-top,0px)';
    document.body.appendChild(probe);
    const envTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    probe.remove();

    let top = envTop;
    if (top < 1 && isAndroidNative) {
      top = FALLBACK_ANDROID_STATUS_BAR_PX;
    }
    document.documentElement.style.setProperty('--native-status-bar-height', `${Math.round(top)}px`);
  } catch {
    /* ignore */
  }
}
