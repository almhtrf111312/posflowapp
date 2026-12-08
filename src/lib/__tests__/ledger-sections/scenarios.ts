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

g.__ledgerResult = { pass, fail };
