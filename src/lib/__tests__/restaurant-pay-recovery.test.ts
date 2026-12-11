import assert from 'node:assert/strict';

const storage = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
    removeItem: (k: string) => { storage.delete(k); },
    clear: () => { storage.clear(); },
    key: (i: number) => Array.from(storage.keys())[i] ?? null,
    get length() { return storage.size; },
  },
  configurable: true,
});

import { recordConfirmedSaleSync, isConfirmedSaleSynced } from '../restaurant-sale-proof';

const tenantA = 'aaaaaaaa-0000-4000-8000-000000000001';
const tenantB = 'bbbbbbbb-0000-4000-8000-000000000002';
const op1 = '11111111-0000-4000-8000-000000000001';
const op2 = '22222222-0000-4000-8000-000000000002';
const order1 = '33333333-0000-4000-8000-000000000001';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`);
  if (cond) pass++;
  else fail++;
};

try {
  // 1. Confirmed sync proof is tenant-scoped and survives queue removal
  recordConfirmedSaleSync(op1, tenantA, 'q-1');
  ok('confirmed sale proof matches same tenantId and operationId', isConfirmedSaleSynced(op1, tenantA));
  ok('confirmed sale proof is isolated from other tenantId', !isConfirmedSaleSynced(op1, tenantB));
  ok('unconfirmed operationId is not marked synced', !isConfirmedSaleSynced(op2, tenantA));

  // 2. Pruning at > 500 entries never deletes a saleOperationId referenced by a pending order pay
  storage.set(
    'posflow_restaurant_pending_pay_' + tenantA,
    JSON.stringify({
      [order1]: {
        orderId: order1,
        ownerId: tenantA,
        saleOperationId: op1,
        orderPayOpId: '44444444-0000-4000-8000-000000000001',
        at: '2026-12-11T00:00:00Z',
        status: 'queued',
      },
    })
  );
  for (let i = 0; i < 520; i++) {
    const bulkOp = `99999999-0000-4000-8000-${String(i).padStart(12, '0')}`;
    recordConfirmedSaleSync(bulkOp, tenantA, `q-bulk-${i}`);
  }
  ok('pruning above 500 preserves saleOperationId still in pending pay', isConfirmedSaleSynced(op1, tenantA));

  // 3. Storage failure is not swallowed
  const origSetItem = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  let threw = false;
  try {
    recordConfirmedSaleSync(op2, tenantA, 'q-2');
  } catch {
    threw = true;
  } finally {
    globalThis.localStorage.setItem = origSetItem;
  }
  ok('storage write failure throws instead of swallowing', threw && !isConfirmedSaleSynced(op2, tenantA));

  assert.equal(fail, 0);
} catch (err) {
  console.error(err);
  fail++;
}

console.log(`Passed Cases: ${pass}\nFailed Cases: ${fail}`);
if (fail > 0) process.exit(1);
