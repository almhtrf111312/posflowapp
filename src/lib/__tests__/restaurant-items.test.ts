// Restaurant item kinds (owner 2026-12-10, docs/HANDOFF.md R-2/R-3). Runs the REAL module src/lib/restaurant-items.ts that
// the product form, the POS and the cart use; the server rule is golden RK (migration 20261210100000).
import { isItemCounted, isItemSellable, itemKeepsCost, normalizeItemKind } from '../restaurant-items';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };

const R = 'restaurant';
for (const kind of ['SERVICE','TIP','DELIVERY']) {
  const fee = { barcode: 'POSFLOW-RESTAURANT-' + kind, itemKind: 'dish' };
  ok(kind + ' hidden from direct sales', !isItemSellable(fee, R));
  ok(kind + ' hidden after changing store', !isItemSellable(fee, 'general'));
}
const normal = { barcode: 'POSFLOW-RESTAURANT-OTHER', name: 'بقشيش', salePrice: 0, quantity: 0, itemKind: 'dish' };
ok('never hide by prefix, zero amount or display name', isItemSellable(normal,R));
ok('restaurant product is counted', isItemCounted({ itemKind: 'product' }, R));
ok('restaurant ingredient is counted', isItemCounted({ itemKind: 'ingredient' }, R));
ok('restaurant dish is not counted', !isItemCounted({ itemKind: 'dish' }, R));
ok('restaurant older item (no kind) is not counted, as before', !isItemCounted({}, R) && !isItemCounted(null, R));
ok('restaurant unknown kind text is treated as no kind', !isItemCounted({ itemKind: 'x' }, R));
ok('general store always counts, whatever the kind', isItemCounted({ itemKind: 'dish' }, 'general') && isItemCounted({}, 'phones'));
ok('bakery never counts, whatever the kind', !isItemCounted({ itemKind: 'product' }, 'bakery'));
ok('ingredient cannot be sold in a restaurant', !isItemSellable({ itemKind: 'ingredient' }, R));
ok('dish and product can be sold', isItemSellable({ itemKind: 'dish' }, R) && isItemSellable({ itemKind: 'product' }, R));
ok('another store type ignores the kind for selling', isItemSellable({ itemKind: 'ingredient' }, 'general'));
ok('R-3: a dish is saved at cost 0 (its ingredients are expenses)', !itemKeepsCost({ itemKind: 'dish' }, R));
ok('R-3: an older restaurant item keeps cost 0, as before', !itemKeepsCost({}, R));
ok('a restaurant product keeps its real cost', itemKeepsCost({ itemKind: 'product' }, R));
ok('a restaurant ingredient keeps its real cost', itemKeepsCost({ itemKind: 'ingredient' }, R));
ok('repair keeps its cost; bakery does not; general does', itemKeepsCost({}, 'repair') && !itemKeepsCost({}, 'bakery') && itemKeepsCost({}, 'general'));
ok('normalize: valid kinds pass, others are undefined', normalizeItemKind('dish') === 'dish' && normalizeItemKind('') === undefined && normalizeItemKind(null) === undefined);

console.log(`\nPassed Cases: ${passed}`);
console.log(`Failed Cases: ${failed}`);
process.exit(failed ? 1 : 0);
