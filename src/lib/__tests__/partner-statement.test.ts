// Production-code test for the partners report statement (owner request 2026-12-10: per partner — profits, losses, capital).
// Input = the LIVE ledgers of «شريك1» on 2026-12-10 (profit/capital/withdrawal history as the server stored them), device in
// Asia/Riyadh. Expected values come from the server columns: total_profit_earned 12.5, current_capital 50 (100 − 50),
// profit withdrawn 3 (balance 9.5 = 12.5 − 3).
process.env.TZ = 'Asia/Riyadh';
import { buildPartnerStatement } from '../partner-statement';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };

const P = (invoiceId: string, amount: number, createdAt: string) => ({ invoiceId, amount, createdAt, category: 'عام' });
const live = {
  profitHistory: [
    { ...P('20261209-00111', 5, '2026-12-09T20:05:18.740514+00:00'), isDebt: false },
    { ...P('20261209-00112', 10, '2026-12-09T21:21:27.684385+00:00'), isDebt: false },
    P('20261209-00112', -5, '2026-12-09T21:25:08.33062+00:00'),
    { ...P('20261209-00113', 0.5, '2026-12-09T21:27:46.622063+00:00'), isDebt: false },
    P('20261209-00113', 1.5, '2026-12-09T21:29:05.145656+00:00'),
    P('20261209-00113', -5, '2026-12-09T21:30:25.717274+00:00'),
    P('20261209-00113', 3, '2026-12-09T21:31:47.14978+00:00'),
    { ...P('20261209-00114', 5, '2026-12-09T21:33:04.446144+00:00'), isDebt: false },
    P('20261209-00114', -5, '2026-12-09T21:34:43.893204+00:00'),
    { ...P('20261209-00115', 0.5, '2026-12-09T21:50:13.137417+00:00'), isDebt: false },
    { ...P('20261209-00116', 0.5, '2026-12-09T21:54:38.132573+00:00'), isDebt: false },
    { ...P('20261209-00117', 1.5, '2026-12-09T22:14:20.415737+00:00'), isDebt: false },
    P('20261209-00117', -0.5, '2026-12-09T22:14:46.523079+00:00'),
    P('20261209-00117', -1, '2026-12-09T22:15:09.780566+00:00'),
    { ...P('20261209-00118', 6, '2026-12-09T22:32:07.142779+00:00'), isDebt: false },
    P('20261209-00118', -3, '2026-12-09T22:32:31.122101+00:00'),
    { ...P('20261209-00119', -3, '2026-12-09T22:34:18.260629+00:00'), isDebt: false },
    P('20261209-00119', 1.5, '2026-12-09T22:34:42.138959+00:00'),
  ],
  expenseHistory: [],
  capitalHistory: [
    { amount: 100, type: 'deposit' as const, date: '2026-12-09T22:07:54.126191+00:00', target: 'capital', notes: 'إيداع رأس مال (400.00 SAR)' },
    { amount: 50, type: 'withdrawal' as const, date: '2026-12-09 22:09:51.302783+00', notes: 'سحب شريك (200.00 SAR)' },
  ],
  withdrawalHistory: [
    { amount: 3, type: 'profit' as const, date: '2026-12-09 20:59:03.890165+00', notes: 'سحب شريك (12.00 SAR)' },
    { amount: 50, type: 'capital' as const, date: '2026-12-09 22:09:51.302783+00', notes: 'سحب شريك (200.00 SAR)' },
  ],
};

// Whole span (12-09 .. 12-10 local)
const s = buildPartnerStatement(live, '2026-12-09', '2026-12-10');
ok('net share = total_profit_earned 12.5 (= the old period profit sum)', s.netProfit === 12.5);
ok('profit = invoices with a positive net share: 5+5+0.5+0.5+3 = 14', s.profit === 14);
ok('loss = invoice 00119 sold at a loss: −1.5', s.loss === -1.5 && s.lossInvoices === 1);
const reversed = s.movements.filter(m => m.ref === '20261209-00114');
ok('a fully refunded invoice still has each dated movement even though its net is zero',
  reversed.length === 2 && reversed[0].amount === -5 && reversed[1].amount === 5 && reversed[0].at !== reversed[1].at);
const edited = s.movements.filter(m => m.ref === '20261209-00112');
ok('partial refund preserves the sale +10 and the refund -5 at their own times',
  edited.length === 2 && edited[0].amount === -5 && edited[1].amount === 10 && edited[0].at !== edited[1].at);
ok('5 profit invoices', s.profitInvoices === 5);
ok('capital deposit 100, capital withdrawal 50 (current capital 50)', s.capitalDeposits === 100 && s.capitalWithdrawals === 50);
ok('profit withdrawal 3 only (the capital row of the withdrawal history is not counted twice)', s.profitWithdrawals === 3);
ok('balance 9.5 = net 12.5 − expenses 0 − profit withdrawn 3', s.netProfit - s.expenseShare - s.profitWithdrawals === 9.5);
ok('movements newest first', s.movements.every((m, i, a) => i === 0 || new Date(a[i - 1].at).getTime() >= new Date(m.at).getTime()));
ok('a loss movement is negative', s.movements.some(m => m.kind === 'loss' && m.amount === -3));

// Day by day (local): 00111 + the 3 SAR withdrawal are on 12-09 23:05 / 23:59 local; the rest is on 12-10
const d9 = buildPartnerStatement(live, '2026-12-09', '2026-12-09');
ok('12-09 local: only invoice 00111 (+5) and the profit withdrawal 3', d9.netProfit === 5 && d9.profitWithdrawals === 3 && d9.capitalDeposits === 0);
const d10 = buildPartnerStatement(live, '2026-12-10', '2026-12-10');
ok('12-10 local: net 7.5, capital +100 −50', d10.netProfit === 7.5 && d10.capitalDeposits === 100 && d10.capitalWithdrawals === 50);
ok('days add up to the span', d9.netProfit + d10.netProfit === s.netProfit);

// Pending (credit) and superseded rows stay out, like the report before; expense share is taken off
const extra = buildPartnerStatement({
  profitHistory: [
    { invoiceId: 'A', amount: 4, createdAt: '2026-12-10T08:00:00Z', isDebt: true },
    { invoiceId: 'B', amount: 2, createdAt: '2026-12-10T08:00:00Z', superseded: true },
    { invoiceId: 'C', amount: 1.23456789, createdAt: '2026-12-10T08:00:00Z' },
  ],
  expenseHistory: [{ amount: 0.1, createdAt: '2026-12-10T09:00:00Z', type: 'rent' }, { amount: 0.2, date: '2026-12-10', type: 'x' }],
  capitalHistory: [{ amount: 7, type: 'deposit', date: '2026-12-10T10:00:00Z', target: 'balance' }],
}, '2026-12-10', '2026-12-10');
ok('pending and superseded rows are not counted', extra.netProfit === 1.23456789);
ok('expense share 0.1 + 0.2 = 0.3 exactly (8 decimals)', extra.expenseShare === 0.3);
ok('a deposit to the balance is not capital', extra.balanceDeposits === 7 && extra.capitalDeposits === 0);
ok('out-of-range rows are excluded', buildPartnerStatement(live, '2026-12-11', '2026-12-31').movements.length === 0);

const datedRefund = buildPartnerStatement({ profitHistory: [
  P('DATED', 10, '2026-12-09T17:00:00Z'),
  { ...P('DATED', -5, '2026-12-10T17:00:00Z'), isReversal: true },
] }, '2026-12-09', '2026-12-10');
ok('a recorded refund adjustment has its own date and kind',
  datedRefund.netProfit === 5 && datedRefund.movements[0].kind === 'refund_adjustment'
  && datedRefund.movements[0].amount === -5 && datedRefund.movements[1].amount === 10);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
