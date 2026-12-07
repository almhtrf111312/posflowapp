// W-6: runs the REAL module src/lib/atomic-fields.ts used by src/lib/cloud/products-cloud.ts (updateProductCloud),
// src/lib/cloud/partners-cloud.ts (add / setup wizard) and src/lib/cloud/sync-operation-processor.ts (product_update and
// partner_create replays). The server side is golden W6.
import { splitPriceUpdate, pricesFromQueue, partnerProfileFields, partnerCreateFields } from '../atomic-fields';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };

const a = splitPriceUpdate({ name: 'X', cost_price: 4.5, sale_price: 10, bulk_cost_price: 40, bulk_sale_price: 90, labor_cost: 2, archived: false });
ok('the five price columns leave the plain update (never written directly)',
  ['cost_price', 'sale_price', 'bulk_cost_price', 'bulk_sale_price', 'labor_cost'].every(k => !(k in a.rest)) && a.rest.name === 'X' && a.rest.archived === false);
ok('the price change carries every price as a number',
  a.prices?.cost_price === 4.5 && a.prices.sale_price === 10 && a.prices.bulk_cost_price === 40 && a.prices.bulk_sale_price === 90 && a.prices.labor_cost === 2);
ok('no price -> no price change', splitPriceUpdate({ name: 'Y' }).prices === null);
ok('zero is a real price (free item / no labour)', splitPriceUpdate({ labor_cost: 0 }).prices?.labor_cost === 0);
ok('an empty or non-number price is dropped, not sent', splitPriceUpdate({ sale_price: '', cost_price: 'abc' }).prices === null);
ok('a numeric string is sent as a number', splitPriceUpdate({ sale_price: '12.5' }).prices?.sale_price === 12.5);
ok('8 decimals are kept as typed (the server rounds to 8)', splitPriceUpdate({ cost_price: 1.123456789 }).prices?.cost_price === 1.123456789);

const fresh = pricesFromQueue({ prices: { sale_price: 11 } }, { name: 'Z' });
ok('queue replay sends the queued prices', fresh.prices?.sale_price === 11 && fresh.rest.name === 'Z');
const legacy = pricesFromQueue({}, { name: 'Z', cost_price: 3, quantity: undefined });
ok('an item from an older version: prices moved out of the plain update', !('cost_price' in legacy.rest) && legacy.prices?.cost_price === 3);
ok('a queue item without prices has no price change', pricesFromQueue({ prices: null }, { name: 'n' }).prices === null);

const row = { id: 'p1', user_id: 'u', name: 'Ali', phone: '1', email: null, share_percentage: 20, expense_share_percentage: 0,
  category_shares: [], access_all: true, joined_date: '2026-12-07', initial_capital: 500, current_capital: 500,
  confirmed_profit: 7, pending_profit: 1, current_balance: 3, total_withdrawn: 0, total_profit_earned: 9,
  profit_history: [{}], expense_history: [], capital_history: [{ amount: 500 }], withdrawal_history: [], pending_profit_details: [] };
const prof = partnerProfileFields(row);
ok('partner replay/edit fields: profile only, never id, owner or a money field',
  prof.name === 'Ali' && prof.share_percentage === 20 && prof.access_all === true && prof.joined_date === '2026-12-07' && prof.email === null
  && !('id' in prof) && !('user_id' in prof)
  && ['initial_capital', 'current_capital', 'confirmed_profit', 'pending_profit', 'current_balance', 'total_withdrawn', 'total_profit_earned',
    'profit_history', 'expense_history', 'capital_history', 'withdrawal_history', 'pending_profit_details'].every(k => !(k in prof)));
const cr = partnerCreateFields(row);
ok('partner create: profile + starting capital and its history entry only (profit/balance are never sent)',
  cr.initial_capital === 500 && cr.current_capital === 500 && Array.isArray(cr.capital_history) && !('confirmed_profit' in cr)
  && !('current_balance' in cr) && !('profit_history' in cr) && !('total_profit_earned' in cr));
const zero = partnerCreateFields({ ...row, initial_capital: 0, current_capital: 0, capital_history: [] });
ok('partner create without capital sends no money key', !('initial_capital' in zero) && !('current_capital' in zero) && !('capital_history' in zero));

console.log(`\natomic-fields: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
