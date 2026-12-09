// Production-code test, KD-08 change (owner request 2026-12-10): a device whose store was reset on ANOTHER device
// (stores.data_epoch raised) used to wipe and SIGN OUT. The check runs 4 s after start, i.e. right after a fresh login,
// so the user was thrown back to the login screen with no message and had to sign in twice (server logs 2026-12-09
// 18:06:34 and 22:56:42: get_store_data_epoch, then /auth/v1/logout 150 ms later). Now, on the REAL data-epoch module:
//  A. stale device: local data wiped (unsent queue too), the Supabase session kept, NO sign-out, the new number stored,
//     the setup flag kept (no wizard), one reload to '#/', one notice after it.
//  B. same number: nothing wiped, no reload.   C. first check (no number yet): stores it, nothing wiped.
//  D. the new number cannot be saved: wiped but NO reload (no wipe/reload loop).   E. offline: nothing happens.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'data-epoch/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const eq = (n: string, a: unknown, e: unknown) => ok(n, a === e, `expected ${String(e)} got ${String(a)}`);

type G = { __epoch: number | null; __signOuts: number; __uid: string | null; __wipes: number };
const g = globalThis as unknown as G;
const makeStorage = (failKey?: () => string | null): Storage & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { if (failKey && failKey() === k) throw new Error('quota'); map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); }, clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null, get length() { return map.size; },
  } as Storage & { map: Map<string, string> };
};
let failSetKey: string | null = null;
const ls = makeStorage(() => failSetKey);
const ss = makeStorage();
let reloads = 0;
const win = { location: { hash: '#/pos', reload: () => { reloads++; } } };
Object.assign(globalThis as Record<string, unknown>, { localStorage: ls, sessionStorage: ss, window: win });

const UID = 'owner-1';
const KEY = `hp_data_epoch_${UID}`;
const SB = 'sb-proj-auth-token';
const seed = (local: string | null) => {
  ls.map.clear(); ss.map.clear(); reloads = 0; g.__signOuts = 0; g.__wipes = 0; failSetKey = null; win.location.hash = '#/pos';
  ls.map.set(SB, JSON.stringify({ access_token: 't', user: { id: UID } }));
  ls.map.set('posflow_products_v1', '[{"id":"old"}]');
  ls.map.set('posflow_sync_pending_x', '[{"op":"sale"}]');
  ls.map.set(`posflow_setup_complete_${UID}`, 'true');
  if (local !== null) ls.map.set(KEY, local);
};

async function main() {
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^\.\/(supabase-store|clear-demo-data)$/, replacement: STUBS },
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  try {
    const m = await server.ssrLoadModule('/src/lib/data-epoch.ts');
    g.__uid = UID;

    // ---- A ----
    seed('2'); g.__epoch = 3;
    eq('A stale device: the check reports a wipe', await m.enforceDataEpoch(), true);
    eq('A NO sign-out (the session stays)', g.__signOuts, 0);
    ok('A Supabase session token kept', ls.map.has(SB));
    ok('A old local data wiped', !ls.map.has('posflow_products_v1'));
    ok('A unsent queue of deleted data wiped (KD-08 unchanged)', !ls.map.has('posflow_sync_pending_x'));
    eq('A new number stored', ls.map.get(KEY), '3');
    eq('A setup flag kept (no wizard after the reload)', ls.map.get(`posflow_setup_complete_${UID}`), 'true');
    eq('A one reload', reloads, 1);
    eq('A reload lands on the home route', win.location.hash, '#/');
    eq('A notice shown once after the reload', m.takeDataEpochNotice(), true);
    eq('A ...and only once', m.takeDataEpochNotice(), false);
    eq('A next check: nothing more (no loop)', await m.enforceDataEpoch(), false);
    eq('A ...no second reload', reloads, 1);

    // ---- B ----
    seed('3'); g.__epoch = 3;
    eq('B same number: no wipe', await m.enforceDataEpoch(), false);
    ok('B data untouched', ls.map.has('posflow_products_v1') && g.__wipes === 0);
    eq('B no reload', reloads, 0);

    // ---- C ----
    seed(null); g.__epoch = 3;
    eq('C first check: no wipe', await m.enforceDataEpoch(), false);
    eq('C number stored', ls.map.get(KEY), '3');
    ok('C data untouched', ls.map.has('posflow_products_v1') && g.__wipes === 0);

    // ---- D ----
    seed('1'); g.__epoch = 3; failSetKey = KEY;
    eq('D stale, number cannot be saved: wipe reported', await m.enforceDataEpoch(), true);
    eq('D no reload (would wipe again on every start)', reloads, 0);
    eq('D no sign-out', g.__signOuts, 0);

    // ---- E ----
    seed('1'); g.__epoch = null;
    eq('E offline: no wipe', await m.enforceDataEpoch(), false);
    ok('E data untouched', ls.map.has('posflow_products_v1') && g.__wipes === 0 && reloads === 0 && g.__signOuts === 0);
  } finally {
    await server.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
