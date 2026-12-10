import { toLocalDateString } from './date-utils';
import { fromUsd, toUsd } from './money-engine';
import type { RecurringExpense } from './recurring-expenses-store';

type Terms = Pick<RecurringExpense, 'amount' | 'originalAmount' | 'currency' | 'exchangeRate'>;

export function recurringEntryAmount(expense: Terms, rate: number): number {
  return expense.originalAmount ?? fromUsd(expense.amount, expense.currency || 'USD', expense.exchangeRate || rate);
}

export function editedRecurringTerms(expense: Terms, currency: string, originalAmount: number, rate: number) {
  const unchanged = currency === (expense.currency || 'USD') && originalAmount === recurringEntryAmount(expense, rate);
  return {
    currency,
    originalAmount,
    amount: unchanged ? expense.amount : toUsd(originalAmount, currency, rate),
    exchangeRate: unchanged ? expense.exchangeRate || rate : rate,
  };
}

export function recurringIsDue(due: string, today: string): boolean {
  return !due || toLocalDateString(due) <= today;
}

export function advanceRecurringDate(day: string, intervalDays: number): string {
  const [year, month, date] = toLocalDateString(day).split('-').map(Number);
  return toLocalDateString(new Date(year, month - 1, date + intervalDays, 12));
}
