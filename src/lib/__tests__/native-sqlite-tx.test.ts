// Review of 1.5.307 (device logcat): the native SQLite mirror of a POS sale. The Capacitor SQLite plugin wraps every
// execute()/run() in its own transaction by default, so the manual BEGIN/COMMIT/ROLLBACK the bridge sent through them failed
// with «no current transaction» and the invoice, its lines and the stock deduction were not one unit. Now ONE executeSet
// transaction (all or nothing) and a failure returns false without throwing. Also: the schema upgrade adds a column only
// when it is missing. Runs the REAL modules in a throw-away Vite SSR server with ./native-sqlite stubbed.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'native-sqlite-tx/stubs.ts');

async function run() {
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^\.\/native-sqlite$/, replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  let failed = 0, passed = 0;
  try {
    const g = globalThis as unknown as Record<string, string>;
    g.__bridgeModule = process.env.BRIDGE_MODULE || path.join(ROOT, 'src/lib/db/sales-storage-bridge.ts');
    g.__schemaModule = process.env.SCHEMA_MODULE || path.join(ROOT, 'src/lib/db/schema.ts');
    g.__stubModule = STUBS;
    await server.ssrLoadModule(path.join(HERE, 'native-sqlite-tx/scenarios.ts'));
    const r = (globalThis as unknown as { __sqlResult?: { pass: number; fail: number } }).__sqlResult;
    passed = r?.pass ?? 0; failed = r?.fail ?? 1;
  } catch (e) {
    failed++; console.log('FAIL scenarios crashed:', e);
  }
  await server.close();
  console.log(`${failed ? 'FAIL' : 'PASS'} native-sqlite-tx: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void run();
