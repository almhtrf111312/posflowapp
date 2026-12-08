// Production-code test, owner rule 2026-12-08 («المزامنة دائماً بالتسلسل... تبدأ القديمة أول وحدة... حسب تاريخ كل عملية»):
// the offline queue is uploaded one operation at a time, oldest first, by the time each operation was made (createdAt).
// The REAL sync-queue is loaded through Vite SSR; the "server" is a drawer that refuses a cash-out above its balance with
// the exact D-44 text, so a wrong order shows up as a refusal.
//  1. Owner example: last online the drawer held 500; offline +5000 deposit, then −1000 withdrawal: both post, deposit first.
//  2. 500 operations stored in random order run strictly oldest-first and never overlap.
//  3. A retry/immediate sync of ONE operation (targetOperationId) no longer jumps ahead of older pending operations.
//  4. An older operation that has not reached the server yet (transient error) makes a later D-44 refusal wait (pending,
//     no retry used) instead of parking it for manual reconciliation; the next run posts both in order.
//  5. Bounded: when the older operation is itself parked/terminal, the later D-44 refusal is parked as before (D-44).
//  7. A new operation made ONLINE while older ones wait is queued behind them (hasQueueBacklog), not sent ahead.
//  6. Each operation the server did not take is reported to the system log (error radar), the expected waits are not.
// 10. Owner rule 2026-12-09: a failed attempt is retried after 1, then 5 minutes (not on every background run); while it
//     waits the batch stops (nothing newer overtakes it) and no attempt is counted; a manual sync skips the wait; a
//     network failure is never counted.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'drawer-currency/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };

const d44 = (avail: number, need: number) =>
  `رصيد USD في الدرج لا يكفي: المتاح ${avail.toFixed(2)}، المطلوب ${need.toFixed(2)} — سجّل تحويل عملة أولاً (D-44)`;

type QOp = { id: string; type: string; status: string; retryCount: number; maxRetries: number; error?: string; errorClass?: string;
  createdAt: string; timestamp: string; tenantId: string; createdByUserId: string; data: Record<string, unknown> };

(async () => {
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
    const sq = await server.ssrLoadModule('/src/lib/sync-queue.ts');
    const T0 = Date.parse('2026-12-08T10:00:00Z');
    const clear = () => { for (const o of sq.loadQueue() as QOp[]) sq.removeFromQueue(o.id); };
    // Stored straight into the recovery keys, in the order given (not the time order), with the time each one was made.
    const put = (id: string, minute: number, data: Record<string, unknown>, extra: Partial<QOp> = {}) => {
      const at = new Date(T0 + minute * 60_000).toISOString();
      const op: QOp = { id, type: 'shift_transaction', status: 'pending', retryCount: 0, maxRetries: 3, createdAt: at, timestamp: at,
        tenantId: 'tenant-1', createdByUserId: 'user-1', data, ...extra };
      localStorage.setItem('posflow_sync_pending_' + id, JSON.stringify(op));
    };
    const byId = (id: string) => (sq.loadQueue() as QOp[]).find(o => o.id === id);
    // The clock moves on by `ms` (the retry wait is read with Date.now; the attempt time is written with new Date()).
    const realNow = Date.now.bind(Date);
    let skew = 0;
    Date.now = () => realNow() + skew;
    const age = (_id: string, ms: number) => { skew += ms; };
    const waitOf = (op?: QOp & { lastAttempt?: string }) => op?.lastAttempt ? sq.retryWaitRemaining(op, Date.parse(op.lastAttempt)) : -1;
    // The server's drawer: deposits add, withdrawals above the balance are refused with the D-44 text.
    const drawer = (start: number, log: string[], down: Set<string> = new Set()) => {
      let balance = start;
      return async (o: QOp) => {
        if (down.has(o.id)) throw new Error('خطأ عابر في الخادم');
        const amt = Number(o.data.amount);
        if (o.data.kind === 'out' && amt > balance + 0.005) throw new Error(d44(balance, amt));
        balance += o.data.kind === 'out' ? -amt : amt;
        log.push(o.id);
        return true;
      };
    };

    // ---- 1. Owner example ----
    clear();
    put('w-1000', 2, { kind: 'out', amount: 1000 });   // stored first, made second
    put('d-5000', 1, { kind: 'in', amount: 5000 });
    const log1: string[] = [];
    const r1 = await sq.processQueue(drawer(500, log1)) as { processed: number; failed: number };
    ok('1 owner example: both operations post', r1.processed === 2 && r1.failed === 0, JSON.stringify(r1));
    ok('1 ...the deposit (made first) is uploaded before the withdrawal', log1.join(',') === 'd-5000,w-1000', log1.join(','));
    ok('1 ...nothing left in the queue', (sq.loadQueue() as QOp[]).length === 0);

    // ---- 2. 500 operations, random storage order ----
    clear();
    const minutes = Array.from({ length: 500 }, (_, i) => i);
    for (let i = minutes.length - 1; i > 0; i--) { const j = (i * 7919 + 13) % (i + 1); [minutes[i], minutes[j]] = [minutes[j], minutes[i]]; }
    for (const m of minutes) put(`op-${String(m).padStart(3, '0')}`, m, { kind: 'in', amount: 1 });
    const seen: string[] = []; let running = 0, maxRunning = 0;
    const r2 = await sq.processQueue(async (o: QOp) => {
      running++; maxRunning = Math.max(maxRunning, running);
      await new Promise(res => setTimeout(res, 0));
      seen.push(o.id); running--; return true;
    }) as { processed: number };
    const sorted = [...seen].sort();
    ok('2 all 500 operations posted', r2.processed === 500 && seen.length === 500, String(r2.processed));
    ok('2 ...strictly oldest first', seen.every((id, i) => id === sorted[i]), seen.slice(0, 5).join(','));
    ok('2 ...one at a time (never two at once)', maxRunning === 1, String(maxRunning));

    // ---- 3. A targeted sync does not jump ahead of older operations ----
    clear();
    put('d-old', 1, { kind: 'in', amount: 5000 });
    put('w-new', 2, { kind: 'out', amount: 1000 });
    const log3: string[] = [];
    const r3 = await sq.processQueue(drawer(500, log3), 'w-new') as { processed: number; failed: number; targetSuccess?: boolean };
    ok('3 retrying the newer withdrawal first posts the older deposit, then it', log3.join(',') === 'd-old,w-new', log3.join(','));
    ok('3 ...the targeted operation is reported as posted', r3.targetSuccess === true && r3.failed === 0, JSON.stringify(r3));

    // ---- 4. Older operation not on the server yet: a later D-44 refusal waits ----
    clear();
    put('d-slow', 1, { kind: 'in', amount: 5000 });
    put('w-wait', 2, { kind: 'out', amount: 1000 });
    const log4: string[] = [];
    await sq.processQueue(drawer(500, log4, new Set(['d-slow'])));
    const w4 = byId('w-wait');
    ok('4 the withdrawal refused only because the older deposit is missing is NOT parked',
      !!w4 && w4.errorClass !== 'reconciliation' && w4.status === 'pending', JSON.stringify(w4));
    ok('4 ...and no retry is used up', !!w4 && w4.retryCount === 0, JSON.stringify(w4));
    age('d-slow', 61_000);
    const log4b: string[] = [];
    const r4 = await sq.processQueue(drawer(500, log4b)) as { processed: number; failed: number };
    ok('4 next run: deposit then withdrawal post, the queue is empty',
      log4b.join(',') === 'd-slow,w-wait' && r4.failed === 0 && (sq.loadQueue() as QOp[]).length === 0, `${log4b.join(',')} ${JSON.stringify(r4)}`);

    // ---- 5. Bounded: the older operation is parked for good -> the D-44 refusal is parked as before ----
    clear();
    put('d-dead', 1, { kind: 'in', amount: 5000 }, { status: 'failed', retryCount: 3, errorClass: 'terminal', error: 'مرفوض' });
    put('w-park', 2, { kind: 'out', amount: 1000 });
    await sq.processQueue(drawer(500, []));
    const w5 = byId('w-park');
    ok('5 with no older operation still on its way, a D-44 refusal is parked for manual reconciliation (D-44)',
      !!w5 && w5.errorClass === 'reconciliation' && w5.retryCount === w5.maxRetries && (w5.error || '').includes('(D-44)'), JSON.stringify(w5));

    // ---- 6. Every operation the server did not take is also written to the system log (error radar -> error_logs) ----
    await new Promise(res => setTimeout(res, 300));
    const er = await server.ssrLoadModule('/src/lib/error-radar.ts');
    const logs = er.getErrorRadarLogs() as { message: string; metadata?: Record<string, unknown> }[];
    const park = logs.find(l => l.message.startsWith('Sync reconciliation: shift_transaction'));
    ok('6 the parked D-44 refusal is in the error log with its reason and operation', !!park && park.message.includes('(D-44)')
      && park.metadata?.operation_id === 'w-park' && park.metadata?.kind === 'reconciliation', JSON.stringify(logs.map(l => l.message)));
    ok('6 a transient server error is logged as a retry', logs.some(l => l.message.startsWith('Sync retry: shift_transaction') && l.message.includes('خطأ عابر')));
    ok('6 the D-44 wait for an older operation is NOT logged as a failure', !logs.some(l => l.metadata?.operation_id === 'w-wait'));
    ok('6 ...and it is queued for sending to the server', (er.loadErrorRadarQueue() as unknown[]).length >= 2);

    // ---- 7. An operation made ONLINE while older ones wait goes into the queue behind them (second round, same day) ----
    clear();
    const st = globalThis as unknown as { __offline: boolean; __rpc: { fn: string }[] };
    ok('7 empty queue: no backlog', sq.hasQueueBacklog() === false);
    const cc = await server.ssrLoadModule('/src/lib/cloud/cashbox-cloud.ts');
    const fx = { shiftId: 's-1', fromCode: 'USD', fromAmount: 10, fromUsd: 10, toCode: 'TRY', toAmount: 340, toUsd: 10 };
    st.__rpc.length = 0;
    ok('7 no backlog, online: the exchange goes straight to the server', (await cc.recordShiftFxCloud({ ...fx, operationId: 'fx-direct' })) === 'done' && st.__rpc.some(r => r.fn === 'record_shift_fx_atomic'));
    put('d-wait', 1, { kind: 'in', amount: 5000 });
    ok('7 an older pending operation = backlog', sq.hasQueueBacklog() === true);
    let kicked = 0; (globalThis as unknown as { window: { dispatchEvent: (e: Event) => boolean } }).window.dispatchEvent = (e: Event) => { if (e.type === sq.SYNC_REQUEST_EVENT) kicked++; return true; };
    st.__rpc.length = 0;
    const q7 = await cc.recordShiftFxCloud({ ...fx, operationId: 'fx-behind' });
    ok('7 with a backlog the exchange is QUEUED, not sent ahead of the older operation', q7 === 'queued' && st.__rpc.length === 0, `${q7} ${st.__rpc.length}`);
    ok('7 ...it is in the queue with its id, and a sync was requested', (sq.loadQueue() as QOp[]).some(o => o.type === 'shift_fx' && o.data._operation_id === 'fx-behind') && kicked === 1, String(kicked));
    // a parked operation (reconciliation) is not a backlog
    clear();
    put('parked', 1, { kind: 'out', amount: 1 }, { status: 'failed', retryCount: 3, errorClass: 'reconciliation' });
    ok('7 an operation parked for manual reconciliation is not a backlog', sq.hasQueueBacklog() === false);
    clear();
    put('first-run', 1, { kind: 'in', amount: 10 });
    put('second-run', 2, { kind: 'in', amount: 10 });
    let calls = 0, active = 0, maxActive = 0;
    const slowPost = async () => {
      calls++;
      maxActive = Math.max(maxActive, ++active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return true;
    };
    await Promise.all([sq.processQueue(slowPost), sq.processQueue(slowPost)]);
    ok('8 concurrent queue starts never send two operations at once', maxActive === 1 && calls === 2, `${maxActive}/${calls}`);

    clear();
    put('old-deposit', 1, { kind: 'in', amount: 100 });
    put('new-close', 2, {}, { type: 'shift_close' });
    const sends: string[] = [];
    await sq.processQueue(async (op: QOp) => {
      sends.push(op.id);
      if (op.id === 'old-deposit') throw new Error('خطأ عابر في الخادم');
      return true;
    });
    ok('9 shift close waits behind a retryable older deposit', sends.join(',') === 'old-deposit'
      && byId('new-close')?.status === 'pending', sends.join(','));
    sends.length = 0;
    age('old-deposit', 61_000);
    await sq.processQueue(async (op: QOp) => { sends.push(op.id); return true; });
    ok('9 rerun sends the deposit before the shift close', sends.join(',') === 'old-deposit,new-close', sends.join(','));

    // 10: the retry wait (the clock starts again from the real time)
    clear();
    skew = 0;
    put('dep', 1, { kind: 'in', amount: 100 });
    put('later', 2, { kind: 'in', amount: 5 });
    const sent10: string[] = [];
    const failDep = async (op: QOp) => { sent10.push(op.id); if (op.id === 'dep') throw new Error('خطأ عابر في الخادم'); return true; };
    await sq.processQueue(failDep);
    ok('10 first failure: one attempt counted, the later one waits', byId('dep')?.retryCount === 1 && sent10.join(',') === 'dep'
      && byId('later')?.status === 'pending', `${sent10} ${JSON.stringify(byId('dep'))}`);
    ok('10 ...wait is 1 minute', waitOf(byId('dep')) === 60_000, String(waitOf(byId('dep'))));
    sent10.length = 0;
    const r10 = await sq.processQueue(failDep) as { processed: number; failed: number };
    ok('10 an automatic run inside the wait sends nothing and counts nothing', sent10.length === 0 && r10.processed === 0
      && byId('dep')?.retryCount === 1 && byId('later')?.status === 'pending', `${sent10} ${byId('dep')?.retryCount}`);
    age('dep', 61_000);
    await sq.processQueue(failDep);
    ok('10 after 1 minute it is tried again (2nd attempt), the later one still waits', byId('dep')?.retryCount === 2
      && sent10.join(',') === 'dep' && byId('later')?.status === 'pending', `${sent10} ${byId('dep')?.retryCount}`);
    ok('10 ...the next wait is 5 minutes', waitOf(byId('dep')) === 300_000, String(waitOf(byId('dep'))));
    sent10.length = 0;
    age('dep', 61_000);
    await sq.processQueue(failDep);
    ok('10 one minute is not enough for the 5-minute wait', sent10.length === 0 && byId('dep')?.retryCount === 2, `${sent10}`);
    const blk = sq.getQueueBlocker();
    ok('10 the bar names the failed operation, the 1 waiting behind it and the time left', blk?.operation.id === 'dep'
      && blk?.behind === 1 && blk.waitMs > 0 && blk.waitMs <= 240_000, JSON.stringify(blk && { id: blk.operation.id, behind: blk.behind, waitMs: blk.waitMs }));
    await sq.processQueue(async (op: QOp) => { sent10.push(op.id); return true; }, undefined, { manual: true });
    ok('10 a manual sync skips the wait and keeps the order', sent10.join(',') === 'dep,later' && (sq.loadQueue() as QOp[]).length === 0, `${sent10}`);
    ok('10 nothing holds the queue any more: no bar', sq.getQueueBlocker() === null);
    // a network failure is never counted (and sets no wait)
    clear();
    put('net', 1, { kind: 'in', amount: 1 });
    await sq.processQueue(async () => { throw new Error('Failed to fetch'); });
    ok('10 a network failure counts no attempt and sets no wait', byId('net')?.retryCount === 0 && byId('net')?.status === 'pending'
      && sq.retryWaitRemaining(byId('net')) === 0, JSON.stringify(byId('net')));
  } finally {
    await server.close();
  }
  console.log(`queue-order: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
