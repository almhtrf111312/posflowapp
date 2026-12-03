// Live Update FLOW guard (W-8). Runs the REAL src/lib/live-update.ts (throttle, jitter, channels, offline, no-session,
// bad signature, staged bundle, apply-now, native-rollback aftermath, periodic/login triggers) with the native plugin,
// Supabase and network boundaries stubbed (live-update-logic/stubs.ts). Signature MATHS is covered separately by
// live-update-signature.test.ts. Vite-only modules cannot load under plain tsx, so this runner uses a throw-away Vite
// SSR server with aliases to the stubs. Also guards the rollback-timeout config (plugin minimum for a pending bundle).
import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'live-update-logic/stubs.ts');

async function run() {
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: '@capacitor/core', replacement: STUBS },
      { find: '@capacitor/app', replacement: STUBS },
      { find: '@capgo/capacitor-updater', replacement: STUBS },
      { find: '@noble/ed25519', replacement: STUBS },
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@/hooks/use-network-status', replacement: STUBS },
      { find: '@/lib/security-tamper', replacement: STUBS },
      { find: '@/lib/device-fingerprint', replacement: STUBS },
      { find: '@/hooks/use-smart-toast', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  let failed = 0, passed = 0;
  try {
    await server.ssrLoadModule(path.join(HERE, 'live-update-logic/scenarios.ts'));
    const r = (globalThis as unknown as { __luResult?: { pass: number; fail: number } }).__luResult;
    passed = r?.pass ?? 0; failed = (r?.fail ?? 1);
  } catch (e) {
    failed++; console.log('FAIL scenarios crashed:', e);
  }
  // Config guard: the plugin enforces max(appReadyTimeout, 30 s) for a pending bundle, so the config must not claim less.
  const cfg = JSON.parse(readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8')).plugins?.CapacitorUpdater ?? {};
  const cfgOk = cfg.autoUpdate === false && cfg.resetWhenUpdate === true && cfg.appReadyTimeout >= 30000 && cfg.updateUrl === '' && cfg.statsUrl === '' && cfg.channelUrl === '';
  if (cfgOk) passed++; else { failed++; console.log('FAIL CONFIG CapacitorUpdater must be manual, reset on APK update, blank urls, appReadyTimeout >= 30000:', JSON.stringify(cfg)); }
  await server.close();
  console.log(`${failed ? 'FAIL' : 'PASS'} live-update-logic: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void run();
