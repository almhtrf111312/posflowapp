// Owner decision 2026-12-10: same name + same amount at the same time -> a duplicate-expense notice (keep or reverse).
// Runs the REAL module used by the notifications menu and the Expenses page (src/lib/expense-duplicates.ts).
const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};
import type { Expense } from '../cloud/expenses-cloud';
import { findDuplicateExpenses, acknowledgeDuplicate, acknowledgedDuplicateKeys, takeUnannouncedDuplicates, duplicatePairKey } from '../expense-duplicates';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };

const ex = (id: string, at: string, over: Partial<Expense> = {}): Expense => ({
  id, type: 'other' as Expense['type'], typeLabel: 'أخرى', category: 'other' as Expense['category'], customType: 'كهرباء المحل',
  amount: 25, date: at.slice(0, 10), month: at.slice(0, 7), distributions: [], createdAt: at, ...over,
});

const a = ex('a', '2026-12-10T08:00:00Z');
const b = ex('b', '2026-12-10T08:04:00Z');
let r = findDuplicateExpenses([a, b]);
ok('same name, same amount, 4 minutes apart -> one pair', r.length === 1 && r[0].first.id === 'a' && r[0].second.id === 'b');
ok('the later one is offered for reversal', r[0].second.id === 'b');
ok('11 minutes apart -> not a duplicate', findDuplicateExpenses([a, ex('c', '2026-12-10T08:11:01Z')]).length === 0);
ok('different amount -> not a duplicate', findDuplicateExpenses([a, ex('d', '2026-12-10T08:01:00Z', { amount: 25.01 })]).length === 0);
ok('different name -> not a duplicate', findDuplicateExpenses([a, ex('e', '2026-12-10T08:01:00Z', { customType: 'مياه' })]).length === 0);
ok('same USD but another currency amount -> not a duplicate',
  findDuplicateExpenses([ex('f', '2026-12-10T08:00:00Z', { originalCurrency: 'SAR', originalAmount: 93.75 }), ex('g', '2026-12-10T08:01:00Z', { originalCurrency: 'TRY', originalAmount: 850 })]).length === 0);
ok('a reversed expense is never part of a pair', findDuplicateExpenses([a, { ...b, is_reversed: true }]).length === 0);
ok('no custom name: the type label is the name', findDuplicateExpenses([ex('h', '2026-12-10T08:00:00Z', { customType: undefined, typeLabel: 'إيجار' }), ex('i', '2026-12-10T08:02:00Z', { customType: undefined, typeLabel: 'إيجار' })]).length === 1);

const rec = { notes: 'إيجار المحل - مصروف ثابت متكرر', customType: 'إيجار المحل' };
ok('fixed expense paid twice the same day (two devices, hours apart) -> a pair',
  findDuplicateExpenses([ex('r1', '2026-12-10T06:00:00Z', rec), ex('r2', '2026-12-10T13:00:00Z', rec)]).length === 1);
ok('fixed expense paid on two different days -> not a pair',
  findDuplicateExpenses([ex('r3', '2026-11-10T06:00:00Z', rec), ex('r4', '2026-12-10T06:00:00Z', rec)]).length === 0);

r = findDuplicateExpenses([a, b]);
acknowledgeDuplicate(r[0].key);
ok('«موافق» keeps both: the pair is not shown again', findDuplicateExpenses([a, b], acknowledgedDuplicateKeys()).length === 0);
ok('pair key does not depend on the order', duplicatePairKey('b', 'a') === duplicatePairKey('a', 'b'));
const three = findDuplicateExpenses([ex('x1', '2026-12-10T09:00:00Z'), ex('x2', '2026-12-10T09:01:00Z'), ex('x3', '2026-12-10T09:02:00Z')]);
ok('three identical -> two pairs (each later one reviewable)', three.length === 2);
ok('a notification is announced once per pair', takeUnannouncedDuplicates(three).length === 2 && takeUnannouncedDuplicates(three).length === 0);

console.log(`\nPassed Cases: ${passed}`);
console.log(`Failed Cases: ${failed}`);
process.exit(failed ? 1 : 0);
