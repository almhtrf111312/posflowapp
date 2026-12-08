// Boundary stubs for export-files.test.ts: the native platform (so the exporters write through Filesystem, captured here
// instead of a browser download), Share, the PDF table component (its body = the printed table, captured), localStorage.
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = globalThis;
const store = new Map<string, string>(Object.entries(g.__seedStorage ?? {}));
g.localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};
g.__files = [];
g.__pdfTables = [];
export const Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => false };
export const Directory = { Cache: 'CACHE', Documents: 'DOCUMENTS' };
export const Filesystem = {
  writeFile: async (o: { path: string; data: string }) => { g.__files.push({ path: o.path, data: o.data }); return { uri: `file:///${o.path}` }; },
};
export const Share = { share: async () => ({}) };
export default function autoTable(_doc: any, options: any) { g.__pdfTables.push({ head: options?.head, body: options?.body }); }
