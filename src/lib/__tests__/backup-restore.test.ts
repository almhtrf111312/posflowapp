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
} finally {
  await server.close();
}
