// Run: npx tsx src/components/cashbox/__tests__/currency-columns.test.ts
import { orderCurrencyColumns } from '../currency-columns';
let pass = 0, fail = 0;
const eq = (name: string, got: string[], want: string[]) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { pass++; console.log('PASS', name); }
  else { fail++; console.error('FAIL', name, 'got', got, 'want', want); }
};
eq('enabled order wins over alphabetical', orderCurrencyColumns(['USD', 'SYP', 'TRY'], ['USD', 'TRY', 'SYP']), ['USD', 'TRY', 'SYP']);
eq('USD always first even if enabled lists it later', orderCurrencyColumns(['TRY', 'USD'], ['TRY', 'USD']), ['USD', 'TRY']);
eq('USD present even with no USD data', orderCurrencyColumns(['SYP'], ['TRY', 'SYP']), ['USD', 'SYP']);
eq('enabled currency without data is not added', orderCurrencyColumns(['USD'], ['USD', 'TRY', 'SYP']), ['USD']);
eq('data-only currency appended, sorted', orderCurrencyColumns(['USD', 'EUR', 'AED', 'TRY'], ['USD', 'TRY']), ['USD', 'TRY', 'AED', 'EUR']);
eq('case-insensitive, no duplicates', orderCurrencyColumns(['usd', 'try', 'TRY'], ['TRY']), ['USD', 'TRY']);
console.log(`${fail ? 'FAIL' : 'PASS'} currency-columns: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
