// Production-code test, Q-3 (owner request 2026-12-08 «الكيو 3»): a cashier's invoice reaches the owner's screen as soon as
// the server reports it (realtime), not after the 30-second invoices cache window.
//  A. REAL invoices-cloud (Vite SSR, server stubbed): inside the cache window a load serves the cache (no read);
//     after markInvoicesCacheStale() — what a realtime invoices change does — the next load reads the server at once and
//     the screens get the new invoice (INVOICES_UPDATED with it).
//  B. A realtime change while a read is still running (that read may have started before the sale was saved) is not
//     dropped: exactly one more read runs after it and the new invoice is shown.
//  C. REAL use-realtime-sync table list: an invoices change calls markInvoicesCacheStale (wired, not only defined).
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'invoice-realtime/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const eq = (n: string, a: unknown, e: unknown) => ok(n, a === e, `expected ${String(e)} got ${String(a)}`);

type Row = Record<string, unknown>;
type G = { __rows: Row[]; __reads: number; __hold?: Promise<void>; __events: { name: string; payload: unknown }[] };
const g = globalThis as unknown as G;
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); }, clear: () => mem.clear(), key: () => null, get length() { return mem.size; },
} as Storage;

const row = (n: string, at: string): Row => ({
  id: `uuid-${n}`, invoice_number: n, invoice_type: 'sale', payment_type: 'cash', status: 'paid', currency: 'USD', exchange_rate: 1,
  subtotal: 10, total: 10, profit: 2, created_at: at, updated_at: at, cashier_id: 'cashier-1', user_id: 'owner-1',
});
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const lastInvoices = (): string[] => {
  const e = [...g.__events].reverse().find(x => x.name === 'INVOICES_UPDATED' && Array.isArray(x.payload));
  return e ? (e.payload as { id: string }[]).map(i => i.id) : [];
};

async function main() {
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^\.\.\/(supabase-store|sync-queue|events|demo-data|utils|money-engine|local-auto-backup|activity-log|currencies|cancellation-registry)$/, replacement: STUBS },
      { find: /^@\/lib\/(events|supabase-store|demo-data|store-settings-sync|subscription-lock)$/, replacement: STUBS },
      { find: /^@\/hooks\/use-network-status$/, replacement: STUBS },
      { find: /^\.\/auth-context$/, replacement: STUBS },
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  try {
    const ic = await server.ssrLoadModule('/src/lib/cloud/invoices-cloud.ts');
    const load = async (): Promise<string[]> => ((await ic.loadInvoicesCloud()) as { id: string }[]).map(i => i.id);

    // ---- A ----
    g.__rows = [row('INV-1', '2026-12-08T10:00:00Z')];
    const first = await load();
    eq('A cold start reads the server once', g.__reads, 1);
    ok('A ...and shows INV-1', first.includes('INV-1'), first.join(','));
    g.__rows = [row('INV-2', '2026-12-08T10:00:05Z'), ...g.__rows]; // the cashier's sale is saved on the server
    const within = await load();
    await settle();
    eq('A inside the 30 s window, with no realtime signal, the cache is served (no read)', g.__reads, 1);
    ok('A ...so INV-2 is not there yet (the old delay, unchanged without a signal)', !within.includes('INV-2'));
    ok('A markInvoicesCacheStale is exported', typeof ic.markInvoicesCacheStale === 'function');
    ic.markInvoicesCacheStale?.(); // realtime: invoices changed
    await load();
    await settle();
    eq('A after the realtime signal the next load reads the server at once', g.__reads, 2);
    ok('A ...and the screens get INV-2 (INVOICES_UPDATED)', lastInvoices().includes('INV-2'), lastInvoices().join(','));
    ok('A ...the next load shows INV-2', (await load()).includes('INV-2'));
    await settle();
    eq('A no extra read without a new signal', g.__reads, 2);

    // ---- B ----
    let release: () => void = () => {};
    g.__hold = new Promise<void>(r => { release = r; });
    ic.markInvoicesCacheStale?.();
    await load();            // read #3 starts and is held open (its snapshot has no INV-3)
    await settle();
    eq('B a read is running', g.__reads, 3);
    g.__rows = [row('INV-3', '2026-12-08T10:00:09Z'), ...g.__rows]; // saved while that read runs
    ic.markInvoicesCacheStale?.();
    await load();            // realtime arrives during the read
    await settle();
    eq('B ...the second signal does not start an overlapping read', g.__reads, 3);
    g.__hold = undefined;
    release();
    await settle();
    eq('B ...exactly one more read runs after the first ends', g.__reads, 4);
    ok('B ...and INV-3 reaches the screens', lastInvoices().includes('INV-3'), lastInvoices().join(','));
    await settle();
    eq('B no further reads', g.__reads, 4);

    // ---- C ----
    const rt = await server.ssrLoadModule('/src/hooks/use-realtime-sync.tsx');
    const tables = (rt.SYNC_TABLES || []) as { name: string; onChange?: () => void }[];
    const inv = tables.find(t => t.name === 'invoices');
    ok('C the invoices realtime entry exists', !!inv);
    ok('C an invoices change marks the invoices cache stale', !!inv && inv.onChange === ic.markInvoicesCacheStale);
  } finally {
    await server.close();
  }
  console.log(`invoice-realtime: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
