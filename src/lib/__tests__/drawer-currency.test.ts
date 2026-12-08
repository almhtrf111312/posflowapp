// Production-code test, D-44 (owner decision 2026-12-07 «رفض + صرف عملة»): a cash-out never takes a currency below zero in
// an open drawer. The server refuses it (migration 20261207120000, "(D-44)"); the app side tested here:
//  A. drawer-currency (pure): the device's balance per currency (same formula as the server), the refusal text, recognition.
//  B. store-credit-op: an offline cash payout the device's open shift cannot cover is refused, never queued.
//  C. REAL cashbox-store / cashbox-cloud / sync-operation-processor / sync-queue (Vite SSR, network stubbed):
//     - activeShiftCurrencyRefusal: only for this device's open shift; another drawer is left to the server;
//     - currency exchange (recordShiftFxCloud): offline it is queued as 'shift_fx' with its operation id, refused first when
//       the shift does not hold the amount given out; a fetch failure queues it too; a server refusal is thrown, not queued;
//     - its replay calls record_shift_fx_atomic with the original arguments; a closed drawer is parked with (F-20);
//     - processQueue parks a "(D-44)" refusal for manual reconciliation like "(F-20)" (not retried), other errors retry,
//       and the owner's retry after an exchange posts it.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DRAWER_CURRENCY_TAG, drawerCurrencyBalance, drawerCurrencyRefusal, drawerCurrencyRefusalMessage, isDrawerCurrencyRefusal,
  isReconciliationRefusal,
} from '../drawer-currency';
import { submitCreditOperation, type CreditOpData } from '../store-credit-op';
import type { ShiftCurrenciesMap } from '../cashbox-store';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'drawer-currency/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const eq = (n: string, a: unknown, e: unknown) => ok(n, a === e, `expected ${String(e)} got ${String(a)}`);
const rejects = async (p: Promise<unknown>): Promise<string | null> => { try { await p; return null; } catch (e) { return String((e as Error)?.message ?? e); } };

// The exact text the server raises (trigger guard_drawer_currency_not_negative).
const SERVER_D44 = 'رصيد TRY في الدرج لا يكفي: المتاح 0.00، المطلوب 340.00 — سجّل تحويل عملة أولاً (D-44)';

async function pure() {
  // ---- A. drawer-currency ----
  ok('A the server refusal is recognised', isDrawerCurrencyRefusal(SERVER_D44));
  ok('A the server refusal with a Postgres code prefix is recognised', isDrawerCurrencyRefusal(`[P0001] ${SERVER_D44}`));
  ok('A another refusal is not D-44', !isDrawerCurrencyRefusal('المبلغ يتجاوز الرصيد') && !isDrawerCurrencyRefusal(undefined));
  ok('A reconciliation: D-44 and F-20 are parked', isReconciliationRefusal(SERVER_D44) && isReconciliationRefusal('الوردية مغلقة (F-20)'));
  ok('A reconciliation: a network or business error is not parked', !isReconciliationRefusal('Failed to fetch') && !isReconciliationRefusal('رفض الخادم'));

  const drawer: ShiftCurrenciesMap = {
    USD: { opening: 100, sales: 0, expenses: 0, deposits: 0, withdrawals: 0 },
  };
  eq('A USD balance = opening 100', drawerCurrencyBalance(drawer, 'USD'), 100);
  eq('A a currency the drawer never held is 0', drawerCurrencyBalance(drawer, 'TRY'), 0);
  eq('A unknown totals (no shift data) = null, the server decides', drawerCurrencyBalance(null, 'USD'), null);
  eq('A the code is matched case-insensitively', drawerCurrencyBalance({ try: { opening: 5, sales: 0, expenses: 0, deposits: 0, withdrawals: 0 } }, 'TRY'), 5);
  const r1 = drawerCurrencyRefusal(drawer, 'TRY', 340);
  ok('A owner example: 340 TRY from a drawer holding no TRY is refused with (D-44)', !!r1 && r1.includes(DRAWER_CURRENCY_TAG) && r1.includes('TRY'), r1 || '');
  eq('A ...the text is the server\'s', r1, SERVER_D44);
  // After the exchange 20 USD -> 680 TRY (fx_out USD 20, fx_in TRY 680): USD 80, TRY 680.
  const afterFx: ShiftCurrenciesMap = {
    USD: { opening: 100, sales: 0, expenses: 0, deposits: 0, withdrawals: 20 },
    TRY: { opening: 0, sales: 0, expenses: 0, deposits: 680, withdrawals: 0 },
  };
  eq('A after the exchange the 340 TRY expense passes', drawerCurrencyRefusal(afterFx, 'TRY', 340), null);
  eq('A exactly the balance passes', drawerCurrencyRefusal(afterFx, 'TRY', 680), null);
  eq('A half a cent over still passes (server tolerance)', drawerCurrencyRefusal(afterFx, 'TRY', 680.004), null);
  ok('A one cent over is refused', drawerCurrencyRefusal(afterFx, 'TRY', 680.01) !== null);
  ok('A 81 USD from 80 USD is refused', (drawerCurrencyRefusal(afterFx, 'USD', 81) || '').includes('USD'));
  const spent: ShiftCurrenciesMap = { TRY: { opening: 0, sales: 100, expenses: 60, deposits: 0, withdrawals: 30 } };
  eq('A balance = opening + sales + deposits - expenses - withdrawals', drawerCurrencyBalance(spent, 'TRY'), 10);
  eq('A unknown totals never refuse', drawerCurrencyRefusal(undefined, 'TRY', 1e9), null);
  eq('A a zero amount never refuses', drawerCurrencyRefusal(drawer, 'TRY', 0), null);
  ok('A a negative balance is shown as 0 available', drawerCurrencyRefusalMessage('try', -5, 2).includes('المتاح 0.00'));

  // ---- B. store-credit-op ----
  const base: CreditOpData = { kind: 'payout', operationId: 'op-payout-0001', amount: 10, customerId: 'c1', shiftId: 's1', currency: 'TRY', currencyAmount: 340 };
  const queued: CreditOpData[] = []; const mirrored: CreditOpData[] = [];
  const deps = (offline: boolean, refusal: string | null, rpcError: unknown = null) => ({
    offline: () => offline,
    rpc: async () => { if (rpcError instanceof Error) throw rpcError; return { error: rpcError }; },
    enqueue: (d: CreditOpData) => { queued.push(d); },
    onLocalPayout: (d: CreditOpData) => { mirrored.push(d); },
    localDrawerRefusal: () => refusal,
  });
  const e1 = await rejects(submitCreditOperation(base, deps(true, SERVER_D44)));
  ok('B offline payout the shift cannot cover: refused with (D-44)', !!e1 && e1.includes('(D-44)'), e1 || '');
  ok('B ...nothing queued, the local drawer untouched', queued.length === 0 && mirrored.length === 0);
  eq('B offline payout the shift covers: queued', await submitCreditOperation(base, deps(true, null)), 'queued');
  ok('B ...queued once with its id and mirrored once', queued.length === 1 && queued[0].operationId === base.operationId && mirrored.length === 1);
  const e2 = await rejects(submitCreditOperation({ ...base, operationId: 'op-payout-0002' }, deps(false, SERVER_D44, new TypeError('Failed to fetch'))));
  ok('B a payout that never reached the server is checked before queueing', !!e2 && e2.includes('(D-44)') && queued.length === 1);
  let checked = false;
  const online = { ...deps(false, null), localDrawerRefusal: () => { checked = true; return SERVER_D44; } };
  eq('B online the server decides (the device check is not used)', await submitCreditOperation({ ...base, operationId: 'op-payout-0003' }, online), 'done');
  ok('B ...the device check was not called online', !checked);
  eq('B an issue (no cash) is never checked', await submitCreditOperation({ kind: 'issue', operationId: 'op-issue-00001', amount: 5, customerId: 'c1' }, { ...deps(true, SERVER_D44) }), 'queued');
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
  const st = globalThis as unknown as { __offline: boolean; __rpc: { fn: string; args: Record<string, unknown> }[]; __rpcError?: string; __rpcDown?: boolean };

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
    const cs = await server.ssrLoadModule('/src/lib/cashbox-store.ts');
    const sq = await server.ssrLoadModule('/src/lib/sync-queue.ts');
    const cc = await server.ssrLoadModule('/src/lib/cloud/cashbox-cloud.ts');
    const sop = await server.ssrLoadModule('/src/lib/cloud/sync-operation-processor.ts');
    type QOp = { id: string; type: string; status: string; retryCount: number; maxRetries: number; error?: string; errorClass?: string; data: Record<string, unknown> };
    const queue = (): QOp[] => sq.loadQueue() as QOp[];
    const fxOps = () => queue().filter(o => o.type === 'shift_fx');

    // ---- C1. the device's own open shift ----
    const sh = cs.openShift(100, 'user-1', 'Owner') as { id: string };
    ok('C1 340 TRY from this device\'s shift holding no TRY is refused (D-44)', String(cs.activeShiftCurrencyRefusal(sh.id, 'TRY', 340)).includes('(D-44)'));
    eq('C1 100 USD from a shift opened with 100 USD passes', cs.activeShiftCurrencyRefusal(sh.id, 'USD', 100), null);
    ok('C1 100.01 USD is refused', cs.activeShiftCurrencyRefusal(sh.id, 'USD', 100.01) !== null);
    eq('C1 another drawer (the general drawer) is left to the server', cs.activeShiftCurrencyRefusal('general-drawer-id', 'TRY', 340), null);
    eq('C1 no drawer: nothing to check here', cs.activeShiftCurrencyRefusal(null, 'TRY', 340), null);

    // ---- C2. currency exchange offline ----
    st.__offline = true;
    const fx = (from: string, fromAmount: number, fromUsd: number, to: string, toAmount: number, toUsd: number, operationId: string) =>
      cc.recordShiftFxCloud({ shiftId: sh.id, fromCode: from, fromAmount, fromUsd, toCode: to, toAmount, toUsd, operationId });
    const e1 = await rejects(fx('TRY', 680, 20, 'USD', 20, 20, 'fx-op-000001'));
    ok('C2 offline exchange giving out TRY the shift does not hold is refused (D-44)', !!e1 && e1.includes('(D-44)'), e1 || '');
    eq('C2 ...nothing queued', fxOps().length, 0);
    eq('C2 offline exchange 20 USD -> 680 TRY is queued', await fx('USD', 20, 20, 'TRY', 680, 20, 'fx-op-000002'), 'queued');
    const q1 = fxOps();
    ok('C2 ...one shift_fx with its operation id and drawer, no RPC sent',
      q1.length === 1 && q1[0].data._operation_id === 'fx-op-000002' && q1[0].data._shift_id === sh.id && st.__rpc.length === 0);
    const at = Date.parse(String(q1[0]?.data._occurred_at));
    ok('C2 ...carrying the time the exchange happened (_occurred_at, now), so the server dates it then, not at sync',
      Number.isFinite(at) && Math.abs(Date.now() - at) < 60_000, String(q1[0]?.data._occurred_at));
    eq('C2 pressing again with the same id does not queue it twice', (await fx('USD', 20, 20, 'TRY', 680, 20, 'fx-op-000002'), fxOps().length), 1);
    // The dialog mirrors the exchange in the local shift (fx_out USD 20, fx_in TRY 680).
    cs.addWithdrawalFromShift(20, 'USD', 20);
    cs.addDepositToShift(20, 'TRY', 680);
    eq('C2 after the exchange the 340 TRY expense passes on the device', cs.activeShiftCurrencyRefusal(sh.id, 'TRY', 340), null);
    ok('C2 ...but 681 TRY is still refused', cs.activeShiftCurrencyRefusal(sh.id, 'TRY', 681) !== null);
    ok('C2 ...and USD is now 80 (81 refused)', cs.activeShiftCurrencyRefusal(sh.id, 'USD', 81) !== null && cs.activeShiftCurrencyRefusal(sh.id, 'USD', 80) === null);

    // ---- C3. online: fetch failure queues, a server refusal is thrown ----
    st.__offline = false; st.__rpcDown = true;
    eq('C3 a request that never reached the server is queued', await fx('USD', 10, 10, 'TRY', 340, 10, 'fx-op-000003'), 'queued');
    eq('C3 ...two exchanges queued', fxOps().length, 2);
    // The next two cases are about the ONLINE path with nothing waiting; since 2026-12-08 an online operation queues behind older
    // waiting ones, so the two exchanges queued above are set aside for them and put back afterwards (same ids, same data).
    const waiting = queue();
    for (const o of waiting) sq.removeFromQueue(o.id);
    st.__rpcDown = false; st.__rpcError = 'رصيد USD في الدرج لا يكفي: المتاح 70.00، المطلوب 500.00 — سجّل تحويل عملة أولاً (D-44)';
    const e2 = await rejects(fx('USD', 500, 500, 'TRY', 17000, 500, 'fx-op-000004'));
    ok('C3 the server refusal is shown, not queued', !!e2 && e2.includes('(D-44)') && fxOps().length === 0, e2 || '');
    st.__rpcError = undefined;
    eq('C3 online success', await fx('USD', 1, 1, 'TRY', 34, 1, 'fx-op-000005'), 'done');
    const onlineCall = st.__rpc.filter((c: { fn: string; args: Record<string, unknown> }) => c.args?._operation_id === 'fx-op-000005').pop();
    ok('C3 ...an online exchange sends no time (the server time is the exchange time)', !!onlineCall && !('_occurred_at' in onlineCall.args), JSON.stringify(onlineCall));
    for (const o of waiting) localStorage.setItem('posflow_sync_pending_' + o.id, JSON.stringify(o));
    eq('C3 ...the two waiting exchanges are back in the queue', fxOps().length, 2);

    // ---- C4. replay ----
    st.__rpc.length = 0;
    const op = fxOps()[0];
    ok('C4 replay posts the exchange', await sop.processGenericQueuedOperation(op) === true);
    const call = st.__rpc[0];
    ok('C4 ...through record_shift_fx_atomic with the original arguments (no queue key)',
      call?.fn === 'record_shift_fx_atomic' && call.args._operation_id === 'fx-op-000002' && call.args._from_ccy === 'USD'
      && call.args._to_amount === 680 && call.args._shift_id === sh.id && !('uniqueKey' in call.args), JSON.stringify(call));
    ok('C4 ...and with the time it happened, not the sync time', call?.args?._occurred_at === op.data._occurred_at && !!op.data._occurred_at, JSON.stringify(call?.args));
    st.__rpcError = 'لا توجد وردية مفتوحة';
    const e3 = await rejects(sop.processGenericQueuedOperation(op));
    ok('C4 a drawer closed before the exchange synced is parked with (F-20)', !!e3 && e3.includes('(F-20)'), e3 || '');
    st.__rpcError = SERVER_D44;
    const e4 = await rejects(sop.processGenericQueuedOperation(op));
    ok('C4 a D-44 refusal of the replay keeps its (D-44) text', !!e4 && e4.includes('(D-44)'), e4 || '');
    st.__rpcError = undefined;

    // ---- C5. processQueue parks D-44 like F-20 ----
    for (const o of queue()) sq.removeFromQueue(o.id);
    const exp = sq.addToQueue('expense_atomic', { _operation_id: 'exp-1' }, 10) as QOp;
    const wd = sq.addToQueue('partner_withdrawal', { operationId: 'wd-1' }, 10) as QOp;
    const pay = sq.addToQueue('debt_payment', { operationId: 'pay-1' }, 10) as QOp;
    const r = await sq.processQueue(async (o: QOp) => {
      if (o.id === exp.id) throw new Error(SERVER_D44);
      if (o.id === wd.id) throw new Error('سحب شريك مؤجل وورديته مغلقة (F-20)');
      throw new Error('خطأ عابر في الخادم');
    }) as { processed: number; failed: number };
    const byId = (id: string) => queue().find(o => o.id === id)!;
    const pe = byId(exp.id), pw = byId(wd.id), pp = byId(pay.id);
    ok('C5 a (D-44) refusal is parked for manual reconciliation',
      pe.status === 'failed' && pe.errorClass === 'reconciliation' && pe.retryCount === pe.maxRetries && (pe.error || '').includes('(D-44)'), JSON.stringify(pe));
    ok('C5 a (F-20) refusal is still parked the same way', pw.errorClass === 'reconciliation' && pw.retryCount === pw.maxRetries);
    ok('C5 another error is retried later (not parked)', pp.errorClass !== 'reconciliation' && pp.retryCount < pp.maxRetries, JSON.stringify(pp));
    ok('C5 the batch went on after the parked operations (3 failed, none lost)', r.failed === 3 && queue().length === 3);
    const pending = (sq.getPendingOperations() as QOp[]).map(o => o.id);
    ok('C5 parked operations are not picked up again by the next run', !pending.includes(exp.id) && !pending.includes(wd.id) && pending.includes(pay.id));
    // The owner records the exchange, then retries the parked expense: it posts.
    ok('C5 the owner\'s retry puts it back', sq.resetOperationForRetry(exp.id) === true && byId(exp.id).errorClass === undefined);
    const r2 = await sq.processQueue(async (o: QOp) => { if (o.id === exp.id) return true; throw new Error('خطأ عابر في الخادم'); }, exp.id) as { targetSuccess?: boolean };
    ok('C5 ...and after the exchange it is posted and leaves the queue', r2.targetSuccess === true && !queue().some(o => o.id === exp.id));
  } finally {
    await server.close();
  }
}

(async () => {
  await pure();
  await real();
  console.log(`Passed Cases: ${passed}`);
  console.log(`Failed Cases: ${failed}`);
  console.log(`${failed ? 'FAIL' : 'PASS'} drawer-currency: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL drawer-currency crashed:', e); process.exit(1); });
