// Scenarios for ledger-sections.test.ts, run on the REAL src/lib/cloud/profit-ledger-cloud.ts (or the module the runner
// points at with LEDGER_MODULE, used once to record the RED result on the old code).
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = globalThis;
const mod: any = await import(/* @vite-ignore */ g.__ledgerModule);
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { pass++; console.log(`PASS ${n}`); } else { fail++; console.log(`FAIL ${n} ${extra}`); } };

const refundLog = { action_type: 'partial_refund', entity_name: 'INV-1', created_at: '2026-12-08T08:00:00Z', metadata: { invoice_number: 'INV-1', refund_amount: 50, profit_reduction: 20 } };
const valuation = { source_type: 'purchase_return', variance_usd: 12, created_at: '2026-12-07T20:00:00Z' };
const movement = { movement_type: 'partial_refund', invoice_number: 'INV-1', product_id: 'P1', quantity_delta: 1, created_at: '2026-12-08T08:00:00Z' };
g.__tables = {
  activity_log: [refundLog], inventory_valuation_adjustments: [valuation], stock_movements: [movement],
  profit_records: [{ invoice_id: 'INV-1', gross_profit: 40, revenue: 100, recorded_at: '2026-12-07T10:00:00Z', reversed_at: null }],
  debts: [{ id: 'D1', invoice_id: 'INV-2', is_cash_debt: false }],
  debt_payments: [{ debt_id: 'D1', amount: 10, created_at: '2026-12-08T10:00:00Z' }],
  debt_writeoffs: [],
};
g.__fail = [];

// 1. a good fetch
const first = await mod.loadProfitLedgerCloud();
ok('L1 a good fetch reads every section (1 partial refund, 1 inventory adjustment, 1 movement, 1 snapshot, 1 payment)',
  first.partialRefunds?.length === 1 && first.inventoryAdjustments?.length === 1 && first.refundMovements?.length === 1
  && first.profitSnapshots?.length === 1 && first.payments.length === 1, JSON.stringify({ pr: first.partialRefunds?.length, ia: first.inventoryAdjustments?.length }));

// 2. the next fetch: the activity log and the valuation table fail, a new payment arrived
g.__fail = ['activity_log', 'inventory_valuation_adjustments'];
g.__tables.debt_payments.push({ debt_id: 'D1', amount: 5, created_at: '2026-12-09T10:00:00Z' });
mod.invalidateProfitLedgerCache();
const second = await mod.loadProfitLedgerCloud();
ok('L2 a failed optional read keeps the saved partial refund (was: emptied, the refund vanished from the reports)',
  second.partialRefunds?.length === 1 && second.partialRefunds[0].amountUsd === 50, JSON.stringify(second.partialRefunds));
ok('L3 a failed optional read keeps the saved inventory adjustment', second.inventoryAdjustments?.length === 1 && second.inventoryAdjustments[0].amountUsd === 12,
  JSON.stringify(second.inventoryAdjustments));
ok('L4 the sections that did load are fresh (2 payments now)', second.payments.length === 2, String(second.payments.length));
ok('L5 the failed sections are marked stale for the reports notice', JSON.stringify([...(second.staleSections ?? [])].sort()) === '["inventoryAdjustments","partialRefunds"]',
  JSON.stringify(second.staleSections));
const saved = JSON.parse(g.localStorage.getItem('posflow_profit_ledger_v1') || '{}');
ok('L6 the saved cache still holds the partial refund after the failed fetch', Array.isArray(saved.partialRefunds) && saved.partialRefunds.length === 1);

// 3. recovery: everything reads again -> fresh and not stale
g.__fail = [];
mod.invalidateProfitLedgerCache();
const third = await mod.loadProfitLedgerCloud();
ok('L7 after a good fetch nothing is stale', (third.staleSections ?? []).length === 0 && third.partialRefunds?.length === 1, JSON.stringify(third.staleSections));

// 4. another user on the device: a failed section never borrows the previous user's data
g.__userId = 'u2';
g.__fail = ['activity_log'];
const other = await mod.loadProfitLedgerCloud();
ok('L8 another user: a failed section is empty and stale, never the other user\'s refunds', (other.partialRefunds ?? []).length === 0
  && (other.staleSections ?? []).includes('partialRefunds'), JSON.stringify({ pr: other.partialRefunds, st: other.staleSections }));

// ---- Audit 2026-12-08: a CORE section (debts / payments / write-offs) that cannot be read is said out loud ----
// 5. first open of a user with no saved copy: each core table on its own
for (const [i, table] of ['debt_payments', 'debts', 'debt_writeoffs'].entries()) {
  g.__userId = `nocache${i}`;
  g.__fail = [table];
  const r = await mod.loadProfitLedgerCloud();
  ok(`L9.${i + 1} first open, ${table} unreadable, no saved copy: marked unavailable (was: a silent empty ledger)`,
    r?.coreStatus === 'unavailable' && r.payments.length === 0, JSON.stringify({ st: r?.coreStatus, p: r?.payments?.length, f: r?.fetchedAt }));
}
// 6. user u1 has a saved copy (L7): the memory copy is invalidated, the server fails -> the DISK copy with its real date
g.__userId = 'u1';
g.__fail = [];
mod.invalidateProfitLedgerCache();
const good = await mod.loadProfitLedgerCloud();
const savedAt = good.fetchedAt;
const savedPayments = good.payments.length;
for (const table of ['debt_payments', 'debts', 'debt_writeoffs']) {
  g.__fail = [table];
  mod.invalidateProfitLedgerCache();
  const r = await mod.loadProfitLedgerCloud();
  ok(`L10 ${table} unreadable with a saved copy: marked cached, dated on the saved copy (${savedAt}), its payments kept`,
    r?.coreStatus === 'cached' && r.fetchedAt === savedAt && r.payments.length === savedPayments,
    JSON.stringify({ st: r?.coreStatus, f: r?.fetchedAt, p: r?.payments?.length }));
}
const disk = JSON.parse(g.localStorage.getItem('posflow_profit_ledger_v1') || '{}');
ok('L11 the copy saved on the device is unchanged by the failures (not marked, same date)', disk.fetchedAt === savedAt
  && disk.coreStatus !== 'cached' && disk.coreStatus !== 'unavailable', JSON.stringify({ f: disk.fetchedAt, st: disk.coreStatus }));
// 7. the instant-open path: the saved copy is shown at once, the background fetch fails -> the open screen is told
const realNow = Date.now;
g.__fail = [];
mod.invalidateProfitLedgerCache();
await mod.loadProfitLedgerCloud();                       // fresh copy in memory
Date.now = () => realNow() + 60_000;                     // older than the cache TTL
g.__fail = ['debt_payments'];
const heard: any[] = [];
const sub = typeof mod.onProfitLedgerChange === 'function' ? mod.onProfitLedgerChange((l: any) => heard.push(l)) : null;
const shown = await mod.loadProfitLedgerCloud();
for (let i = 0; i < 50 && heard.length === 0; i++) await new Promise(r => setTimeout(r, 10));
ok('L12 instant open: the saved copy is shown at once', (shown?.coreStatus ?? 'fresh') === 'fresh' && shown.payments.length > 0);
ok('L13 ...and the failed background fetch reaches the open screen marked cached (was: never told)',
  heard.length === 1 && heard[0].coreStatus === 'cached' && heard[0].payments.length > 0, JSON.stringify(heard.map(h => h.coreStatus)));
// 8. recovery: the next fetch is fresh and the screen hears it
g.__fail = [];
heard.length = 0;
mod.invalidateProfitLedgerCache();
const back = await mod.loadProfitLedgerCloud();
ok('L14 recovery: fresh again, and the listener hears the fresh ledger', back?.coreStatus === 'fresh' && heard.some(h => h.coreStatus === 'fresh'),
  JSON.stringify({ st: back?.coreStatus, heard: heard.map(h => h.coreStatus) }));
sub?.();
Date.now = realNow;

g.__offline = true;
const offlineSaved = await mod.loadProfitLedgerCloud();
ok('Offline with saved ledger: show its date and mark it cached', offlineSaved.coreStatus === 'cached' && offlineSaved.fetchedAt === back.fetchedAt);
g.__userId = 'offline-first-open';
ok('Offline first open: ledger is visibly unavailable', (await mod.loadProfitLedgerCloud()).coreStatus === 'unavailable');
g.__localOnly = true;
ok('Local-only mode keeps its local ledger semantics', (await mod.loadProfitLedgerCloud()).coreStatus !== 'unavailable');
g.__offline = false;
g.__localOnly = false;
const heardAfterSwitch: any[] = [];
const stop = mod.onProfitLedgerChange((ledger: any) => heardAfterSwitch.push(ledger));
const previousLoad = mod.loadProfitLedgerCloud();
g.__userId = 'next-user';
const nextLoad = mod.loadProfitLedgerCloud();
await Promise.all([previousLoad, nextLoad]);
ok('Account change during refresh: only the active refresh is published and saved', heardAfterSwitch.length === 1
  && heardAfterSwitch[0].coreStatus === 'fresh' && JSON.parse(g.localStorage.getItem('posflow_profit_ledger_v1')).userId === 'next-user');
stop();

// D-50 (owner 2026-12-08): the Dashboard toast stays silent during a normal offline period; a failure while online is
// announced once per state; back to fresh clears it so the next failure is announced again.
{
  const decide = (mod as any).ledgerToastDecision;
  const has = typeof decide === 'function';
  const seq = (steps: Array<[string | undefined, boolean]>) => {
    let last: string | null = null; const shown: Array<string | null> = [];
    for (const [st, off] of steps) { const d = decide(st, off, last); last = d.last; shown.push(d.show); }
    return JSON.stringify(shown);
  };
  ok('T1 offline with a saved copy: no toast', has && seq([['cached', true]]) === '[null]');
  ok('T2 offline first open (no copy): no toast', has && seq([['unavailable', true]]) === '[null]');
  ok('T3 online fetch failure: one toast per state (cached, cached again silent)', has && seq([['cached', false], ['cached', false]]) === '["cached",null]');
  ok('T4 offline then online failure: the online failure is announced', has && seq([['cached', true], ['cached', false]]) === '[null,"cached"]');
  ok('T5 fresh clears: the next online failure is announced again', has && seq([['unavailable', false], ['fresh', false], ['unavailable', false]]) === '["unavailable",null,"unavailable"]');
}

g.__ledgerResult = { pass, fail };
