#!/usr/bin/env node
/**
 * FINANCE GATE (G1) — docs/FINANCE_LAW.md §5.
 *
 *   npm run finance:check
 *
 * Runs every registered financial test with tsx, fails on any non-zero exit or "FAIL" result, and refuses to pass
 * while an unclassified test file exists (so a new test cannot silently stay outside the gate).
 *
 * kind = 'production' → the test imports and runs real application code: valid evidence for the law.
 * kind = 'model'      → the test re-implements logic itself: proves the spec is consistent, NOT that production conforms (KD-02).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = path.join(ROOT, 'src/lib/__tests__');
// Import the same tsx loader directly: the CLI opens an unnecessary IPC socket (blocked in isolated runners).

const REGISTERED = [
  { file: 'restaurant-fees.test.ts', kind: 'production', covers: 'Restaurant fee creation, cache handoff, concurrent and offline retries' },
  { file: 'financial-parity.test.ts', kind: 'production', covers: 'Offline invoice, payment, customer and debt parity' },
  { file: 'financial-followup.test.ts', kind: 'production', covers: 'Supplier pages, partner expense opt-out, payment reports, complete exports and refund permissions' },
  { file: 'restaurant-pay-recovery.test.ts', kind: 'production', covers: 'Table checkout handoff, pending sale recovery and duplicate payment prevention' },
  { file: 'restaurant-pos-draft.test.ts', kind: 'production', covers: 'Table draft isolation and retries at the POS' },
  { file: 'restaurant-lan-runtime.test.ts', kind: 'production', covers: 'LAN native journal boundary: durability, serialized host queue, waiter outbox, no waiter cloud uploads, restart, late cloud refusal and epoch stop (transport mocked)' },
  { file: 'restaurant-lan.test.ts', kind: 'production', covers: 'LAN order authority: exactly-once replay, owner menu, paired waiter permissions, checkout lock, terminal order states, restart and durable outbox' },
  { file: 'financial-precision.test.ts', kind: 'production', covers: 'money-engine: rounding, conversion, precise arithmetic' },
  { file: 'profit-engine.test.ts', kind: 'production', covers: 'profit-engine: realized/pending profit, write-offs, ranges' },
  { file: 'invoice-profit.test.ts', kind: 'production', covers: 'invoice-profit: invoice profit metrics' },
  { file: 'report-metrics.test.ts', kind: 'production', covers: 'report-metrics: net sales, revenue, unit cost, profit, inventory valuation line (ACC-08), returns rows with partial refunds (ACC-09)' },
  { file: 'pos-currency-scope.test.ts', kind: 'production', covers: 'POS currency scope: cart/catalog currency isolation' },
  { file: 'manual-debt-rpc.test.ts', kind: 'production', covers: 'manual debt RPC through the Supabase SDK and server refusal propagation' },
  { file: 'debt-fx.test.ts', kind: 'production', covers: 'debt-fx: foreign-currency debts credited at the invoice rate (F-27)' },
  { file: 'expense-reversal.test.ts', kind: 'production', covers: 'profit-engine: reversed expenses count until the reversal date (audit U6)' },
  { file: 'partner-fx.test.ts', kind: 'production', covers: 'partner-fx: partner withdrawals in any currency (D-10), 8 decimals like the server (F-02), no delete of a partner with money (invariant 3, D-41)' },
  { file: 'currency-symbols.test.ts', kind: 'production', covers: 'currency symbol resolution' },
  { file: 'currency-guard.test.ts', kind: 'production', covers: 'money-engine: a new operation in a currency that is not set up is refused, never converted at rate 1 (F-05)' },
  { file: 'drawer-expense-marks.test.ts', kind: 'production', covers: 'drawer-expense-marks: an expense reversed offline gives its cash back to the local drawer exactly once (local = cloud)' },
  { file: 'store-credit-op.test.ts', kind: 'production', covers: 'store-credit-op: one operation id per action across retries and the offline queue; refusals are not queued (invariants 3-4)' },
  { file: 'general-drawer.test.ts', kind: 'production', covers: 'D-35: a cash operation without a shift goes to the general drawer unless the owner requires a shift (cashiers by default)' },
  { file: 'cashbox-shift-adopt.test.ts', kind: 'production', covers: 'shift-adopt: a shift open in the cloud is adopted on another device; expected cash follows the server (F-18)' },
  { file: 'live-update-signature.test.ts', kind: 'production', covers: 'Live Update: the embedded public key and the frozen canonical format accept a genuine CI-signed bundle and reject every tampered field (W-8)' },
  { file: 'live-update-logic.test.ts', kind: 'production', covers: 'Live Update flow on the real module: throttle/jitter, offline, no-session, channels, bad signature, staged bundle, apply-now, post-rollback, periodic/login checks; rollback-timeout config (W-8)' },
  { file: 'serials-weak-network.test.ts', kind: 'production', covers: 'POS sale buttons on a weak/fake network: the serial lookups they await are capped and fall back to the device cache (never block checkout, invariant 4)' },
  { file: 'weak-network-adds.test.ts', kind: 'production', covers: 'weak/fake network: online means the app server answers; adding a customer never freezes and queues with the same client id (invariant 4)' },
  { file: 'audit-1206-fixes.test.ts', kind: 'production', covers: 'D-39: tax-inclusive discount in line profits (ACC-05), closed-shift refusals parked with (F-20) (ACC-10), partner capital rate per currency, today\'s rate with no deposit in it (ACC-01, D-40)' },
  { file: 'maintenance-atomic.test.ts', kind: 'production', covers: 'D-40: maintenance invoice queued as ONE atomic RPC: 8 decimals, rate required, drawer only for cash, delayed posting keeps its time (ACC-03); shift required = refused without one (D-35, D-41); a Services ticket delivery posts its maintenance invoice once (ticket id = operation id, owner 2026-12-10)' },
  { file: 'expense-duplicates.test.ts', kind: 'production', covers: 'duplicate expense notice: same name + same amount (USD and original currency) within 10 minutes, or a fixed expense paid twice the same day; reversed ones ignored; «موافق» remembered; announced once (owner 2026-12-10; nothing reversed automatically)' },
  { file: 'device-clock.test.ts', kind: 'production', covers: 'device clock vs server time (offline ticket): gap measured at the round-trip midpoint, above 3 min = warning with its size, at most every 6 hours; D-57 above the limit the stamped times are corrected by the gap (sale, queue/_occurred_at, today), not after the clock was fixed in the session (owner 2026-12-10)' },
  { file: 'restaurant-items.test.ts', kind: 'production', covers: 'restaurant item kinds (R-2/R-3, owner 2026-12-10): product and ingredient counted, dish and no-kind not counted, ingredient never sold, counted kinds keep their cost; other store types ignore the kind (mirrors migration 20261210100000)' },
  { file: 'product-payload.test.ts', kind: 'production', covers: 'owner test 2026-12-10 (1.5.316): the restaurant item kind (product counted / dish / ingredient, D-58) reaches the server on insert, update and queue replay — the products write filter used to drop item_kind, so every item stayed uncounted' },
  { file: 'restaurant-orders.test.ts', kind: 'production', covers: 'restaurant tables/orders (R-4..R-9, owner 2026-12-10): busy/free tables, order totals from active lines only (8 decimals), cancel item/order, move, archive guard, external orders panel; one op→server mapping for online and replay (device ids, state-matched updates), offline/lost-connection queue with the same op id, refusals never retried (mirrors migration 20261210110000; no money moves)' },
  { file: 'min-stock-level.test.ts', kind: 'production', covers: 'low-stock alert level: 0 or below = 1, empty = the form default, whole numbers (owner 2026-12-10; alert only, no money effect)' },
  { file: 'refund-marks.test.ts', kind: 'production', covers: 'D-38 (5): a partial refund made on any device (server note marker), offline or here is detected; "full refund" then sends exactly the remaining units; D-42 (4) W-5: the dashboard delete opens that full refund' },
  { file: 'atomic-fields.test.ts', kind: 'production', covers: 'W-6: product prices/cost leave the direct update and go to product_update_prices_atomic (online and queue, older queue items too); partner create/replay sends only the profile (+ starting capital at creation) to partner_save_atomic' },
  { file: 'profits-merge.test.ts', kind: 'production', covers: 'W-18: the local profit cache sums the sale row and its partial-refund rows per invoice (was: the sale row overwrote the refunds, chart fallback showed the pre-refund profit); fully reversed invoices leave the cache' },
  { file: 'stock-adjust.test.ts', kind: 'production', covers: 'D-42 (5) W-3: a manual stock change leaves the direct update and becomes one adjust_stock_atomic operation (typed + seen quantity, one id reused by the queue; older queue items set as typed)' },
  { file: 'sale-down-payment.test.ts', kind: 'production', covers: 'D-37: a credit sale\'s cash down payment sends its drawer with the sale (one server transaction); digital/no down payment/no drawer send none; purchase replay finalizes with its items in one RPC' },
  { file: 'offline-adds.test.ts', kind: 'production', covers: 'offline/weak network adds: supplier, partner (no capital, F-23; shares checked on device), library member, recurring expense queue with client ids; purchase replay creates an offline supplier by name; replays idempotent; maintenance invoice replay = one atomic RPC, closed shift parked with (F-20) (D-40)' },
  { file: 'report-audit-1303.test.ts', kind: 'production', covers: 'external audit of 1.5.303: break-even inclusive sale profit 0 (F-07..F-10), partial refund on its own day (D-12, D-38 (2)), cashier filter and invoice count as of the period end, write-off day in the chart, product revenue after the discount share (F-08), fully returned line sells 0' },
  { file: 'credit-refund-dating.test.ts', kind: 'production', covers: 'D-47: credit partial refund replayed like the server accounting events (realized and pending by day, with and without debt_reduced), daily closing split by the engine (cash + digital + credit = revenue, refunds on their day), customers = engine per-invoice sales, products sold on the sale day and returned (stock movements) on the refund day' },
  { file: 'review-1305.test.ts', kind: 'production', covers: 'D-47 (11): a full refund (and the last item through partials) on its own day for cash and credit, days add up; products via the server returned_lines; stored profit 0 with a snapshot trusted' },
  { file: 'queue-order.test.ts', kind: 'production', covers: 'Owner rule 2026-12-08: the offline queue uploads strictly oldest-first, one at a time (500 ops), a targeted retry no longer jumps ahead of older operations, a D-44 refusal while an older operation is still on its way waits (no retry used, not parked) and posts after it, still parked when nothing older is pending (D-44/F-20); every refused/failed operation is reported to the system log; an operation made online while older ones wait is queued behind them (hasQueueBacklog); D-53: a failed attempt waits 1 then 5 minutes (the batch waits, nothing counted), a manual sync skips the wait, a network failure counts nothing; the blocked-queue bar (getQueueBlocker)' },
  { file: 'drawer-currency.test.ts', kind: 'production', covers: 'D-44: a cash-out never takes a drawer currency below zero: device balance per currency (server formula), offline refusal before queueing (store-credit payout, exchange), the exchange queued offline as shift_fx with the time it was made (_occurred_at, D-51) and replayed with its id and that time, a (D-44) refusal parked for manual reconciliation like (F-20) and posted after the owner\'s retry' },
  { file: 'review-1307.test.ts', kind: 'production', covers: 'review of 1.5.307 (D-48): sales export / detailed list rows from the engine add up to the cards (refund and collection rows, full number, cash/digital/credit); status "completed" = paid (and debts), payment filter cash/digital/credit; daily closing counts per type and ONE final-net formula (card = report = dashboard); growth period; cashier digital column' },
  { file: 'ledger-sections.test.ts', kind: 'production', covers: 'D-48 (5): a profit-ledger section that fails to load keeps the same user\'s saved copy and is marked stale (was: emptied, partial refunds vanished from the reports); never another user\'s data; the core table failing is visible: saved copy marked cached with its date, none = unavailable, background failure notified (D-50)' },
  { file: 'native-sqlite-tx.test.ts', kind: 'production', covers: 'device logcat of 1.5.307: the native SQLite mirror of a sale (invoice + lines + stock deduction) is ONE plugin transaction (executeSet), no raw BEGIN/COMMIT through execute() («no current transaction»); a failure returns false, never throws; schema adds missing columns only' },
  { file: 'audit-1208.test.ts', kind: 'production', covers: 'audit 2026-12-08 (D-50): export/detailed rows one per movement (sale on the sale day, refund and collection on their own day, add up to the engine), an expense-only or write-off-only period is exportable (periodHasMoney)' },
  { file: 'backup-restore.test.ts', kind: 'production', covers: 'W-15: unsupported full restore fails before any database or image write; the backup file is complete or refused (a money table that cannot be read fails the backup, others are listed in readFailures; inventory valuation adjustments included)' },
  { file: 'export-files.test.ts', kind: 'production', covers: 'audit 2026-12-08 (D-50): the real Excel file read back and the PDF table body carry one row per movement with its own date; an expense-only period exports' },
  { file: 'invoice-realtime.test.ts', kind: 'production', covers: 'Q-3: a cashier\'s invoice reported by realtime makes the owner\'s next invoices load read the server at once (not after the 30 s cache window); a signal during a running read gets exactly one more read' },
  { file: 'occurred-time.test.ts', kind: 'production', covers: 'W-19 (owner 2026-12-09): every queued money operation (shift close, expense and its reversal, debt, debt payment, write-off, store credit issue/apply/payout, partner withdrawal, drawer movement, stock adjustment, full/partial refund, quick purchase) is replayed with the time it was made (_occurred_at = queue time); online calls send none' },
  { file: 'data-epoch.test.ts', kind: 'production', covers: 'KD-08 change (owner 2026-12-10): a device whose store was reset elsewhere wipes its local data (unsent queue too) but keeps the session: no sign-out, new number stored, setup flag kept, one reload with a notice, no reload loop when the number cannot be saved, nothing offline' },
  { file: 'partner-statement.test.ts', kind: 'production', covers: 'owner request 2026-12-10: partners report per partner — profits and losses = per-invoice net share in the period (sum = the old period profit), expense share, capital deposits/withdrawals, profit withdrawals (capital rows not counted twice); live ledgers of شريك1 (12.5 / 50 / 3)' },
  { file: 'invoice-day.test.ts', kind: 'production', covers: 'owner screenshot 2026-12-10 02:12 (UTC+3): the Invoices page «today» / month / year / chosen day use the device-local day only (was: the UTC day too, so yesterday\'s invoice 00111 counted as today: $62 instead of the daily closing\'s $42)' },
  { file: 'local-day-dates.test.ts', kind: 'production', covers: 'round 6: debts use the store\'s local day (Riyadh 00:30 = 11 Dec): a debt due yesterday is overdue at once, default due date = 30 local days (was the UTC day: overdue 3 hours late, due date one day short)' },
  { file: 'comprehensive-accounting-audit.test.ts', kind: 'model', covers: 'accounting spec model (self-contained; see KD-02)' },
];
// Not financial: allowed to exist outside the gate. Anything else unlisted fails the gate.
const OUT_OF_SCOPE = [
  'export-semantics.test.ts', 'product-fields-defaults.test.ts', 'google-sign-in.test.ts', 'setup-flag.test.ts', 'invoice-number.test.ts',
  'remote-updates.test.ts', 'offline-lease-signature.test.ts', 'telegram-public-release.test.ts', 'safe-area.test.ts', 'coalesced-runner.test.ts', 'sync-history-reasons.test.ts', 'account-deletion.test.ts',
];

let red = false;
const problems = [];
const known = new Set([...REGISTERED.map((t) => t.file), ...OUT_OF_SCOPE]);
for (const f of fs.readdirSync(TEST_DIR).filter((n) => n.endsWith('.test.ts'))) {
  if (!known.has(f)) { red = true; problems.push(`unclassified test file: ${f} — add it to REGISTERED or OUT_OF_SCOPE in scripts/finance-check.mjs`); }
}

const rows = [];
let productionPass = 0, modelPass = 0;
for (const t of REGISTERED) {
  const file = path.join(TEST_DIR, t.file);
  if (!fs.existsSync(file)) { red = true; problems.push(`registered test missing: ${t.file}`); continue; }
  const r = spawnSync(process.execPath, ['--import', 'tsx', file], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const failedCases = Number((out.match(/Failed Cases:\s*(\d+)/) || [])[1] || 0);
  const failLines = out.split('\n').filter((l) => /^\s*(FAIL|✗|❌)\b/.test(l)).length;
  const passed = Number((out.match(/Passed Cases:\s*(\d+)/) || [])[1] || (out.match(/\bPASS\b/g) || []).length);
  const ok = r.status === 0 && failedCases === 0 && failLines === 0;
  if (!ok) {
    red = true;
    problems.push(`${t.file}: exit=${r.status} failedCases=${failedCases} failLines=${failLines}\n${out.split('\n').slice(-12).join('\n')}`);
  }
  if (t.kind === 'production') productionPass += passed; else modelPass += passed;
  rows.push(`${ok ? '✅' : '❌'} ${t.file.padEnd(42)} ${t.kind.padEnd(10)} ${String(passed).padStart(4)} passed   ${t.covers}`);
}

console.log('FINANCE GATE (G1)\n' + rows.join('\n'));
console.log(`\nEvidence against PRODUCTION code: ${productionPass} cases | model-only (not evidence): ${modelPass} cases`);
if (problems.length) console.error('\nPROBLEMS:\n' + problems.join('\n\n'));
console.log(red ? '\nFINANCE GATE: RED' : '\nFINANCE GATE: GREEN');
process.exit(red ? 1 : 0);
