// Boundary stubs for live-update-logic.test.ts. Every alias in the test runner points at THIS file, so it exports every
// name the production module imports (Capacitor, App, CapacitorUpdater, supabase, isLocalDataMode, reportSecurityTamper,
// getDeviceId, showSmartToast). Scenario state lives on globalThis so the scenarios can drive it.
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = globalThis;

export const Capacitor = { isNativePlatform: () => g.__native ?? true };

export const App = {
  getInfo: async () => ({ build: String(g.__build ?? 685), version: g.__appVersion }),
  addListener: async (_e: string, cb: any) => { g.__appCb = cb; return { remove: async () => undefined }; },
};

// Shaped like a real Capacitor plugin: a Proxy that THROWS when 'then' is read (the bug we shipped once).
const calls: string[] = (g.__calls = []);
const s: any = (g.__upd = { current: { id: 'builtin', version: 'builtin' }, bundles: [] as any[], n: 0, failDownload: false });
const impl: Record<string, any> = {
  notifyAppReady: async () => { calls.push('notifyAppReady'); return {}; },
  current: async () => ({ bundle: s.current, native: '1.5.297' }),
  download: async (o: any) => {
    calls.push('download:' + o.version);
    if (s.failDownload) throw new Error('net');
    const b = { id: 'id' + ++s.n, version: o.version, status: 'pending' };
    s.bundles.push(b);
    return b;
  },
  next: async (o: any) => { calls.push('next:' + o.id); return {}; },
  set: async (o: any) => { calls.push('set:' + o.id); },
  list: async () => ({ bundles: s.bundles }),
  getNextBundle: async () => s.next ?? null,
  getFailedUpdate: async () => (g.__failedUpdate ?? null),
  addListener: async (e: string, f: any) => { ((g.__listeners ??= {})[e] ??= []).push(f); return { remove: async () => undefined }; },
};
export const CapacitorUpdater = new Proxy({}, {
  get(_t, p: string) {
    if (p === 'then') throw new Error('"CapacitorUpdater.then()" is not implemented on android');
    if (!(p in impl)) throw new Error('not implemented: ' + p);
    return impl[p];
  },
});

export const supabase = {
  from: (_t: string) => {
    let rows: any[] = (g.__rows ?? []).slice();
    g.__queries = (g.__queries ?? 0) + 1;
    const b: any = {
      select: () => b,
      in: (c: string, v: string[]) => { rows = rows.filter((r) => v.includes(r[c])); return b; },
      eq: (c: string, v: any) => { rows = rows.filter((r) => r[c] === v); return b; },
      lte: (c: string, v: number) => { rows = rows.filter((r) => r[c] <= v); return b; },
      order: () => { rows.sort((a, b2) => (a.created_at < b2.created_at ? 1 : -1)); return b; },
      limit: async (n: number) => (g.__qerr ? { data: null, error: { message: 'boom' } } : { data: rows.slice(0, n), error: null }),
    };
    return b;
  },
  auth: {
    getSession: async () => ({ data: { session: g.__session === false ? null : { user: { id: 'u' } } } }),
    onAuthStateChange: (cb: any) => { g.__authCb = cb; return { data: { subscription: { unsubscribe: () => { g.__authUnsub = true; } } } }; },
  },
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: 'https://x/' + p } }) }) },
};

export const isLocalDataMode = () => !!g.__offline;
// Interface "up" (VPN) but the real probe fails -> g.__deadUplink.
export const recheckConnectivityNow = async () => !g.__deadUplink;
export const reportSecurityTamper = async (...a: any[]) => { (g.__tamper ??= []).push(a); };
export const getDeviceId = async () => 'dev-1';
export const showSmartToast = (d: any) => { (g.__toasts ??= []).push(d); };

// Signature maths is covered by live-update-signature.test.ts with the real key and real library; here only the FLOW is
// under test, so a signature whose first 3 bytes are "BAD" is rejected and anything else accepted.
export const verifyAsync = async (sig: Uint8Array) => String.fromCharCode(...sig.slice(0, 3)) !== 'BAD';
