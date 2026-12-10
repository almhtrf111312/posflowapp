// Owner test 2026-12-10 (1.5.316): a restaurant item saved as «منتج جاهز» stayed without a kind on the server, so its stock
// was never counted by the sale (D-58). Cause: the products column list of the cloud write filter had no `item_kind`, so
// every insert/update (online and queue replay) dropped it. Runs the REAL src/lib/supabase-store.ts under a throw-away
// Vite SSR server (its client/role/network imports stubbed).
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'product-payload/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };

async function run() {
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^@\/(hooks\/user-role-context|hooks\/use-network-status|integrations\/supabase\/client)$/, replacement: STUBS },
      { find: /^\.\/toast-config$/, replacement: STUBS },
      { find: /^@\//, replacement: path.join(ROOT, 'src') + '/' },
    ] },
  });
  try {
    const store = await server.ssrLoadModule('/src/lib/supabase-store.ts') as { filterTablePayload: (t: string, d: Record<string, unknown>) => Record<string, unknown> };
    for (const kind of ['product', 'dish', 'ingredient']) {
      const out = store.filterTablePayload('products', { name: 'كولا', quantity: 100, item_kind: kind });
      ok(`products write keeps item_kind '${kind}' (insert and update use this filter)`, out.item_kind === kind, JSON.stringify(out));
    }
    ok('unknown columns are still dropped', !('bogus' in store.filterTablePayload('products', { bogus: 1, name: 'x' })));
  } finally {
    await server.close();
  }
  console.log(`\nPassed Cases: ${passed}`);
  console.log(`Failed Cases: ${failed}`);
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
