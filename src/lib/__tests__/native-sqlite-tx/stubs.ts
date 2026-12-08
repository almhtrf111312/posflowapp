// Boundary stub for native-sqlite-tx.test.ts: replaces ./native-sqlite with a fake connection that behaves like the
// Capacitor SQLite plugin on Android: execute()/run() default to transaction = true and wrap the statement in their own
// native transaction, so a raw BEGIN/COMMIT/ROLLBACK sent through them fails with «no current transaction».
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = globalThis;
const log: string[] = (g.__sqlLog = []);
const tx = (sql: string) => /^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql);
export const db = {
  execute: async (sql: string, transaction = true) => {
    log.push(`execute:${sql.trim().split(/\s+/).slice(0, 3).join(' ')}`);
    if (transaction && tx(sql)) throw new Error('Cannot perform this operation because there is no current transaction.');
    if (/ALTER TABLE/i.test(sql) && (g.__columns ?? []).some((c: string) => sql.includes(` ${c} `))) throw new Error('duplicate column name');
    return { changes: { changes: 0 } };
  },
  run: async (sql: string, _values?: unknown[], transaction = true) => {
    log.push(`run:${sql.trim().split(/\s+/).slice(0, 3).join(' ')}`);
    if (transaction && tx(sql)) throw new Error('Cannot perform this operation because there is no current transaction.');
    return { changes: { changes: 1 } };
  },
  executeSet: async (set: Array<{ statement: string; values: unknown[] }>, transaction = true) => {
    log.push(`executeSet:${set.length}:${transaction}`);
    g.__lastSet = set;
    if (g.__failSet) throw new Error('constraint failed');
    return { changes: { changes: set.length } };
  },
  query: async (sql: string) => {
    log.push(`query:${sql.trim()}`);
    return { values: (g.__columns ?? []).map((name: string) => ({ name })) };
  },
};
export const isNativeStorageSupported = () => true;
export const getNativeDB = async () => db;
