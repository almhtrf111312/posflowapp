#!/usr/bin/env node
/**
 * FINANCE SQL GATE (part of G1) — docs/FINANCE_LAW.md §4.
 *
 *   npm run finance:sql
 *
 * Builds an in-memory PostgreSQL (PGlite) from supabase/migrations in the real applied order, runs the golden
 * scenarios (debts incl. foreign-currency, expenses, sale+refund, partner withdrawal, shift close), the read-only
 * reconciliation queries, and the engine <-> server cross-check (src/lib/profit-engine.ts vs invoice_accounting_events). It never touches a real database. Exit 1 on any FAIL.
 */
import { newWorld, kit } from '../supabase/tests/golden/world.mjs';
import { runScenarios, runExpenseShares, runPartnerCurrency, runLawFixes, runQaFixes } from '../supabase/tests/golden/scenarios.mjs';
import { runEngineXcheck } from '../supabase/tests/golden/engine-xcheck.mjs';
import { runOccurredTime } from '../supabase/tests/golden/occurred-time.mjs';
import { runDeviceDate } from '../supabase/tests/golden/device-date.mjs';
import { runRestaurantKinds } from '../supabase/tests/golden/restaurant-kinds.mjs';
import { runRestaurantOrders } from '../supabase/tests/golden/restaurant-orders.mjs';
import { runDriverAtomicSettlement } from '../supabase/tests/golden/driver-atomic-settlement.mjs';
import { runRestaurantDriverPay } from '../supabase/tests/golden/restaurant-driver-pay.mjs';

const t0 = Date.now();
const w = await newWorld();
const k = kit();
try {
  await runScenarios(w, k);
  await runExpenseShares(k, () => newWorld());
  await runPartnerCurrency(k, () => newWorld());
  await runLawFixes(k, () => newWorld());
  await runQaFixes(k, () => newWorld());
  // W-19: every queued operation keeps the time it was made (owner 2026-12-09)
  await runOccurredTime(k, () => newWorld());
  // D-55: a quick purchase takes the device's day (owner 2026-12-10)
  await runDeviceDate(k, () => newWorld());
  // R-2: restaurant item kinds - product counted, dish not, ingredient never sold (owner 2026-12-10)
  await runRestaurantKinds(k, () => newWorld());
  // R-4..R-9: restaurant tables and orders - store isolation, owner-only tables, items append-only, paid only by a real sale
  await runRestaurantOrders(k, () => newWorld());
  // R-11a: driver pay on delivery orders + payouts backed by a real expense (owner 2026-12-10)
  await runRestaurantDriverPay(k, () => newWorld());
  await runDriverAtomicSettlement(k, () => newWorld());
  // the client profit engine replays the server's accounting events (review of 1.5.305: durable engine <-> server cross-check)
  await runEngineXcheck(k, () => newWorld());
} catch (e) {
  console.error('SCENARIO CRASH:', String(e.message).slice(0, 300), '|', String(e.where || '').slice(0, 200));
  process.exit(1);
}
const failed = k.results.filter((r) => !r.ok);
console.log(`\nFINANCE SQL GATE: ${k.results.length - failed.length}/${k.results.length} passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(failed.length ? 'FINANCE SQL GATE: RED' : 'FINANCE SQL GATE: GREEN');
process.exit(failed.length ? 1 : 0);
