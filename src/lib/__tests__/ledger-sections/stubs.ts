// Boundary stubs for ledger-sections.test.ts: Supabase (tables + per-table failures on globalThis), network mode, current
// user, and a localStorage shim. Every alias in the runner points at THIS file.
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = globalThis;

const store = new Map<string, string>();
g.localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};

export const supabase = {
  from: (table: string) => {
    let rows: any[] = ((g.__tables ?? {})[table] ?? []).slice();
    const b: any = {
      select: () => b,
      in: (c: string, v: string[]) => { rows = rows.filter((r) => v.includes(r[c])); return b; },
      range: async (from: number, to: number) => ((g.__fail ?? []).includes(table)
        ? { data: null, error: { message: `boom ${table}` } }
        : { data: rows.slice(from, to + 1), error: null }),
    };
    return b;
  },
};

export const isAppOffline = () => !!g.__offline;
export const isLocalOnlyMode = () => !!g.__localOnly;
export const isLocalDataMode = () => isAppOffline() || isLocalOnlyMode();
export const getCurrentUserId = () => g.__userId ?? 'u1';
