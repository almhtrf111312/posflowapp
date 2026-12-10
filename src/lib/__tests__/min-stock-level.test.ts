// Owner decision 2026-12-10: «إذا كان 0 الحد الأدنى للمخزون بصير 1». Runs the REAL helper used by the product form, the
// quick purchase, the purchase invoice forms, the cloud mapping and the local cache (src/lib/product-units.ts).
// Before: quick purchase and purchase invoices turned 0 into 5, the cloud mapping showed a stored 0 as 5, the item form
// sent 0, and the product form kept a negative number.
import { minStockLevelValue } from '../product-units';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };

ok('0 -> 1 (quick purchase default 5 not used)', minStockLevelValue('0', 5) === 1);
ok('number 0 -> 1', minStockLevelValue(0, 5) === 1);
ok('negative -> 1', minStockLevelValue(-3, 1) === 1);
ok('empty string -> the default', minStockLevelValue('', 5) === 5 && minStockLevelValue('  ', 1) === 1);
ok('null / undefined -> the default', minStockLevelValue(null, 5) === 5 && minStockLevelValue(undefined, 1) === 1);
ok('text -> the default', minStockLevelValue('abc', 5) === 5);
ok('a real level is kept', minStockLevelValue('7', 5) === 7 && minStockLevelValue(12, 1) === 12);
ok('a fraction becomes a whole number (integer column)', minStockLevelValue('2.6', 5) === 3 && minStockLevelValue(0.4, 5) === 1);

console.log(`\nPassed Cases: ${passed}`);
console.log(`Failed Cases: ${failed}`);
process.exit(failed ? 1 : 0);
