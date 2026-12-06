// Weak / fake network guard for "add" actions (owner 2026-12-06: after the sale buttons, also adding a customer, the
// barcode lookup and the other adds). Runs the REAL modules under a throw-away Vite SSR server:
//  A. use-network-status: "online" now means the APP'S SERVER answers. With a broken private DNS, 1.1.1.1 (reached by IP)
//     answered while the server did not, so the app stayed online and every save hung.
//  B. customers-cloud addCustomerCloud: when the server does not answer, the customer is saved on the device and queued
//     with the SAME client id that the online insert carries (replay upserts by id, so never two customers).
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'weak-network-adds/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const BACKEND = 'https://backend.example.test';

async function run() {
  process.env.VITE_SUPABASE_URL = BACKEND;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'anon-test';
  const store = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, key: () => null, length: 0 };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'node' }, configurable: true });
  if (!g.window) g.window = globalThis;

  let reachable: (url: string) => boolean = () => true;
  g.fetch = (url: string, init?: { signal?: AbortSignal }) => {
    if (reachable(String(url))) return Promise.resolve({ status: 200 });
    return new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
  };

  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^\.\.\/supabase-store$/, replacement: STUBS },
      { find: /^\.\.\/sync-queue$/, replacement: STUBS },
      { find: /^\.\.\/demo-data$/, replacement: STUBS },
      { find: /^\.\.\/local-auto-backup$/, replacement: STUBS },
      { find: /^\.\.\/events$/, replacement: STUBS },
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@/lib/subscription-lock', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  try {
    // ---- A. connectivity check ----
    const net = await server.ssrLoadModule('/src/hooks/use-network-status.tsx');
    reachable = (u) => !u.startsWith(BACKEND); // public hosts answer, the app's server does not (broken DNS / VPN)
    let t = Date.now();
    const fakeOnline = await net.checkRealInternetAccess(4000, { bypassCache: true });
    ok('server unreachable but 1.1.1.1 answers -> treated as OFFLINE', fakeOnline === false);
    ok('the check gives up in time (<= 5 s)', Date.now() - t <= 5000, `${Date.now() - t}ms`);
    reachable = (u) => u.startsWith(BACKEND);
    ok('server answers -> online', (await net.checkRealInternetAccess(4000, { bypassCache: true })) === true);
    reachable = () => true;

    t = Date.now();
    const raced = await net.raceNetwork(new Promise(() => {}), 300);
    ok('raceNetwork returns the timeout marker for a request that never answers', raced === net.NETWORK_TIMED_OUT && Date.now() - t < 1000);
    ok('raceNetwork passes a fast answer through', (await net.raceNetwork(Promise.resolve(7), 300)) === 7);

    // ---- B. add customer ----
    const st = globalThis as unknown as { __net: string; __inserted: Record<string, unknown>[]; __queued: { type: string; data: Record<string, unknown> }[] };
    const cust = await server.ssrLoadModule('/src/lib/cloud/customers-cloud.ts');
    st.__net = 'hang';
    t = Date.now();
    const c1 = await cust.addCustomerCloud({ name: 'عميل شبكة ضعيفة', phone: '0999' });
    const ms = Date.now() - t;
    ok('hung server: add customer returns (does not freeze)', !!c1 && ms < 10500, `${ms}ms`);
    ok('hung server: customer queued once as customer_create', st.__queued.filter(q => q.type === 'customer_create').length === 1);
    ok('hung server: queued id = returned id (replay upserts by this id)', st.__queued[0]?.data.id === c1?.id && /^[0-9a-f-]{36}$/i.test(String(c1?.id)));
    ok('hung server: customer is in the device list at once', (await cust.loadCustomersCloud()).some((c: { id: string }) => c.id === c1.id));
    const again = await cust.addCustomerCloud({ name: 'عميل شبكة ضعيفة', phone: '0999' });
    ok('same name again (still unsynced) is refused from the device list without waiting', again === null && st.__queued.length === 1);

    st.__net = 'ok';
    const c2 = await cust.addCustomerCloud({ name: 'عميل شبكة جيدة', phone: '0888' });
    ok('good server: inserted online with the client id, nothing queued', !!c2 && st.__inserted.length === 1 && st.__inserted[0].id === c2.id && st.__queued.length === 1);
  } finally {
    await server.close();
  }
  console.log(`weak-network-adds: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch(e => { console.error('FAIL', e); process.exit(1); });
