import { round8 } from './money-engine';

interface DebtBalance {
  totalDebt: number;
  remainingDebt: number;
  totalPaid: number;
}

/** F-26: the ledger settles the exact balance when the credit is within five cents. */
export function applyLocalDebtSettlement(debt: DebtBalance, credit: number) {
  if (!Number.isFinite(credit) || round8(credit) <= 0) throw new Error('قيمة التسديد غير صالحة');
  const difference = round8(debt.remainingDebt - credit);
  if (difference < -0.05) throw new Error('المبلغ المدخل يتجاوز إجمالي الدين المتبقي');
  if (debt.remainingDebt <= 0) throw new Error('لا يمكن تسديد دين مغلق');
  if (difference <= 0.05) {
    return { totalPaid: debt.totalDebt, remainingDebt: 0, status: 'fully_paid' as const };
  }
  return { totalPaid: round8(debt.totalPaid + credit), remainingDebt: difference, status: 'partially_paid' as const };
}

// Apply only a contiguous chain of known balance changes. A retry or a refreshed cloud
// row must not have its already credited payment subtracted again.
export function projectedCollection(
  payments: readonly {data: Record<string, unknown>}[],
  target: {id?: string; invoiceId: string; saleOperationId?: string; totalDebt: number; totalPaid: number},
) {
  let paid = target.totalPaid;
  let found = false;
  const matches = payments.filter(({data}) =>
    (target.id ? data.debtId === target.id :
      data.saleOperationId ? data.saleOperationId === target.saleOperationId : data.invoiceId === target.invoiceId)
    && data.originalDebt === target.totalDebt);
  for (const {data} of matches.sort((a,b) => Number(a.data.beforePaid) - Number(b.data.beforePaid))) {
    const after = Number(data.afterPaid);
    if (!Number.isFinite(after) || after > target.totalDebt || after < 0 || after <= Number(data.beforePaid)) continue;
    if (paid === data.beforePaid || paid === after) { paid = after; found = true; }
  }
  if (!found) return null;
  const remainingDebt = round8(target.totalDebt - paid);
  return { totalPaid: paid, remainingDebt, status: remainingDebt === 0 ? 'fully_paid' as const : 'partially_paid' as const };
}
