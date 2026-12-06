// Status-bar padding rule (owner video 2026-12-06: an empty band under the Android status bar). Runs the REAL
// src/lib/safe-area.ts helpers: on Android WebView < 140 Capacitor 8 already pads the WebView, so the app adds nothing.
import { nativePadsStatusBar, chromeMajorVersion, WEBVIEW_DRAWS_UNDER_STATUS_BAR_FROM } from '../safe-area';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };
const ua = (v: number) => `Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${v}.0.5672.136 Mobile Safari/537.36`;

ok('cut-off matches Capacitor SystemBars (140)', WEBVIEW_DRAWS_UNDER_STATUS_BAR_FROM === 140);
ok('reads the WebView major version', chromeMajorVersion(ua(113)) === 113 && chromeMajorVersion('Firefox') === null);
ok('Android WebView 113 (emulator in the report): native pads, app adds none', nativePadsStatusBar(true, ua(113)) === true);
ok('Android WebView 139: native pads', nativePadsStatusBar(true, ua(139)) === true);
ok('Android WebView 140: page draws under the bar, app pads', nativePadsStatusBar(true, ua(140)) === false);
ok('Android WebView 146: app pads', nativePadsStatusBar(true, ua(146)) === false);
ok('web / desktop: unchanged', nativePadsStatusBar(false, ua(113)) === false);
ok('unknown user agent: unchanged (old behaviour)', nativePadsStatusBar(true, 'SomeBrowser/1.0') === false);

console.log(`safe-area: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
