// Production-code test (owner 2026-12-08, sync log screenshot): a failed entry shows WHY it failed, a server refusal is
// labelled as refused (not a sync error), and the owner can hide one failed entry. REAL sync-history (Vite SSR; storage
// and events stubbed). The D-44 text is the exact server message from the live log of 2026-12-08 17:03:05 UTC.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'sync-history-reasons/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const eq = (n: string, a: unknown, e: unknown) => ok(n, a === e, `expected ${String(e)} got ${String(a)}`);
const D44 = 'رصيد USD في الدرج لا يكفي: المتاح 1390.00، المطلوب 2000.00 — سجّل تحويل عملة أولاً (D-44)';

async function main() {
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [{ find: /^\.\/(secure-storage|events)$/, replacement: STUBS }, { find: '@', replacement: path.join(ROOT, 'src') }] },
  });
  try {
    const sh = await server.ssrLoadModule('/src/lib/sync-history.ts');
    ok('the helpers exist', typeof sh.failedHistoryKind === 'function' && typeof sh.historyErrorText === 'function' && typeof sh.dismissFailedHistoryItem === 'function');
    if (typeof sh.failedHistoryKind !== 'function') return;

    // The owner's case: an online expense refused by the server (logDirectSync), not in the queue.
    sh.logDirectSync('exp-refused', 'expense_atomic', 'مصروف: rent', false, D44);
    sh.logDirectSync('exp-ok', 'expense_atomic', 'مصروف: rent', true);
    const items = sh.loadHistory() as { id: string; status: string; error?: string }[];
    const refused = items.find(i => i.id === 'exp-refused')!;
    eq('the refusal is stored as failed', refused.status, 'failed');
    eq('...it is a refusal, not a sync error', sh.failedHistoryKind(refused, false), 'refused');
    eq('...its reason is the server text', sh.historyErrorText(refused.error), D44);
    eq('a synced entry has no failure kind', sh.failedHistoryKind(items.find(i => i.id === 'exp-ok')!, false), null);
    eq('a failed entry still in the queue is an error (may be retried)', sh.failedHistoryKind(refused, true), 'error');
    eq('a network failure is an error', sh.failedHistoryKind({ status: 'failed', error: 'TypeError: Failed to fetch' }, false), 'error');
    eq('a failure with no reason is an error', sh.failedHistoryKind({ status: 'failed' }, false), 'error');
    eq('the Postgres code prefix is removed', sh.historyErrorText(`[P0001] ${D44}`), D44);
    eq('"Error: " is removed', sh.historyErrorText('Error: المبلغ يتجاوز الرصيد'), 'المبلغ يتجاوز الرصيد');
    ok('a long reason is cut at 300 characters', sh.historyErrorText('x'.repeat(400)).length === 301);

    // Dismiss: only a failed entry, only that one.
    eq('dismissing a synced entry does nothing', sh.dismissFailedHistoryItem('exp-ok'), false);
    eq('dismissing the refused entry removes it', sh.dismissFailedHistoryItem('exp-refused'), true);
    const after = (sh.loadHistory() as { id: string }[]).map(i => i.id);
    ok('...it is gone, the synced one stays', !after.includes('exp-refused') && after.includes('exp-ok'), after.join(','));
    eq('dismissing an unknown id does nothing', sh.dismissFailedHistoryItem('nope'), false);

    // Owner 2026-12-09: the queue-blocked bar shows a short plain reason (one kind per real server/network message).
    const kinds: [string, string][] = [
      [D44, 'drawer'],
      ['الوردية مغلقة: لا توجد وردية مفتوحة (F-20)', 'closedShift'],
      ['تحويل عملة في الوردية مرفوضة: التاريخ 2026-11-30 ضمن فترة محاسبية مغلقة (من 2026-11-01 إلى 2026-11-30)', 'closedPeriod'],
      ['subscription_required', 'subscription'],
      ['Operation timed out after 25s', 'timeout'],
      ['TypeError: Failed to fetch', 'network'],
      ['Insufficient stock for Cola: available 1, requested 3', 'stock'],
      ['غير مصرح', 'permission'],
      ['503 Service Unavailable', 'server'],
      ['المبلغ يجب أن يكون أكبر من الصفر', 'other'],
      ['', 'other'],
    ];
    for (const [msg, kind] of kinds) eq(`reason kind: ${msg || '(empty)'}`, sh.syncReasonKind(msg), kind);
  } finally {
    await server.close();
  }
  console.log(`sync-history-reasons: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
