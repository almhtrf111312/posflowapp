import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const stubs = fileURLToPath(new URL('./backup-restore/stubs.ts', import.meta.url));
const server = await createServer({
  root, configFile: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: {
    '@/integrations/supabase/client': stubs,
    '@/lib/cloud/categories-cloud': stubs,
  } },
});

try {
  const { restoreFullBackup } = await server.ssrLoadModule('/src/lib/full-backup.ts');
  const { writes } = await server.ssrLoadModule('/src/lib/__tests__/backup-restore/stubs.ts');
  let refused = false;
  try {
    await restoreFullBackup({
      ownerId: 'owner',
      tables: { customers: [{ name: 'Customer' }], suppliers: [{ name: 'Supplier' }] },
      images: { 'owner/products/image.png': { type: 'image/png', b64: 'AA==' } },
    });
  } catch (error) {
    refused = error instanceof Error && error.message.length > 0;
  }
  console.log(`${refused ? 'PASS' : 'FAIL'} unsupported restore reports an error instead of partial success`);
  console.log(`${writes.length === 0 ? 'PASS' : 'FAIL'} unsupported restore performs zero table or image writes (${writes.join(', ')})`);
  if (!refused || writes.length) process.exitCode = 1;

  // W-15 follow-up (2026-12-08): the backup FILE is complete or refused.
  const { buildFullBackup } = await server.ssrLoadModule('/src/lib/full-backup.ts');
  const stubs = await server.ssrLoadModule('/src/lib/__tests__/backup-restore/stubs.ts');
  const check = (name: string, pass: boolean, detail = '') => {
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : ` ${detail}`}`);
    if (!pass) process.exitCode = 1;
  };
  const full = await buildFullBackup();
  check('backup carries inventory valuation adjustments (inventory value history)', (full.tables?.inventory_valuation_adjustments || []).length === 1,
    JSON.stringify(Object.keys(full.tables || {})));
  check('a complete backup lists no read failures', Array.isArray(full.readFailures) && full.readFailures.length === 0, JSON.stringify(full.readFailures));
  stubs.failRead.add('activity_log');
  const partial = await buildFullBackup();
  check('a non-money table that cannot be read is listed in readFailures (not a silent empty list)',
    JSON.stringify(partial.readFailures) === '["activity_log"]', JSON.stringify(partial.readFailures));
  stubs.failRead.clear();
  for (const t of ['invoices', 'shift_transactions', 'invoice_items', 'inventory_valuation_adjustments']) {
    stubs.failRead.add(t);
    let msg = '';
    try { await buildFullBackup(); } catch (e) { msg = e instanceof Error ? e.message : String(e); }
    check(`a money table that cannot be read (${t}) refuses the whole backup`, msg.includes(t), msg || 'no error: an incomplete backup was produced');
    stubs.failRead.clear();
  }
} finally {
  await server.close();
}
