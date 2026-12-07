// W-3: runs the REAL module src/lib/stock-adjust.ts used by src/lib/cloud/products-cloud.ts (updateProductCloud) and
// src/lib/cloud/sync-operation-processor.ts (product_update replay). The server side is golden ADJ.
import { splitStockUpdate, stockChangeFromQueue } from '../stock-adjust';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };
let n = 0; const id = () => `op-${++n}`;

const a = splitStockUpdate({ name: 'X', quantity: 15 }, 10, id);
ok('the quantity leaves the plain update (never written directly)', !('quantity' in a.rest) && a.rest.name === 'X');
ok('the stock change carries what the user typed and saw, with a new operation id', a.stock?.quantity === 15 && a.stock?.seen === 10 && a.stock?.operationId === 'op-1');
ok('same quantity as seen -> no stock change', splitStockUpdate({ quantity: 10 }, 10, id).stock === null);
ok('no quantity -> no stock change', splitStockUpdate({ name: 'Y' }, 10, id).stock === null);
ok('unknown seen -> set as typed', splitStockUpdate({ quantity: 4 }, undefined, id).stock?.seen === null);
ok('a non-number quantity is not sent', splitStockUpdate({ quantity: 'abc' }, 1, id).stock === null);
ok('zero is a real quantity (count found none)', splitStockUpdate({ quantity: 0 }, 3, id).stock?.quantity === 0);

const fresh = stockChangeFromQueue({ updates: { name: 'Z' }, stock: { operationId: 'keep-me', quantity: 7, seen: 5 } }, 'q1');
ok('queue replay keeps the original operation id (applied once)', fresh.stock?.operationId === 'keep-me' && fresh.stock.seen === 5 && fresh.rest.name === 'Z');
const legacy = stockChangeFromQueue({ updates: { quantity: 9, archived: false } }, 'q2');
ok('an item from an older version: quantity moved out, keyed by the queue id, set as typed',
  !('quantity' in legacy.rest) && legacy.stock?.operationId === 'queue:q2' && legacy.stock.seen === null && legacy.stock.quantity === 9);
ok('a queue item without a quantity has no stock change', stockChangeFromQueue({ updates: { name: 'n' } }, 'q3').stock === null);

console.log(`\nstock-adjust: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
