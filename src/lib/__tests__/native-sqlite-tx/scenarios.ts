// Scenarios for native-sqlite-tx.test.ts on the REAL src/lib/db/sales-storage-bridge.ts and schema.ts.
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = globalThis;
const bridge: any = await import(/* @vite-ignore */ g.__bridgeModule);
const schema: any = await import(/* @vite-ignore */ g.__schemaModule);
const { db } = await import(/* @vite-ignore */ g.__stubModule);
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { pass++; console.log(`PASS ${n}`); } else { fail++; console.log(`FAIL ${n} ${extra}`); } };
const log: string[] = g.__sqlLog;

const sale = {
  id: 'op-1', invoiceNumber: '20261208-00001', subtotal: 30, discount: 0, taxAmount: 0, totalAmount: 30, paidAmount: 30, remainingAmount: 0,
  currency: 'USD', exchangeRate: 1, paymentType: 'cash', createdAt: '2026-12-08T10:00:00Z',
  items: [
    { id: 'L1', productId: 'P1', productName: 'A', quantity: 2, unitPrice: 10, totalPrice: 20 },
    { id: 'L2', productId: 'P2', productName: 'B', quantity: 1, unitPrice: 10, totalPrice: 10 },
  ],
};

log.length = 0;
let result: unknown; let threw = false;
try { result = await bridge.recordSaleInNativeSQLite(sale); } catch { threw = true; }
ok('Q1 a sale is recorded: returns true, never throws', !threw && result === true, `threw=${threw} result=${String(result)} log=${JSON.stringify(log)}`);
ok('Q2 no raw BEGIN/COMMIT/ROLLBACK through execute()/run() (the «no current transaction» errors)', !log.some(l => /^(execute|run):(BEGIN|COMMIT|ROLLBACK)/i.test(l)), JSON.stringify(log));
ok('Q3 ONE atomic executeSet: invoice + 2 lines + 2 stock updates, transaction = true', log.filter(l => l.startsWith('executeSet')).length === 1 && log.includes('executeSet:5:true'), JSON.stringify(log));
const set = g.__lastSet ?? [];
ok('Q4 the set holds the invoice first and the stock deductions (2 and 1 units)', /local_invoices/.test(set[0]?.statement ?? '')
  && set.filter((s: any) => /UPDATE local_products/.test(s.statement)).map((s: any) => s.values[0]).join(',') === '2,1', JSON.stringify(set.map((s: any) => s.values)));

g.__failSet = true; log.length = 0; threw = false;
try { result = await bridge.recordSaleInNativeSQLite(sale); } catch { threw = true; }
ok('Q5 a failing write returns false and never throws (fire-and-forget caller: no unhandled rejection)', !threw && result === false, `threw=${threw} result=${String(result)}`);
g.__failSet = false;

// schema: on a device that already has the columns, no ALTER is sent (was: «duplicate column name» on every start)
g.__columns = ['id', 'name', 'image', 'raw_data']; log.length = 0;
await schema.initNativeSchema(db);
ok('Q6 schema: existing columns are not added again', !log.some(l => l.startsWith('execute:ALTER')), JSON.stringify(log));
g.__columns = ['id', 'name']; log.length = 0;
await schema.initNativeSchema(db);
ok('Q7 schema: a missing column is still added (image, raw_data)', log.filter(l => l.startsWith('execute:ALTER')).length === 2, JSON.stringify(log));

g.__sqlResult = { pass, fail };
