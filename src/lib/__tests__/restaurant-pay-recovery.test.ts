import assert from 'node:assert/strict';
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const storage = new Map<string, string>();
const failConfirmedProofWrite = false;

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
const currentOwner = tenantA;
const forceOffline = false;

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
                select: () => ({
                  match: (m) => ({
                    maybeSingle: async () => ({
                      data: globalThis.__matchingCloudPay &&
                        Object.entries(m).every(([key, value]) => globalThis.__matchingCloudPay[key] === value)
                        ? { id: m.id } : null,
                      error: null,
                    }),
                  }),
                }),
                update: (patch) => ({
                  match: (m) => ({
                    in: () => ({
                      select: async () => {
                        if (patch?.sale_operation_id) {
                          globalThis.__sentOrderPays.push({ orderId: m.id, saleOperationId: patch.sale_operation_id, opId: 'direct' });
                        }
                        return { data: globalThis.__forceZeroRows ? [] : [{ id: m.id }], error: null };
                      },
                    }),
                    select: async () => ({ data: [{ id: 'ok' }], error: null }),
                  }),
                }),
              }),
            };
          `;
        }
        if (target === 'network') {
          return `export const isAppOffline = () => globalThis.__forceOffline;`;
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
(globalThis as Record<string, unknown>).__forceOffline = forceOffline;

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
  Object.defineProperty(globalThis, 'sessionStorage', { value: localStorage, configurable: true });
  const request = { orderId: order1, label: 'T1', lines: [{ productId: 'p', quantity: 1, unitPrice: 3, productName: 'A' }], missing: [] };
  ok('incomplete orders never reach the cashier', await rejects(async () => cloud.requestRestaurantPay({ ...request, missing: ['B'] }, tenantA)) && !cloud.takeRestaurantPayRequest());
  cloud.requestRestaurantPay({ ...request, tableLabel: 'T1' }, tenantA);
  ok('table identity survives the handoff once', cloud.takeRestaurantPayRequest()?.tableLabel === 'T1' && !cloud.takeRestaurantPayRequest());
  cloud.requestRestaurantPay({ ...request, label: 'Delivery' }, tenantA);
  ok('delivery has no table label', cloud.takeRestaurantPayRequest()?.tableLabel === undefined);
  const cart1 = [{ restaurantOrderId: order1 }];
  const openState = { tables: [], orders: [{ id: order1, orderType: 'table', tableId: 't1', status: 'open', createdAt: '2026-12-11T00:00:00Z' }], items: [] };

  // 1. markRestaurantOrdersPaid while sale is pending in queue: stores waiting state ONLY, ZERO order_pay sent!
  await cloud.prepareRestaurantOrdersPayCommit(cart1, saleOp1, 'INV-1');
  const stagedOpId = cloud.getPendingOrderPay(order1, tenantA)?.orderPayOpId;
  queue.push({ id: 'q-sale-1', type: 'invoice_create', status: 'pending', tenantId: tenantA, data: { operationId: saleOp1 } });
  await cloud.markRestaurantOrdersPaid(cart1, saleOp1);
  ok('markRestaurantOrdersPaid sends ZERO order_pay while sale is pending', sentOrderPays.length === 0);
  ok('pending pay stays in waiting state without orderPayDispatched', cloud.getPendingOrderPay(order1, tenantA)?.status === 'queued' && cloud.getPendingOrderPay(order1, tenantA)?.orderPayDispatched === false);
  ok('pending sale blocks second payment on same order', await rejects(() => cloud.prepareRestaurantOrdersPayCommit(cart1, saleOp2, 'INV-2')));

  // 2. When sale is only queued/offline after sync confirmation, enqueueing order_pay is NOT permanent closure confirmation
  (globalThis as Record<string, unknown>).__forceOffline = true;
  queue[0].status = 'completed';
  proof.recordConfirmedSaleSync(saleOp1, tenantA, 'q-sale-1');
  queue.splice(0, 1);
  await new Promise((r) => setTimeout(r, 20));
  ok('enqueueing order_pay while offline does not prematurely delete pending pay record', cloud.getPendingOrderPay(order1, tenantA) !== null && sentOrderPays.length === 1);

  // 3. Simulate restart / online recovery: closes ONCE with exact same saleOp1 and stagedOpId
  const queuedPay = queue.find((op) => op.type === 'restaurant_op')!;
  ok('queued marker uses the original staged operation ID', queuedPay.data.opId === stagedOpId && queuedPay.data.saleOperationId === saleOp1);
  sentOrderPays.length = 0;
  ok('pre-checkout retry remains blocked while that marker is queued', await rejects(() => cloud.prepareRestaurantOrdersPayCommit(cart1, saleOp2)));
  await cloud.recoverPendingRestaurantPayments(tenantA, openState);
  ok('recovery does not send a duplicate marker while the original is queued', sentOrderPays.length === 0);
  (globalThis as Record<string, unknown>).__forceOffline = false;
  (globalThis as Record<string, unknown>).__forceZeroRows = true;
  (globalThis as Record<string, unknown>).__matchingCloudPay = {
    id: order1, user_id: tenantA, status: 'paid', sale_operation_id: saleOp2,
  };
  ok('zero-row cloud replay with a different sale does not acknowledge the marker', await rejects(() => cloud.replayRestaurantOp(queuedPay.data)));
  ok('zero-row replay for a different sale keeps the pending record', cloud.getPendingOrderPay(order1, tenantA)?.orderPayOpId === stagedOpId);
  (globalThis as Record<string, unknown>).__matchingCloudPay = {
    id: order1, user_id: tenantA, status: 'paid', sale_operation_id: saleOp1,
  };
  ok('zero-row replay may acknowledge an already closed order only for the same sale', await cloud.replayRestaurantOp(queuedPay.data));
  queue.length = 0;
  (globalThis as Record<string, unknown>).__forceZeroRows = false;
  await cloud.markRestaurantOrdersPaid(cart1, saleOp1);
  ok('a late checkout callback does not recreate a cleared record', cloud.getPendingOrderPay(order1, tenantA) === null);
  ok('confirmed proof preserved after queue removal and isolated from tenantB', proof.isConfirmedSaleSynced(saleOp1, tenantA) && !proof.isConfirmedSaleSynced(saleOp1, tenantB));

  // 4. Reconcile & requestRestaurantPay with queued/offline result must NOT delete pending pay record
  const order3 = '33333333-0000-4000-8000-000000000003';
  const saleOp3 = '11111111-0000-4000-8000-000000000003';
  await cloud.prepareRestaurantOrdersPayCommit([{ restaurantOrderId: order3 }], saleOp3, 'INV-3');
  proof.recordConfirmedSaleSync(saleOp3, tenantA, 'q-sale-3');
  (globalThis as Record<string, unknown>).__forceOffline = true;
  await cloud.reconcilePendingOrderPay(order3, 'confirm_paid', tenantA);
  ok('reconcilePendingOrderPay(confirm_paid) keeps pending record when result is queued', cloud.getPendingOrderPay(order3, tenantA) !== null);
  let reqThrew = false;
  try {
    cloud.requestRestaurantPay({ ...request, orderId: order3, label: 'T3' }, tenantA);
  } catch {
    reqThrew = true;
  }
  ok('requestRestaurantPay blocks second charge and keeps pending record while queued', reqThrew && cloud.getPendingOrderPay(order3, tenantA) !== null);
  (globalThis as Record<string, unknown>).__forceOffline = false;
  queue.length = 0;
  await cloud.recoverPendingRestaurantPayments(tenantA, openState);
  ok('queued reconcile closes once online and clears pending record', cloud.getPendingOrderPay(order3, tenantA) === null);

  // 5. Failed sale sync: ZERO order_pay, not deleted even if local order looks paid/cancelled, blocks second payment
  (globalThis as Record<string, unknown>).__testOwner = tenantB;
  sentOrderPays.length = 0;
  const cart2 = [{ restaurantOrderId: order2 }];
  await cloud.prepareRestaurantOrdersPayCommit(cart2, saleOp2, 'INV-2');
  queue.push({ id: 'q-sale-2', type: 'invoice_create', status: 'failed', tenantId: tenantB, data: { operationId: saleOp2 } });
  await cloud.markRestaurantOrdersPaid(cart2, saleOp2);
  ok('markRestaurantOrdersPaid sends ZERO order_pay when sale failed', sentOrderPays.length === 0);
  await cloud.recoverPendingRestaurantPayments(tenantB, { tables: [], orders: [{ id: order2, orderType: 'table', tableId: 't2', status: 'paid', createdAt: '2026-12-11T00:00:00Z' }], items: [] });
  ok('failed sale sync preserves reconciliation record even if local order shows paid', cloud.getPendingOrderPay(order2, tenantB) !== null);
  ok('failed sale sync blocks second payment', await rejects(() => cloud.prepareRestaurantOrdersPayCommit(cart2, '22222222-0000-4000-8000-000000000099', 'INV-3')));

  // 6. Cross-session guard: recovery for tenantA does NOT run when active session is tenantB
  ok('reconcilePendingOrderPay rejects non-session tenant', await rejects(() => cloud.reconcilePendingOrderPay(order1, 'confirm_paid', tenantA)));

  assert.equal(fail, 0);
} catch (err) {
  console.error(err);
  fail++;
} finally {
  await server.close();
}

console.log(`Passed Cases: ${pass}\nFailed Cases: ${fail}`);
if (fail > 0) process.exit(1);
