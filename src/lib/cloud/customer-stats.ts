/**
 * Customer Stats - Single Source of Truth
 * =======================================
 * كل أرقام العميل (عدد الفواتير، المشتريات، الديون) تُحسب من الفواتير النشطة والسلف النقدية.
 * الفواتير المستردة أو الملغاة لا تُحتسب إطلاقاً.
 */

import type { Debt } from './debts-cloud';
import { round8 } from '../money-engine';
import { loadInvoicesCloud, Invoice } from './invoices-cloud';

export interface CustomerStats {
  invoiceCount: number;
  totalPurchases: number;
  totalDebt: number;
}

export const EMPTY_CUSTOMER_STATS: CustomerStats = {
  invoiceCount: 0,
  totalPurchases: 0,
  totalDebt: 0,
};

const INACTIVE_STATUSES = new Set(['refunded', 'cancelled']);

export const isActiveInvoice = (invoice: Invoice): boolean =>
  !INACTIVE_STATUSES.has(String(invoice.status));

/** الرصيد المتبقي على فاتورة بيع مؤجل (0 للنقدي أو المسدّد) */
export const remainingDebtOf = (invoice: Invoice): number => {
  if (invoice.paymentType !== 'debt') return 0;
  if (!isActiveInvoice(invoice) || invoice.status === 'paid' || invoice.status === 'written_off') return 0;
  return typeof invoice.debtRemaining === 'number'
    ? Math.max(0, invoice.debtRemaining)
    : Math.max(0, round8(invoice.total - (invoice.debtPaid || 0)));
};

export const normalizeCustomerKey = (name?: string | null): string =>
  (name || '').trim().toLowerCase();

export function invoicePaidAmount(inv: Invoice) {
  if (!isActiveInvoice(inv)) return 0;
  if (inv.status === 'written_off') return inv.debtPaid || 0;
  return Math.max(0, round8(inv.total - remainingDebtOf(inv)));
}

// The local invoice window can be shorter than the life of an outstanding debt.
export function standaloneDebts(invoices: Invoice[], debts: Debt[]) {
  const loaded = new Set(invoices.map(i => i.id));
  return debts.filter(d => !d.isCancelled && (d.isCashDebt ||
    (!loaded.has(d.invoiceId) && !d.isWrittenOff && d.remainingDebt > 0)));
}

export function customerStatementTotals(invoices: Invoice[], debts: Debt[]) {
  const active = invoices.filter(isActiveInvoice);
  const loans = standaloneDebts(invoices, debts);
  return {
    totalPurchases: round8(active.reduce((sum,i) => sum + i.total, 0)),
    totalPaid: round8(active.reduce((sum,i) => sum + invoicePaidAmount(i), 0)
      + loans.reduce((sum,d) => sum + d.totalPaid, 0)),
    totalDebt: round8(active.reduce((sum,i) => sum + remainingDebtOf(i), 0)
      + loans.reduce((sum,d) => sum + (d.isWrittenOff ? 0 : d.remainingDebt), 0)),
  };
}

export function buildCustomersStatsMap(invoices: Invoice[], debts: Debt[] = []): Map<string, CustomerStats> {
  const map = new Map<string, CustomerStats>();
  const add = (row: Invoice | Debt, purchases: number, debt: number, count: number) => {
    const name = normalizeCustomerKey(row.customerName);
    // Keep unlinked legacy rows separate from other customers sharing this name.
    const keys = [row.customerId ? 'id:' + row.customerId : name && 'legacy:' + name, name && 'name:' + name];
    for (const key of keys) {
      if (!key) continue;
      const stats = map.get(key) || { ...EMPTY_CUSTOMER_STATS };
      stats.invoiceCount += count;
      stats.totalPurchases = round8(stats.totalPurchases + purchases);
      stats.totalDebt = round8(stats.totalDebt + debt);
      map.set(key, stats);
    }
  };
  for (const inv of invoices) if (isActiveInvoice(inv)) add(inv, inv.total, remainingDebtOf(inv), 1);
  for (const d of standaloneDebts(invoices, debts)) if (!d.isWrittenOff) add(d, 0, d.remainingDebt, 0);
  return map;
}

export function getCustomerStatsFrom(
  map: Map<string, CustomerStats>,
  customer: { id?: string | null; name?: string | null }
): CustomerStats {
  const name = normalizeCustomerKey(customer.name);
  if (!customer.id) return map.get('name:' + name) || { ...EMPTY_CUSTOMER_STATS };
  const linked = map.get('id:' + customer.id) || EMPTY_CUSTOMER_STATS;
  const legacy = map.get('legacy:' + name) || EMPTY_CUSTOMER_STATS;
  return {
    invoiceCount: linked.invoiceCount + legacy.invoiceCount,
    totalPurchases: round8(linked.totalPurchases + legacy.totalPurchases),
    totalDebt: round8(linked.totalDebt + legacy.totalDebt),
  };
}

/** فواتير عميل واحد النشطة — مطابقة بالمعرّف مع رجوع للاسم */
export function filterCustomerInvoices(
  invoices: Invoice[],
  customer: { id?: string | null; name?: string | null }
): Invoice[] {
  const nameKey = normalizeCustomerKey(customer.name);
  return invoices.filter(inv => {
    if (!isActiveInvoice(inv)) return false;
    if (customer.id && inv.customerId) return inv.customerId === customer.id;
    return normalizeCustomerKey(inv.customerName) === nameKey;
  });
}

/** يحمّل الفواتير ويبني الخريطة (يستفيد من كاش الفواتير) */
export async function loadCustomersStatsMap(): Promise<Map<string, CustomerStats>> {
  const { loadDebtsCloud } = await import('./debts-cloud');
  const [invoices, debts] = await Promise.all([loadInvoicesCloud(), loadDebtsCloud()]);
  return buildCustomersStatsMap(invoices, debts);
}
