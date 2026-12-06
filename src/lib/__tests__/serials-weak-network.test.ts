// Weak-network guard for the POS sale buttons (owner report 2026-12-06: on a weak connection or a VPN with unreachable DNS,
// «نقدي / دفع رقمي / بيع مؤجل» did nothing until the internet was switched off). Every sale button first awaits
// loadTrackedProducts (serial check), and the serial picker awaits loadInStockSerials. Runs the REAL src/lib/serials-store.ts
// against a Supabase stub that never answers while navigator.onLine stays true, and checks both return the device cache in
// time. Vite SSR with an alias, like live-update-logic.test.ts.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'serials-weak-network/stubs.ts');

let passed = 0, failed = 0;
const ok = (name: string, cond: boolean, extra = '') => {
  if (cond) { passed++; console.log(`PASS ${name}`); } else { failed++; console.log(`FAIL ${name} ${extra}`); }
};

async function run() {
  const store = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  try {
    const s = await server.ssrLoadModule('/src/lib/serials-store.ts');
    const P1 = '11111111-1111-4111-8111-111111111111', P2 = '22222222-2222-4222-8222-222222222222';
    store.set('posflow_serial_cache_v1', JSON.stringify({ tracked: { [P1]: true }, inStock: { [P1]: ['IMEI-A', 'IMEI-B'] }, at: 1 }));
    const limit = s.SERIAL_LOOKUP_TIMEOUT_MS as number;
    ok('lookup cap is short enough for a tap (<= 2 s)', typeof limit === 'number' && limit > 0 && limit <= 2000, String(limit));

    let t = Date.now();
    const tracked = await s.loadTrackedProducts([P1, P2]);
    let ms = Date.now() - t;
    ok('hung network: loadTrackedProducts returns (does not wait forever)', ms < limit + 700, `${ms}ms`);
    ok('hung network: tracked flags come from the device cache', tracked[P1] === true && !tracked[P2], JSON.stringify(tracked));

    t = Date.now();
    const serials = await s.loadInStockSerials(P1);
    ms = Date.now() - t;
    ok('hung network: loadInStockSerials returns in time', ms < limit + 700, `${ms}ms`);
    ok('hung network: serials come from the device cache', JSON.stringify(serials) === JSON.stringify(['IMEI-A', 'IMEI-B']), JSON.stringify(serials));

    (globalThis as unknown as { __serialNet: string; __serialRows: unknown[] }).__serialNet = 'ok';
    (globalThis as unknown as { __serialRows: unknown[] }).__serialRows = [{ id: P1, track_serials: true }, { id: P2, track_serials: true }];
    t = Date.now();
    const fresh = await s.loadTrackedProducts([P1, P2]);
    ok('good network: the server answer is used and cached', fresh[P1] === true && fresh[P2] === true && Date.now() - t < 500, JSON.stringify(fresh));
    const cached = JSON.parse(store.get('posflow_serial_cache_v1') || '{}');
    ok('good network: cache keeps the new flag', cached.tracked?.[P2] === true);
  } finally {
    await server.close();
  }
  console.log(`serials-weak-network: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
  process.exit(0);
}
run().catch(e => { console.error('FAIL', e); process.exit(1); });
