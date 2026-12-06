import { capitalMaxInForeign, capitalOriginalRate, capitalUsdFromForeign, partnerDeleteRefusal, profitUsdFromForeign } from '../partner-fx';

let failed = 0;
let passed = 0;
function eq(name: string, actual: number, expected: number, tol = 1e-6) {
  if (Math.abs(actual - expected) <= tol) passed++;
  else { failed++; console.log(`FAIL ${name}: expected ${expected} got ${actual}`); }
}

// Two capital deposits: 1000 USD at 15000 (15,000,000 SYP) and 500 USD at 12000 (6,000,000 SYP).
const deposits = [
  { type: 'deposit', amount: 1000, originalAmount: 15000000 },
  { type: 'deposit', amount: 500, originalAmount: 6000000 },
];
eq('weighted original rate = 21,000,000 / 1500 = 14000', capitalOriginalRate(deposits), 14000);
eq('capital withdrawal 7,000,000 SYP = 500 USD', capitalUsdFromForeign(7000000, 14000), 500);
eq('whole capital in SYP = 21,000,000', capitalMaxInForeign(1500, 14000), 21000000);
eq('profit withdrawal 1,200,000 SYP at today 12000 = 100 USD', profitUsdFromForeign(1200000, 12000), 100);
eq('profit at a different today rate is different', profitUsdFromForeign(1200000, 15000), 80);
eq('withdrawals and history entries are ignored', capitalOriginalRate([...deposits, { type: 'withdrawal', amount: 200, originalAmount: 2800000 }]), 14000);
eq('USD deposit keeps rate 1', capitalOriginalRate([{ type: 'deposit', amount: 100, originalAmount: 100 }]), 1);
eq('no deposits = 0 (no conversion possible)', capitalOriginalRate([]), 0);
eq('zero rate = 0 USD', capitalUsdFromForeign(100, 0), 0);
// F-02 (external audit 2026-12-06): 8 decimals like the server's round(original / rate, 8), not 4
eq('capital 100 at rate 3 = 33.33333333 USD (server value)', capitalUsdFromForeign(100, 3), 33.33333333);
eq('profit 100 at rate 7 = 14.28571429 USD (server value)', profitUsdFromForeign(100, 7), 14.28571429);

// invariant 3 (audit follow-up 2026-12-06): a partner with money on the account is not deleted
eq('delete refused with remaining capital', partnerDeleteRefusal({ currentCapital: 100, currentBalance: 0, pendingProfit: 0 }) ? 1 : 0, 1);
eq('delete refused with profit balance', partnerDeleteRefusal({ currentCapital: 0, currentBalance: 0.5 }) ? 1 : 0, 1);
eq('delete refused with pending profit (debts not yet paid)', partnerDeleteRefusal({ pendingProfit: 2 }) ? 1 : 0, 1);
eq('delete refused with a negative balance too', partnerDeleteRefusal({ currentBalance: -3 }) ? 1 : 0, 1);
eq('delete allowed when everything is settled', partnerDeleteRefusal({ currentCapital: 0, currentBalance: 0.001, pendingProfit: 0 }) ? 1 : 0, 0);

console.log(`${failed ? 'FAIL' : 'PASS'} partner-fx: ${passed} passed, ${failed} failed`);
console.log(`Passed Cases: ${passed}`);
console.log(`Failed Cases: ${failed}`);
process.exit(failed ? 1 : 0);
