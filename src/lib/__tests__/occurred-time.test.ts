// W-19 (owner 2026-12-09: «التاريخ اللي راح ينحفظ على السحابة هو تاريخ كتابة الحركة، شو ما كانت»): every queued money
// operation, replayed later, sends the time it was MADE (its queue time) as `_occurred_at`; the server (migration
// 20261209010000, golden OCC cases) clamps it. An online call sends no time (the server time is the operation time).
// Runs the REAL sync-operation-processor, cashbox-cloud, products-cloud, invoices-cloud, purchase processors and manual
// debt RPC against the recording stub server of drawer-currency.test.ts.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { queuedOccurredAt, withOccurredAt } from '../occurred-at';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'drawer-currency/stubs.ts');
let passed = 0; let failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const eq = (n: string, a: unknown, e: unknown) => ok(n, a === e, `expected ${String(e)} got ${String(a)}`);

function pure() {
  const at = '2026-12-08T21:15:00.000Z';
  eq('A the queue time is the operation time', queuedOccurredAt({ createdAt: at, timestamp: '2026-12-09T08:00:00.000Z' }), at);
  eq('A an older item without createdAt uses its timestamp', queuedOccurredAt({ timestamp: at }), at);
  eq('A no or a broken time = null (the server uses now)', `${queuedOccurredAt({})}/${queuedOccurredAt({ createdAt: 'x' })}/${queuedOccurredAt(null)}`, 'null/null/null');
  const args = { _debt_id: 'd1', _amount: 2 };
  const withAt = withOccurredAt(args, '2026-12-08T21:15:00+00:00');
  eq('A the time is added to the RPC arguments (UTC ISO)', withAt._occurred_at, at);
  ok('A ...the caller\'s arguments are not changed', !('_occurred_at' in args));
  ok('A no time / a broken time adds no argument (the RPC call stays the old one)', !('_occurred_at' in withOccurredAt(args, null)) && !('_occurred_at' in withOccurredAt(args, 'nope')));
}

async function real() {
  const mem = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g.localStorage = {
    getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); }, clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null, get length() { return mem.size; },
  };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'node' }, configurable: true });
  if (!g.window) g.window = globalThis;
  for (const f of ['addEventListener', 'removeEventListener']) if (typeof g[f] !== 'function') g[f] = () => {};
  if (typeof g.dispatchEvent !== 'function') g.dispatchEvent = () => true;
  const st = globalThis as unknown as { __rpc: { fn: string; args: Record<string, unknown> }[]; __rpcError?: string };

  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^(\.\/|\.\.\/|@\/lib\/)(supabase-store|secure-storage|sync-history|demo-data|subscription-lock|cancellation-registry|data-epoch|events)$/, replacement: STUBS },
      { find: /^\.\/partners-cloud$/, replacement: STUBS },
      { find: /^@\/hooks\/(user-role-context|use-network-status|use-smart-toast)$/, replacement: STUBS },
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  try {
    const sop = await server.ssrLoadModule('/src/lib/cloud/sync-operation-processor.ts');
    const cc = await server.ssrLoadModule('/src/lib/cloud/cashbox-cloud.ts');
    const mdr = await server.ssrLoadModule('/src/lib/cloud/manual-debt-rpc.ts');
    const AT = '2026-12-08T21:15:00.000Z';
    const op = (type: string, data: Record<string, unknown>) => ({ id: crypto.randomUUID(), type, data, status: 'pending', retryCount: 0, maxRetries: 3, timestamp: AT, createdAt: AT });
    // Replays one queued operation; returns the RPC the server received (a server "refusal" after it is irrelevant here).
    const replay = async (type: string, data: Record<string, unknown>) => {
      st.__rpc.length = 0;
      try { await sop.processGenericQueuedOperation(op(type, data)); } catch { /* the stub answers null: only the request matters */ }
      return st.__rpc[st.__rpc.length - 1];
    };
    const cases: Array<[string, string, Record<string, unknown>]> = [
      ['close_cash_shift_atomic', 'shift_close', { shiftId: 'shift-1', actualBalance: 100 }],
      ['add_expense_atomic', 'expense', { id: 'exp-legacy-0001', amount: 5, expense_type: 'rent' }],
      ['add_expense_atomic', 'expense_atomic', { uniqueKey: 'u', _operation_id: 'exp-op-000001', _expense_type: 'rent', _amount: 5, _shift_id: 'shift-1' }],
      ['record_debt_payment_atomic', 'debt_payment', { debtId: 'debt-1', amount: 2, operationId: 'pay-op-000001', shiftId: 'shift-1' }],
      ['issue_store_credit_atomic', 'store_credit_op', { kind: 'issue', operationId: 'cr-op-000001', amount: 5, customerId: 'c1' }],
      ['apply_store_credit_to_debt_atomic', 'store_credit_op', { kind: 'apply', operationId: 'cr-op-000002', amount: 5, debtId: 'd1' }],
      ['payout_store_credit_atomic', 'store_credit_op', { kind: 'payout', operationId: 'cr-op-000003', amount: 5, customerId: 'c1', shiftId: 'shift-1' }],
      ['partner_withdrawal_atomic', 'partner_withdrawal', { partnerId: 'p1', amount: 1, withdrawalType: 'capital', operationId: 'pw-op-000001' }],
      ['writeoff_debt_atomic', 'debt_writeoff', { debtId: 'debt-1', reason: 'bad', operationId: 'wo-op-000001' }],
      ['delete_expense_atomic', 'expense_reverse', { id: 'exp-1', shiftId: 'shift-1' }],
      ['record_shift_movement_atomic', 'shift_transaction', { id: '11111111-1111-4111-8111-111111111111', shift_id: 'shift-1', type: 'deposit_capital', amount: 7 }],
      ['adjust_stock_atomic', 'sale', { _operation: 'product_update', id: 'prod-1', updates: { quantity: 9 }, stock: { operationId: 'adj-op-000001', quantity: 9, seen: 10 } }],
    ];
    for (const [fn, type, data] of cases) {
      const call = await replay(type, data);
      ok(`B ${type}${data.kind ? `/${data.kind}` : ''} replays ${fn} with the time it was made`, call?.fn === fn && call.args._occurred_at === AT, JSON.stringify(call));
    }
    const driverCall = await replay('restaurant_driver', { fn: 'restaurant_driver_settle_atomic', args: { _id: 'driver-pay', _units: 3 } });
    ok('B driver settlement carries its original queue time', driverCall?.fn === 'restaurant_driver_settle_atomic' && driverCall.args._occurred_at === AT);
    st.__rpcError = 'الوردية مغلقة';
    let driverRefusal = '';
    try { await sop.processGenericQueuedOperation(op('restaurant_driver', { fn: 'restaurant_driver_settle_atomic', args: { _id: 'driver-pay' } })); }
    catch (e) { driverRefusal = String(e); }
    delete st.__rpcError;
    ok('B closed-shift driver payout is parked for reconciliation (F-20)', driverRefusal.includes('(F-20)'));
    const fx = await replay('shift_fx', { uniqueKey: 'u', _operation_id: 'fx-op-000001', _shift_id: 'shift-1', _occurred_at: AT });
    ok('B shift_fx keeps the time it carried since D-51', fx?.fn === 'record_shift_fx_atomic' && fx.args._occurred_at === AT, JSON.stringify(fx));

    // Refunds and purchases are replayed by CloudSyncProvider through these helpers, with queuedOccurredAt(operation).
    const inv = await server.ssrLoadModule('/src/lib/cloud/invoices-cloud.ts');
    const pq = await server.ssrLoadModule('/src/lib/cloud/purchase-queue-processor.ts');
    st.__rpc.length = 0;
    await inv.refundInvoicePartialCloud('INV-1', [{ productId: 'p1', productName: 'P', quantity: 1, quantityToRefund: 1, unitPrice: 10, costPrice: 6 }], 'pr-op-000001', 'shift-1', AT).catch(() => null);
    const pr = st.__rpc.find((c) => c.fn === 'refund_invoice_partial_atomic');
    ok('B a queued partial refund replays with the time it was made', pr?.args._occurred_at === AT, JSON.stringify(st.__rpc));
    st.__rpc.length = 0;
    await inv.refundInvoiceCloud('INV-2', 'offline-sync', 'shift-1', AT).catch(() => null);
    const fr = st.__rpc.find((c) => c.fn === 'refund_invoice_atomic');
    ok('B a queued full refund replays with the time it was made', fr?.args._occurred_at === AT, JSON.stringify(st.__rpc));
    st.__rpc.length = 0;
    await pq.processQuickPurchaseFromQueue({ operationId: '33333333-3333-4333-8333-333333333333', paymentMethod: 'cash', productName: 'Q', quantity: 1, costPrice: 1 }, AT).catch(() => null);
    const qp = st.__rpc.find((c) => c.fn === 'process_quick_purchase_atomic');
    ok('B a queued quick purchase replays with the time it was made', qp?.args._occurred_at === AT, JSON.stringify(st.__rpc));
    st.__rpc.length = 0;
    await inv.refundInvoicePartialCloud('INV-3', [{ productId: 'p1', productName: 'P', quantity: 1, quantityToRefund: 1, unitPrice: 10, costPrice: 6 }], 'pr-op-000002', 'shift-1').catch(() => null);
    const online = st.__rpc.find((c) => c.fn === 'refund_invoice_partial_atomic');
    ok('C an online partial refund sends no time', !!online && !('_occurred_at' in online.args), JSON.stringify(st.__rpc));

    const expenseCache = await server.ssrLoadModule('/src/lib/cloud/expenses-cloud.ts');
    const pendingDriverExpense = { id: 'driver-local-one', type: 'transport', typeLabel: 'Driver',
      category: 'operational', amount: 8, date: '2026-12-11', month: '2026-12', createdAt: AT,
      distributions: [], originalCurrency: 'SAR', originalAmount: 40, exchangeRate: 5 };
    expenseCache.rememberPendingExpense(pendingDriverExpense);
    expenseCache.rememberPendingExpense(pendingDriverExpense);
    const pendingDriverRows = expenseCache.loadExpensesLocally() || [];
    ok('B a queued driver expense appears once locally with its original currency',
      pendingDriverRows.filter((row: { id: string }) => row.id === 'driver-local-one').length === 1
      && pendingDriverRows.find((row: { id: string }) => row.id === 'driver-local-one')?.originalAmount === 40);

    // Online calls send no time: the server time IS the operation time (and the call matches older servers).
    st.__rpc.length = 0;
    await cc.writeShiftTransactionRow({ id: '22222222-2222-4222-8222-222222222222', shift_id: 'shift-1', type: 'deposit_capital', amount: 3 });
    ok('C an online drawer movement sends no time', st.__rpc.length === 1 && !('_occurred_at' in st.__rpc[0].args), JSON.stringify(st.__rpc[0]));
    const sent: Record<string, unknown>[] = [];
    const client = { rpc: async (_f: string, a: Record<string, unknown>) => { sent.push(a); return { data: { id: a._id }, error: null }; } };
    await mdr.submitManualDebt(client, { id: 'md-1', customer_name: 'C', total_debt: 3 });
    await mdr.submitManualDebt(client, { id: 'md-1', customer_name: 'C', total_debt: 3 }, AT);
    ok('C a manual debt made online sends no time; its queued replay sends the time it was made',
      !('_occurred_at' in sent[0]) && sent[1]._occurred_at === AT, JSON.stringify(sent));
  } finally {
    await server.close();
  }
}

(async () => {
  pure();
  await real();
  console.log(`Passed Cases: ${passed}`);
  console.log(`Failed Cases: ${failed}`);
  console.log(`${failed ? 'FAIL' : 'PASS'} occurred-time: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL occurred-time crashed:', e); process.exit(1); });
