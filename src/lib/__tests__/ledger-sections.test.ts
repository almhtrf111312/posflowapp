// Review of 1.5.307 (Gemini B): the profit ledger's optional sections (partial refunds, inventory adjustments, refund stock
// movements, profit snapshots). A failed read keeps the previous saved copy of the same user and marks it stale (was: an
// empty list overwrote the cache, so one failed read dropped every partial refund from the reports). Runs the REAL
// src/lib/cloud/profit-ledger-cloud.ts in a throw-away Vite SSR server with Supabase, network mode and the current user
// stubbed (ledger-sections/stubs.ts), like live-update-logic.test.ts.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'ledger-sections/stubs.ts');

async function run() {
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@/lib/subscription-lock', replacement: STUBS },
      { find: '@/hooks/use-network-status', replacement: STUBS },
      { find: /^\.\.\/supabase-store$/, replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  let failed = 0, passed = 0;
  try {
    (globalThis as unknown as { __ledgerModule: string }).__ledgerModule = process.env.LEDGER_MODULE || path.join(ROOT, 'src/lib/cloud/profit-ledger-cloud.ts');
    await server.ssrLoadModule(path.join(HERE, 'ledger-sections/scenarios.ts'));
    const r = (globalThis as unknown as { __ledgerResult?: { pass: number; fail: number } }).__ledgerResult;
    passed = r?.pass ?? 0; failed = r?.fail ?? 1;
  } catch (e) {
    failed++; console.log('FAIL scenarios crashed:', e);
  }
  await server.close();
  console.log(`${failed ? 'FAIL' : 'PASS'} ledger-sections: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void run();
