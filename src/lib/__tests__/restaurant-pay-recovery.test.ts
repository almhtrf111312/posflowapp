import assert from 'node:assert/strict';
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const storage = new Map<string, string>();
let failConfirmedProofWrite = false;

Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failConfirmedProofWrite && k.startsWith('posflow_restaurant_confirmed_sales_v1_')) {
        throw new Error('QuotaExceededError');
      }
      storage.set(k, v);
    },
    removeItem: (k: string) => { storage.delete(k); },
    clear: () => { storage.clear(); },
    key: (i: number) => Array.from(storage.keys())[i] ?? null,
    get length() { return storage.size; },
  },
  configurable: true,
});

const tenantA = 'aaaaaaaa-0000-4000-8000-000000000001';
const tenantB = 'bbbbbbbb-0000-4000-8000-000000000002';
const order1 = '33333333-0000-4000-8000-000000000001';
const order2 = '33333333-0000-4000-8000-000000000002';
const saleOp1 = '11111111-0000-4000-8000-000000000001';
const saleOp2 = '22222222-0000-4000-8000-000000000002';

type QueueItem = {
  id: string;
  type: string;
  status: 'pending' | 'processing' | 'failed' | 'completed';
  tenantId?: string;
  data: Record<string, unknown>;
};

const queue: QueueItem[] = [];
const cancelled = new Set<string>();
const sentOrderPays: { orderId: string; saleOperationId: string; opId: string }[] = [];
let currentOwner = tenantA;

const stubId = '\0recovery-stubs';
const STUB_MAP: Record<string, string> = {
  'integrations/supabase/client': 'supabase',
  'hooks/use-network-status': 'network',
  'lib/supabase-store': 'store',
  'lib/sync-queue': 'queue',
  'lib/cancellation-registry': 'cancel',
  'lib/events': 'events',
  'lib/store-credit-op': 'credit',
  'lib/device-clock': 'clock',
  'lib/restaurant-lan-bridge': 'lan',
};

const matchStub = (id: string): string | null => {
  const clean = id.replace(/\\/g, '/').replace(/\.(ts|tsx|js)$/, '');
  for (const [suffix, name] of Object.entries(STUB_MAP)) {
    if (clean === `@/${suffix}` || clean.endsWith(`/${suffix}`)) return `${stubId}:${name}`;
  }
  return null;
};

const server = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
  plugins: [
    {
      name: 'recovery-stubs',
      enforce: 'pre',
      resolveId(id) {
        return matchStub(id);
      },
      load(id) {
        if (!id.startsWith(`${stubId}:`)) return null;
        const target = id.slice(stubId.length + 1);
        if (target === 'supabase') {
          return `
            export const supabase = {
              from: () => ({
                upsert: async () => ({ error: null }),
                update: () => ({
                  match: () => ({
                    in: () => ({ select: async () => ({ data: [{ id: 'ok' }], error: null }) }),
                    select: async () => ({ data: [{ id: 'ok' }], error: null }),
                  }),
                }),
              }),
            };
          `;
        }
        if (target === 'network') {
          return `export const isAppOffline = () => false;`;
        }
        if (target === 'store') {
          return `export const getOwnerIdForInsert = async () => globalThis.__testOwner;`;
        }
        if (target === 'queue') {
          return `
            export const loadQueue = () => globalThis.__testQueue;
            export const hasQueueBacklog = () => globalThis.__testQueue.some((q) => q.status === 'pending' || q.status === 'processing');
            export const requestQueueSync = () => {};
            export const removeFromQueue = (id) => {
              const idx = globalThis.__testQueue.findIndex((q) => q.id === id);
              if (idx !== -1) globalThis.__testQueue.splice(idx, 1);
            };
            export const addUniqueOperation = (type, data, key) => {
              if (type === 'restaurant_op' && data?.kind === 'order_pay') {
                globalThis.__sentOrderPays.push({ orderId: data.id, saleOperationId: data.saleOperationId, opId: data.opId });
              }
              const q = { id: 'q-' + (globalThis.__testQueue.length + 1), type, status: 'pending', tenantId: globalThis.__testOwner, data: { ...data, uniqueKey: key } };
              globalThis.__testQueue.push(q);
              return q;
            };
          `;
        }
        if (target === 'cancel') {
          return `export const isOperationCancelled = (id) => globalThis.__testCancelled.has(id);`;
        }
        if (target === 'events') {
          return `export const EVENTS = { RESTAURANT_UPDATED: 'restaurant' }; export const emitEvent = () => {};`;
        }
        if (target === 'credit') {
          return `export const isNetworkFailure = () => false;`;
        }
        if (target === 'clock') {
          return `export const deviceNowMs = () => Date.now();`;
        }
        if (target === 'lan') {
          return `
            export const lanRestaurantState = () => null;
            export const submitLanOp = async () => null;
            export const isLanWaiter = () => false;
            export const lanCloudOutcome = () => {};
            export const lanMergeServerState = async () => null;
            export const lanReserveOrderPay = async () => {};
            export const lanReleaseOrderPay = async () => {};
          `;
        }
        return null;
      },
    },
  ],
  resolve: {
    alias: [{ find: '@', replacement: path.join(root, 'src') }],
  },
});

(globalThis as Record<string, unknown>).__testQueue = queue;
(globalThis as Record<string, unknown>).__testCancelled = cancelled;
(globalThis as Record<string, unknown>).__sentOrderPays = sentOrderPays;
(globalThis as Record<string, unknown>).__testOwner = currentOwner;

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`);
  if (cond) pass++;
  else fail++;
};
const rejects = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

try {
  const cloud = await server.ssrLoadModule('/src/lib/cloud/restaurant-cloud.ts');
  const proof = await server.ssrLoadModule('/src/lib/restaurant-sale-proof.ts');
  const cart1 = [{ restaurantOrderId: order1 }];
  const emptyState = { tables: [], orders: [{ id: order1, orderType: 'table', tableId: 't1', status: 'open', createdAt: '2026-12-11T00:00:00Z' }], items: [] };

  // 1. Stage commit point + pending sale in queue is NOT confirmed sync proof yet
  await cloud.prepareRestaurantOrdersPayCommit(cart1, saleOp1, 'INV-1');
  queue.push({ id: 'q-sale-1', type: 'invoice_create', status: 'pending', tenantId: tenantA, data: { operationId: saleOp1 } });
  ok('pending sale in queue blocks confirm_paid before sync confirmation', await rejects(() => cloud.reconcilePendingOrderPay(order1, 'confirm_paid', tenantA)));
  ok('pending sale blocks second payment on same order', await rejects(() => cloud.prepareRestaurantOrdersPayCommit(cart1, saleOp2, 'INV-2')));

  // 2. Simulate sync-queue server success where recordConfirmedSaleSync throws (storage failure):
  //    sync-queue preserves op as status='completed' instead of deleting it.
  failConfirmedProofWrite = true;
  let proofThrew = false;
  try {
    proof.recordConfirmedSaleSync(saleOp1, tenantA, 'q-sale-1');
  } catch {
    proofThrew = true;
  }
  ok('storage failure throws when recording confirmed sale proof', proofThrew);
  queue[0].status = 'completed';
  failConfirmedProofWrite = false;

  // 3. After restart/recovery, recoverPendingRestaurantPayments finds preserved completed op,
  //    promotes confirmed proof, removes completed op, and closes the order ONCE with original saleOp1.
  await cloud.recoverPendingRestaurantPayments(tenantA, emptyState);
  ok('recovery promoted proof from preserved completed queue op', proof.isConfirmedSaleSynced(saleOp1, tenantA));
  ok('completed queue op removed after proof promotion', queue.length === 0);
  ok('pending pay record cleared after recovery closure', cloud.getPendingOrderPay(order1, tenantA) === null);

  // 4. Tenant isolation: confirmed proof for tenantA is NOT valid for tenantB
  ok('confirmed proof is isolated from other tenantId', !proof.isConfirmedSaleSynced(saleOp1, tenantB));

  // 5. Failed sync keeps order in reconciliation and blocks second payment
  (globalThis as Record<string, unknown>).__testOwner = tenantB;
  const cart2 = [{ restaurantOrderId: order2 }];
  await cloud.prepareRestaurantOrdersPayCommit(cart2, saleOp2, 'INV-2');
  queue.push({ id: 'q-sale-2', type: 'invoice_create', status: 'failed', tenantId: tenantB, data: { operationId: saleOp2 } });
  await cloud.recoverPendingRestaurantPayments(tenantB, { tables: [], orders: [{ id: order2, orderType: 'table', tableId: 't2', status: 'open', createdAt: '2026-12-11T00:00:00Z' }], items: [] });
  ok('failed sale sync keeps pending pay record for reconciliation', cloud.getPendingOrderPay(order2, tenantB) !== null);
  ok('failed sale sync blocks second payment', await rejects(() => cloud.prepareRestaurantOrdersPayCommit(cart2, '22222222-0000-4000-8000-000000000099', 'INV-3')));

  assert.equal(fail, 0);
} catch (err) {
  console.error(err);
  fail++;
} finally {
  await server.close();
}

console.log(`Passed Cases: ${pass}\nFailed Cases: ${fail}`);
if (fail > 0) process.exit(1);
