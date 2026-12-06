// Gemini audit 2026-12-06 (owner: «صلح اللي لازم يتصلح»). Runs the REAL modules used by the app:
//  ACC-05 src/lib/sale-discount.ts (CartPanel cash sale: line and category profits after a tax-inclusive discount)
//  ACC-10 src/lib/closed-shift-refusal.ts (sync-operation-processor: debt payment / partner withdrawal / expense reversal
//         refused for a closed shift are parked with "(F-20)", which sync-queue classifies as manual reconciliation)
//  ACC-01 src/lib/partner-fx.ts (capital withdrawal rate per currency, capital deposits only; today's rate when none, Q6)
import { discountTaxFactor, lineProfitAfterDiscount } from '../sale-discount';
import { isClosedShiftRefusal, tagClosedShiftRefusal } from '../closed-shift-refusal';
import { capitalOriginalRate, capitalUsdFromForeign, capitalWithdrawalRate } from '../partner-fx';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

// ACC-05: 115 incl. 15% tax, cost 70, discount 23 -> 100 net - 20 net discount - 70 = 10 (was 7: the tax part of the discount)
const f = discountTaxFactor('gross', 15);
ok('ACC-05 inclusive line profit after discount = 10', near(lineProfitAfterDiscount({ profit: 30, total: 115 }, 23 / 115, f), 10));
ok('ACC-05 exclusive sale: the whole discount is net', near(lineProfitAfterDiscount({ profit: 30, total: 100 }, 0.2, discountTaxFactor('net', 15)), 10));
ok('ACC-05 no tax: factor 1', discountTaxFactor('gross', 0) === 1);
ok('ACC-05 lines add up to the invoice profit (30+30 - 46 net of 15%)',
  near(lineProfitAfterDiscount({ profit: 30, total: 115 }, 46 / 230, f) + lineProfitAfterDiscount({ profit: 30, total: 115 }, 46 / 230, f), 60 - 46 / 1.15));

// ACC-10
const serverClosed = 'الوردية غير موجودة أو مغلقة أو لا تتبع لهذا المتجر';
ok('ACC-10 closed-shift refusal recognised', isClosedShiftRefusal(serverClosed));
ok('ACC-10 tagged with (F-20) for reconciliation', tagClosedShiftRefusal(serverClosed).includes('(F-20)'));
ok('ACC-10 an already tagged message is not tagged twice', tagClosedShiftRefusal(`${serverClosed} (F-20)`) === `${serverClosed} (F-20)`);
ok('ACC-10 other refusals keep their text (retried/terminal as before)', tagClosedShiftRefusal('المبلغ أكبر من المتبقي') === 'المبلغ أكبر من المتبقي');

// ACC-01: USD 1,000 then 34,000 TRY (= 1,000 USD) -> a TRY withdrawal uses 34, never the mixed 17.5
const history = [
  { type: 'deposit', amount: 1000, originalAmount: 1000, currency: 'USD', target: 'capital' },
  { type: 'deposit', amount: 1000, originalAmount: 34000, currency: 'TRY', target: 'capital' },
  { type: 'deposit', amount: 500, originalAmount: 20000, currency: 'TRY', target: 'balance' },
];
ok('ACC-01 TRY rate = 34 (TRY capital deposits only)', near(capitalOriginalRate(history, 'TRY'), 34));
ok('ACC-01 34,000 TRY take 1,000 USD of capital (not 1,942.86)', near(capitalUsdFromForeign(34000, capitalOriginalRate(history, 'TRY')), 1000));
ok('ACC-01 no capital deposit in SYP -> 0 (the withdrawal is refused, never valued at 1)', capitalOriginalRate(history, 'SYP') === 0);
ok('ACC-01 old deposits without currency count as USD only', capitalOriginalRate([{ type: 'deposit', amount: 100, originalAmount: 100 }], 'TRY') === 0);

// Owner 2026-12-06 («اقبله بسعر اليوم», migration 20261207020000): no capital deposit in that currency -> today's rate
const usdOnly = [{ type: 'deposit', amount: 1000, originalAmount: 1000, currency: 'USD', target: 'capital' }];
const t1 = capitalWithdrawalRate(usdOnly, 'TRY', 34);
ok('Q6 USD-only capital, TRY withdrawal -> today\'s rate 34', t1.source === 'today' && near(t1.rate, 34));
ok('Q6 ...340 TRY take 10 USD (was refused; before that valued at 1 = 340 USD)', near(capitalUsdFromForeign(340, t1.rate), 10));
const t2 = capitalWithdrawalRate(history, 'TRY', 40);
ok('Q6 a TRY capital deposit exists -> its original 34 wins over today\'s 40', t2.source === 'original' && near(t2.rate, 34));
ok('Q6 no deposit and no usable today rate -> 0 (refused, never 1)', capitalWithdrawalRate(usdOnly, 'TRY', 0).rate === 0 && capitalWithdrawalRate(usdOnly, 'TRY', undefined).source === 'none' && capitalWithdrawalRate(usdOnly, 'TRY', Number.NaN).rate === 0);

console.log(`\naudit-1206-fixes: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
