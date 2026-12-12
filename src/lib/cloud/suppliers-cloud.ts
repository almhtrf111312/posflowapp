import { supabase } from '@/integrations/supabase/client';
import { completePages } from '../complete-pages';
import { assertCurrencyUsable, round8 } from '../money-engine';
import { emitEvent, EVENTS } from '@/lib/events';
import { isLocalDataMode, raceNetwork, NETWORK_TIMED_OUT } from '@/hooks/use-network-status';
import { addToQueue, getPendingOperations } from '@/lib/sync-queue';

export interface SupplierBalance {
  id: string;
  name: string;
  company?: string | null;
  phone?: string | null;
  balance_due: number; // موجب = علينا للمورد، سالب = له رصيد دائن لنا
}

export interface SupplierLedgerRow {
  id: string;
  entry_type: 'purchase' | 'payment' | 'purchase_return' | 'adjustment' | 'refund';
  amount: number;
  payment_method?: string | null;
  payment_source?: 'drawer' | 'external' | null;
  note?: string | null;
  created_at: string;
}

export type SupplierMoneySource = 'drawer' | 'external';

// ---- Offline / weak network (owner 2026-12-06): the last list is kept on the device and suppliers added without a
// connection wait in the queue ('supplier_create'); they show with this id prefix until the server creates them.
export const PENDING_SUPPLIER_PREFIX = 'pending-supplier:';
export const isPendingSupplierId = (id?: string | null) => !!id && id.startsWith(PENDING_SUPPLIER_PREFIX);
const SUPPLIERS_CACHE_KEY = 'posflow_suppliers_cache_v1';
const SUPPLIERS_TIMEOUT_MS = 5000;
const readSuppliersCache = (): SupplierBalance[] => {
  try { const r = localStorage.getItem(SUPPLIERS_CACHE_KEY); return r ? (JSON.parse(r) as SupplierBalance[]) : []; } catch { return []; }
};
const writeSuppliersCache = (list: SupplierBalance[]) => { try { localStorage.setItem(SUPPLIERS_CACHE_KEY, JSON.stringify(list)); } catch { /* ignore */ } };
function withPendingSuppliers(list: SupplierBalance[]): SupplierBalance[] {
  const names = new Set(list.map(s => s.name.trim().toLowerCase()));
  const pending: SupplierBalance[] = [];
  try {
    for (const op of getPendingOperations()) {
      if (op.type !== 'supplier_create') continue;
      const name = String(op.data?.name || '').trim();
      if (!name || names.has(name.toLowerCase())) continue;
      names.add(name.toLowerCase());
      pending.push({ id: PENDING_SUPPLIER_PREFIX + op.id, name, company: (op.data?.company as string) || null, phone: (op.data?.phone as string) || null, balance_due: 0 });
    }
  } catch { /* ignore */ }
  return [...list, ...pending];
}

export async function loadSuppliersCloud(): Promise<SupplierBalance[]> {
  if (isLocalDataMode()) return withPendingSuppliers(readSuppliersCache());
  const data = await raceNetwork(completePages((from, to) => supabase
    .from('supplier_balances').select('*', { count: 'exact' })
    .order('name').order('id').range(from, to)), SUPPLIERS_TIMEOUT_MS)
    .catch(error => { console.error('loadSuppliersCloud', error); return null; });
  if (data === NETWORK_TIMED_OUT || !data) return withPendingSuppliers(readSuppliersCache());
  const list: SupplierBalance[] = data.map((r) => ({
    id: (r as { supplier_id?: string }).supplier_id ?? r.id,
    name: r.name,
    company: r.company,
    phone: r.phone,
    balance_due: Number(r.balance_due) || 0,
  }));
  writeSuppliersCache(list);
  return withPendingSuppliers(list);
}

/**
 * Creates a supplier (create_supplier_atomic, idempotent by name). Without a connection, or when the server does not
 * answer in 6 s, it is queued ('supplier_create') and a pending id is returned; the replay finds or creates it by name,
 * so a late online call and its replay never make two suppliers.
 */
export async function createSupplierCloud(input: { name: string; company?: string; phone?: string; notes?: string }): Promise<string> {
  const args = {
    _name: input.name.trim(),
    _company: input.company?.trim() || null,
    _phone: input.phone?.trim() || null,
    _notes: input.notes?.trim() || null,
  };
  const queue = () => {
    const opId = addToQueue('supplier_create', { name: args._name, company: args._company, phone: args._phone, notes: args._notes }, 10).id;
    emitEvent(EVENTS.PURCHASES_UPDATED);
    return PENDING_SUPPLIER_PREFIX + opId;
  };
  if (isLocalDataMode()) return queue();
  const res = await raceNetwork(supabase.rpc('create_supplier_atomic', args), 6000);
  if (res === NETWORK_TIMED_OUT) return queue();
  const { data, error } = res;
  if (error) throw error;
  emitEvent(EVENTS.PURCHASES_UPDATED);
  return data as string;
}

export async function loadSupplierLedgerCloud(supplierId: string): Promise<SupplierLedgerRow[]> {
  if (isPendingSupplierId(supplierId)) return [];
  const data = await completePages((from, to) => supabase
    .from('supplier_ledger_entries')
    .select('id, entry_type, amount, payment_method, payment_source, note, created_at', { count: 'exact' })
    .eq('supplier_id', supplierId)
    .order('created_at', { ascending: false }).order('id')
    .range(from, to));
  return data.map((r) => ({ ...r, amount: Number(r.amount) || 0 })) as SupplierLedgerRow[];
}

interface MoneyArgs {
  supplierId: string;
  amount: number;
  method?: string;
  note?: string;
  source: SupplierMoneySource;
  shiftId?: string | null;
  currency?: string;
  currencyAmount?: number;
  rate?: number;
  operationId?: string;
}

const moneyParams = (a: MoneyArgs) => (assertCurrencyUsable(a.currency), { // F-05
  _supplier_id: a.supplierId,
  _amount: a.amount,
  _method: a.method || 'cash',
  _note: a.note || null,
  _operation_id: a.operationId || crypto.randomUUID(),
  _source: a.source,
  _shift_id: a.source === 'drawer' ? a.shiftId || null : null,
  _currency: a.currency || 'USD',
  _currency_amount: a.currencyAmount ?? null,
  _rate: a.rate ?? null,
});

export async function paySupplierCloud(a: MoneyArgs): Promise<string> {
  const { data, error } = await supabase.rpc('pay_supplier_atomic', moneyParams(a));
  void import('../sync-history').then(m => m.logDirectSync(`direct-spay-${a.operationId || Date.now()}`, 'supplier_payment', `دفعة لمورد ${a.currencyAmount ?? a.amount} ${a.currency || 'USD'}`, !error, error?.message, undefined, 'purchase'));
  if (error) throw error;
  emitEvent(EVENTS.PURCHASES_UPDATED);
  return data as string;
}

export async function refundFromSupplierCloud(a: MoneyArgs): Promise<string> {
  const { data, error } = await supabase.rpc('supplier_refund_atomic', moneyParams(a));
  void import('../sync-history').then(m => m.logDirectSync(`direct-sref-${a.operationId || Date.now()}`, 'supplier_refund', `استرداد من مورد ${a.currencyAmount ?? a.amount} ${a.currency || 'USD'}`, !error, error?.message, undefined, 'purchase'));
  if (error) throw error;
  emitEvent(EVENTS.PURCHASES_UPDATED);
  return data as string;
}

export async function purchaseReturnCloud(invoiceId: string, lines: Array<{ item_id: string; quantity: number }>, reason: string, operationId?: string): Promise<unknown> {
  const { data, error } = await supabase.rpc('purchase_return_atomic', {
    _invoice_id: invoiceId,
    _lines: lines,
    _reason: reason,
    _operation_id: operationId || crypto.randomUUID(),
  });
  void import('../sync-history').then(m => m.logDirectSync(`direct-pret-${operationId || invoiceId}`, 'purchase_return', 'مرتجع مشتريات', !error, error?.message, undefined, 'purchase'));
  if (error) throw error;
  emitEvent(EVENTS.PURCHASES_UPDATED);
  emitEvent(EVENTS.PRODUCTS_UPDATED);
  return data;
}


export interface ShiftSupplierMoney {
  drawerPaid: number;
  drawerRefunded: number;
  externalPaid: number;
  externalRefunded: number;
}

/** دفعات/استردادات الموردين خلال وردية: ما خرج/دخل الصندوق مقابل ما تمّ خارجه */
export async function loadShiftSupplierMoney(shiftId: string, openedAt: string): Promise<ShiftSupplierMoney> {
  const out: ShiftSupplierMoney = { drawerPaid: 0, drawerRefunded: 0, externalPaid: 0, externalRefunded: 0 };
  const [tx, led] = await Promise.all([
    completePages((from, to) => supabase.from('shift_transactions').select('id, type, amount', { count: 'exact' })
      .eq('shift_id', shiftId).in('type', ['supplier_payment', 'supplier_refund']).order('id').range(from, to)),
    completePages((from, to) => supabase.from('supplier_ledger_entries').select('id, entry_type, amount', { count: 'exact' })
      .eq('payment_source', 'external').in('entry_type', ['payment', 'refund']).gte('created_at', openedAt)
      .order('id').range(from, to)),
  ]);
  for (const r of tx) {
    if (r.type === 'supplier_payment') out.drawerPaid = round8(out.drawerPaid + (Number(r.amount) || 0));
    else out.drawerRefunded = round8(out.drawerRefunded + (Number(r.amount) || 0));
  }
  for (const r of led) {
    const a = Math.abs(Number(r.amount) || 0);
    if (r.entry_type === 'payment') out.externalPaid = round8(out.externalPaid + a); else out.externalRefunded = round8(out.externalRefunded + a);
  }
  return out;
}
