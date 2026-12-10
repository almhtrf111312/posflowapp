// Audit of 2026-12-08, items 1 and 2, on the real export FILES: runs the REAL src/lib/excel-export.ts and pdf-export.ts in a
// throw-away Vite SSR server (native platform stubbed, export-files/stubs.ts) with the rows the Reports page hands them
// (report-metrics.salesExportRows from the engine's movements). The Excel workbook is written and read back cell by cell;
// the PDF is generated and the table it prints is captured (the PDF text is font-encoded, so dates are read before drawing).
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServer } from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'export-files/stubs.ts');

async function run() {
  const font = (f: string) => fs.readFileSync(path.join(ROOT, 'public/fonts', f)).toString('base64');
  (globalThis as any).__seedStorage = {
    posflow_font_noto_reg_v2: font('pdf/NotoSansArabicPdf-Regular.ttf'), posflow_font_noto_bold_v2: font('pdf/NotoSansArabicPdf-Bold.ttf'),
  };
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: '@capacitor/core', replacement: STUBS },
      { find: '@capacitor/filesystem', replacement: STUBS },
      { find: '@capacitor/share', replacement: STUBS },
      { find: 'jspdf-autotable', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  let failed = 0, passed = 0;
  try {
    (globalThis as any).__root = ROOT;
    await server.ssrLoadModule(path.join(HERE, 'export-files/scenarios.ts'));
    const r = (globalThis as any).__exportResult;
    passed = r?.pass ?? 0; failed = r?.fail ?? 1;
  } catch (e) {
    failed++; console.log('FAIL scenarios crashed:', e);
  }
  await server.close();
  console.log(`${failed ? 'FAIL' : 'PASS'} export-files: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void run();
