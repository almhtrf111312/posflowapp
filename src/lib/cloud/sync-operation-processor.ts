import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import type { QueuedOperation } from '@/lib/sync-queue';
import { filterTablePayload, getOwnerIdForInsert } from '@/lib/supabase-store';
import { isClosedShiftRefusal, tagClosedShiftRefusal } from '@/lib/closed-shift-refusal';
import { invalidatePartnersCache } from './partners-cloud';
import { writeShiftTransactionRow } from './cashbox-cloud';
import { queuedOccurredAt, withOccurredAt } from '@/lib/occurred-at';

const sb = supabase;

type Tables = Database['public']['Tables'];
type RpcArgs<F extends keyof Database['public']['Functions']> = Database['public']['Functions'][F]['Args'];

// Queued payloads are untyped JSON that filterTablePayload has already reduced to the table's known columns,
// so these two helpers are the single place where the queue's data is read as a typed table row.
const asInsert = <T extends keyof Tables>(row: Record<string, unknown>) => row as unknown as Tables[T]['Insert'];
const asUpdate = <T extends keyof Tables>(row: Record<string, unknown>) => row as unknown as Tables[T]['Update'];

async function assertSuccess(request: PromiseLike<{ error: { message?: string; details?: string; hint?: string; code?: string } | null }>): Promise<boolean> {
  const { error } = await request;
  if (error) {
    const code = error.code ? `[${error.code}] ` : '';
    const details = error.details ? ` (${error.details})` : '';
    const hint = error.hint ? ` [تلميح: ${error.hint}]` : '';
    throw new Error(`${code}${error.message || 'فشلت العملية السحابية'}${details}${hint}`.trim());
  }
  return true;
}

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

// A queued shift open that the server refuses (a shift is already open for this cashier) must not retry forever:
// the operation is treated as handled and the local copy is dropped, so the device adopts the server's open shift.
async function dropRejectedShiftOpen(shiftId: string, error: unknown): Promise<boolean> {
  const { isShiftAlreadyOpenError } = await import('../shift-adopt');
  if (!isShiftAlreadyOpenError(error)) throw error;
  try {
    const { dropLocalShift } = await import('../cashbox-store');
    if (shiftId) dropLocalShift(shiftId);
  } catch { /* best-effort */ }
  return true;
}

// A refusal because the operation's shift is closed (text of the server messages in add_expense_atomic and friends).
export { isClosedShiftRefusal };

function notifyClosedShiftPending(what: string): void {
  import('@/hooks/use-smart-toast').then(({ showSmartToast }) => showSmartToast({
    type: 'warning',
    title: `${what} معلّق: ورديته أُغلقت قبل المزامنة`,
    description: 'لم يُرحَّل إلى وردية أخرى ولم يُسجَّل تلقائيًا. راجعه في العمليات المعلقة وطابقه يدويًا.',
  } as never)).catch(() => {});
}

/**
 * F-20 / D-29 for every drawer operation of the queue (not only expenses): a refusal because the operation's shift closed
 * before it synced is parked for the owner's manual reconciliation instead of being retried. The queue recognises "(F-20)".
 */
export function closedShiftError(message: string, what: string): Error {
  if (isClosedShiftRefusal(message)) notifyClosedShiftPending(what);
  return new Error(tagClosedShiftRefusal(message));
}

export async function processGenericQueuedOperation(operation: QueuedOperation): Promise<boolean> {
  const data = operation.data;
  // W-19: every replayed money RPC carries the time the operation was made (the server clamps it).
  const occurredAt = queuedOccurredAt(operation);

  switch (operation.type) {
    case 'profit_record': {
      // Legacy queued item. Direct inserts into profit_records are refused since S-2 (F-25): the server writes the sale's
      // profit snapshot itself from the invoice (idempotent), so the old item is replayed through that RPC.
      const legacyInvoice = String(data.invoice_id || data.invoiceId || '');
      if (!legacyInvoice) throw new Error('سجل ربح قديم بلا رقم فاتورة. يلزم مطابقته يدويًا.');
      const { error } = await (sb.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>)(
        'record_sale_profit_snapshot', { _invoice_number: legacyInvoice });
      if (error) throw new Error(error.message || 'فشل تسجيل ربح الفاتورة');
      return true;
    }
    case 'profit_snapshot': {
      if (!data.invoiceId) throw new Error('Missing invoice for profit snapshot');
      const { error } = await (sb.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>)(
        'record_sale_profit_snapshot', { _invoice_number: String(data.invoiceId) });
      if (error) throw new Error(error.message || 'فشل تسجيل ربح الفاتورة');
      return true;
    }
    case 'profit_reverse':
      // The reversal keeps the time it happened on the device (D-12 dates the profit reduction), not the sync time
      return assertSuccess(sb.from('profit_records').update({
        is_reversed: true,
        reversed_at: typeof data.reversedAt === 'string' && data.reversedAt ? data.reversedAt : new Date().toISOString(),
      }).eq('invoice_id', String(data.invoiceId || '')).eq('is_reversed', false));
    case 'shift_open':
    case 'cash_shift_upsert': {
      // W-2: opened through open_cash_shift_atomic (same id, idempotent); "already open" is dropped as before.
      const { openShiftFromPayload } = await import('./cashbox-cloud');
      try {
        await openShiftFromPayload(data as Record<string, unknown>);
        return true;
      } catch (e) {
        return dropRejectedShiftOpen(String(data.id ?? ''), e);
      }
    }
    case 'shift_close': {
      const shiftId = String(data.shiftId || '');
      if (!shiftId) throw new Error('Missing shift id');
      // Older queued payloads carried client-computed columns (actual_balance, variance_reason).
      // The close always goes through the atomic server function, which recomputes expected balance and variance.
      const actualBalance = Number(data.actualBalance ?? data.actual_balance ?? 0);
      const rawReason = data.varianceReason ?? data.variance_reason ?? null;
      const { data: closeResult, error: closeError } = await sb.rpc('close_cash_shift_atomic', withOccurredAt({
        _shift_id: shiftId,
        _actual_balance: Number.isFinite(actualBalance) ? actualBalance : 0,
        _variance_reason: rawReason ? String(rawReason) : null,
        _decision: data.decision === 'defer' ? 'defer' : 'accept',
        _counts: Array.isArray(data.counts) && data.counts.length > 0 ? data.counts : null,
      }, occurredAt));
      if (closeError) throw new Error(closeError.message);
      if (!(closeResult as { success?: boolean } | null)?.success) {
        throw new Error('فشل إقفال الوردية على الخادم');
      }
      return true;
    }
    case 'shift_transaction': {
      const cleanData = filterTablePayload('shift_transactions', data);
      const ownerId = await getOwnerIdForInsert();
      if (!ownerId) throw new Error('No owner id');
      // Older queued rows have no id: the queue operation id keeps retries idempotent
      const rowId = isUuid(cleanData.id) ? cleanData.id : (isUuid(operation.id) ? operation.id : undefined);
      await writeShiftTransactionRow({ ...cleanData, ...(rowId ? { id: rowId } : {}), user_id: ownerId }, occurredAt);
      return true;
    }
    case 'expense': {
      // نوع قديم: لا إدخال مباشر على جدول expenses. يمرّ عبر الدالة الذرية (قفل الفترة، حصص الشركاء، منع التكرار).
      const amount = Number(data.amount);
      if (!(amount > 0)) throw new Error('Invalid legacy expense operation');
      const { error } = await sb.rpc('add_expense_atomic', withOccurredAt({
        _operation_id: String(data.id || data.operationId || operation.id),
        _expense_type: String(data.expense_type || data.type || 'other'),
        _amount: amount,
        _description: (data.description as string | undefined) ?? null,
        ...(data.date ? { _date: String(data.date) } : {}),
        _notes: (data.notes as string | undefined) ?? null,
        ...(data.original_currency ? {
          _original_currency: String(data.original_currency),
          _original_amount: data.original_amount != null ? Number(data.original_amount) : null,
          _exchange_rate: data.exchange_rate != null ? Number(data.exchange_rate) : null,
        } : {}),
      }, occurredAt));
      if (error) throw new Error(error.message);
      return true;
    }
    case 'debt': {
      // F-25: replay through the atomic RPC with the same client id (idempotent), never a direct insert into debts.
      if (!data.id) throw new Error('دين مؤجل بلا معرّف. يلزم مطابقته يدويًا.');
      const { createManualDebtRpc } = await import('./debts-cloud');
      await createManualDebtRpc(data as Record<string, unknown>, occurredAt);
      return true;
    }
    case 'expense_atomic': {
      const { uniqueKey: _u, ...args } = data;
      const { error } = await sb.rpc('add_expense_atomic', withOccurredAt(args, occurredAt) as unknown as RpcArgs<'add_expense_atomic'>);
      if (error && args._shift_id && isClosedShiftRefusal(error.message)) {
        // F-20: the drawer shift was closed before this offline expense synced. It is NOT moved to another drawer and NOT
        // recorded without a drawer on its own: it stays pending (same operation id) for the owner's manual reconciliation.
        notifyClosedShiftPending('مصروف');
        throw new Error('مصروف مؤجل وورديته أُغلقت قبل المزامنة. يبقى معلقًا للمطابقة اليدوية من المالك (F-20).');
      }
      if (error) throw new Error(error.message);
      return true;
    }
    case 'debt_payment': {
      if (!data.debtId || !data.operationId) throw new Error('Invalid debt payment');
      // استخدام الوردية المحفوظة وقت الدفع أولاً، وإلا الوردية المفتوحة الحالية عند المزامنة. التحويل البنكي لا يدخل الصندوق.
      const paymentMethod = data.method === 'transfer' ? 'transfer' : 'cash';
      let replayShiftId: string | null = null;
      if (paymentMethod === 'cash') {
        if (typeof data.shiftId === 'string' && data.shiftId.trim().length > 0) {
          replayShiftId = data.shiftId.trim();
        } else {
          throw new Error('دفعة نقدية مؤجلة بلا وردية أصلية. يلزم مطابقتها قبل ترحيلها.');
        }
      }
      let debtId = String(data.debtId);
      // A sale created offline has a provisional invoice number, not a server debt UUID.
      if (data.saleOperationId) {
        const owner = await getOwnerIdForInsert();
        if (!owner) throw new Error('تعذر التحقق من مالك الدين');
        const sale = await sb.from('invoices').select('invoice_number').eq('user_id', owner)
          .eq('operation_id', String(data.saleOperationId)).maybeSingle();
        if (sale.error || !sale.data?.invoice_number) throw new Error(sale.error?.message || 'فاتورة الدين بانتظار المزامنة');
        const debt = await sb.from('debts').select('id').eq('user_id', owner)
          .eq('invoice_id', sale.data.invoice_number).eq('is_cash_debt', false).maybeSingle();
        if (debt.error || !debt.data?.id) throw new Error(debt.error?.message || 'تعذر مطابقة الدين مع فاتورة البيع');
        debtId = debt.data.id;
      }
      const { error } = await sb.rpc('record_debt_payment_atomic', withOccurredAt({
        _debt_id: debtId,
        _amount: Number(data.amount),
        _operation_id: String(data.operationId),
        _shift_id: replayShiftId,
        _currency: data.currency ? String(data.currency) : 'USD',
        _currency_amount: data.currencyAmount != null ? Number(data.currencyAmount) : null,
        _exchange_rate: data.exchangeRate != null ? Number(data.exchangeRate) : null,
        _payment_method: paymentMethod,
      }, occurredAt));
      if (error) throw closedShiftError(error.message, 'تسديد دين');
      return true;
    }
    case 'restaurant_driver': {
      const fn = String(data.fn);
      if (!['restaurant_driver_save_atomic', 'restaurant_delivery_terms_atomic', 'restaurant_driver_settle_atomic'].includes(fn)) throw new Error('Invalid driver operation');
      const args = { ...(data.args as Record<string, unknown>) };
      if (fn === 'restaurant_driver_settle_atomic') args._occurred_at = queuedOccurredAt(operation);
      const result = await sb.rpc(fn as never, args as never);
      if (result.error) throw closedShiftError(result.error.message, 'دفعة سائق');
      if (fn === 'restaurant_driver_settle_atomic') {
        invalidatePartnersCache();
        const { invalidateExpensesCache } = await import('./expenses-cloud');
        const { emitEvent, EVENTS } = await import('../events');
        invalidateExpensesCache();
        emitEvent(EVENTS.EXPENSES_UPDATED);
        emitEvent(EVENTS.PARTNERS_UPDATED);
      }
      return true;
    }
    case 'restaurant_op': {
      // Restaurant tables/orders (no money): replayed with the device ids; a server refusal is final (restaurant-cloud).
      const { replayRestaurantOp } = await import('./restaurant-cloud');
      return replayRestaurantOp(data);
    }
    case 'store_credit_op': {
      // Replays the user's store-credit action with its ORIGINAL operation id: the server returns the first result for a repeated id.
      const { creditRpcCall } = await import('../store-credit-op');
      const call = creditRpcCall(data as unknown as import('../store-credit-op').CreditOpData);
      const { error } = await (sb.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>)(call.fn, withOccurredAt(call.args, occurredAt));
      if (error) throw new Error(error.message || 'فشلت عملية رصيد العميل');
      return true;
    }
    case 'partner_withdrawal': {
      if (!data.partnerId || !data.operationId) throw new Error('Invalid partner withdrawal');
      // _operation_id يمنع تكرار السحب إن أُعيدت المحاولة (الخادم يرد already_processed)
      const { data: wRes, error } = await sb.rpc('partner_withdrawal_atomic', withOccurredAt({
        _partner_id: String(data.partnerId),
        _amount: Number(data.amount),
        _withdrawal_type: String(data.withdrawalType),
        _notes: (data.notes as string | undefined) ?? null,
        _shift_id: typeof data.shiftId === 'string' && data.shiftId.trim().length > 0 ? data.shiftId.trim() : null,
        _currency: data.currency ? String(data.currency) : 'USD',
        _original_amount: data.originalAmount != null ? Number(data.originalAmount) : null,
        _exchange_rate: data.exchangeRate != null ? Number(data.exchangeRate) : null,
        _operation_id: String(data.operationId),
      }, occurredAt));
      if (error) throw closedShiftError(error.message, 'سحب شريك');
      const wr = (wRes || {}) as { success?: boolean; error?: string; message?: string };
      if (!wr.success) throw closedShiftError(wr.error || wr.message || 'رفض الخادم عملية السحب', 'سحب شريك');
      invalidatePartnersCache();
      return true;
    }
    case 'shift_fx': {
      // D-44: an in-drawer currency exchange made offline, replayed with its ORIGINAL operation id (fx_out/fx_in post once).
      const { uniqueKey: _u, ...args } = data;
      const { error } = await sb.rpc('record_shift_fx_atomic', args as unknown as RpcArgs<'record_shift_fx_atomic'>);
      if (error) {
        const msg = error.message || 'فشل تحويل العملة';
        // The drawer closed before the exchange synced: parked for the owner's manual reconciliation (F-20), never moved.
        if (msg.includes('لا توجد وردية مفتوحة')) throw closedShiftError(`الوردية مغلقة: ${msg}`, 'تحويل عملة');
        throw new Error(msg);
      }
      return true;
    }
    case 'debt_writeoff': {
      const debtId = String(data.debtId || data.id || '');
      const reason = String(data.reason || 'شطب دين عبر المزامنة');
      if (!debtId) throw new Error('Missing debt id for writeoff');
      
      // استدعاء المعالجة الذرية لشطب الدين سحابياً
      const { error } = await sb.rpc('writeoff_debt_atomic', withOccurredAt({
        _debt_id: debtId,
        _reason: reason,
        _operation_id: String(data.operationId || operation.id)
      }, occurredAt));
      if (error) {
        // لا شطب بتحديث مباشر للجدول: الشطب يمر بالدالة الذرية فقط (صلاحية المالك، قيد الدين المعدوم، حصص الشركاء)
        throw new Error(error.message);
      }
      invalidatePartnersCache();
      return true;
    }
    case 'customer_create': {
      const ownerId = await getOwnerIdForInsert();
      if (!ownerId) throw new Error('No owner id');
      const cleanData = filterTablePayload('customers', data);
      // Idempotent: same client UUID never inserted twice
      return assertSuccess(sb.from('customers').upsert(asInsert<'customers'>({ ...cleanData, user_id: ownerId }), { onConflict: 'id', ignoreDuplicates: true }));
    }
    case 'customer_delete': {
      if (!data.id) throw new Error('Missing customer id');
      return assertSuccess(sb.from('customers').delete().eq('id', String(data.id)));
    }
    case 'customer_update': {
      const { id, ...updates } = data;
      if (!id) throw new Error('Missing customer id');
      const cleanUpdates = filterTablePayload('customers', updates);
      return assertSuccess(sb.from('customers').update(asUpdate<'customers'>(cleanUpdates)).eq('id', String(id)));
    }
    case 'sale': {
      if (data._operation === 'product_add') {
        const product = data.product;
        if (!product || typeof product !== 'object') throw new Error('Invalid offline product');
        const ownerId = await getOwnerIdForInsert();
        if (!ownerId) throw new Error('No owner id');
        const cleanProduct = filterTablePayload('products', product as Record<string, unknown>);
        // W-3: a replay of a product that already exists must not overwrite its stock (sales since then; the server also
        // refuses a direct quantity change), so an existing row is left as is.
        return assertSuccess(
          sb.from('products').upsert(asInsert<'products'>({ ...cleanProduct, user_id: ownerId }), { onConflict: 'id', ignoreDuplicates: true })
        );
      }
      if (data._operation === 'product_update') {
        if (!data.id || !data.updates || typeof data.updates !== 'object') throw new Error('Invalid product update');
        // W-3: the quantity goes through adjust_stock_atomic with the action's operation id (applied once)
        const { stockChangeFromQueue } = await import('../stock-adjust');
        const { rest: noStock, stock } = stockChangeFromQueue(data as Parameters<typeof stockChangeFromQueue>[0], operation.id);
        // W-6: prices/cost go through product_update_prices_atomic (an older queue item carries them inside `updates`)
        const { pricesFromQueue } = await import('../atomic-fields');
        const { rest, prices } = pricesFromQueue(data as { prices?: Record<string, number> | null }, noStock);
        const cleanUpdates = filterTablePayload('products', rest);
        if (Object.keys(cleanUpdates).length > 0) {
          await assertSuccess(sb.from('products').update(asUpdate<'products'>(cleanUpdates)).eq('id', String(data.id)));
        }
        if (prices) {
          const { updateProductPricesCloud } = await import('./products-cloud');
          await updateProductPricesCloud(String(data.id), prices);
        }
        if (stock) {
          const { adjustStockCloud } = await import('./products-cloud');
          await adjustStockCloud(String(data.id), stock, occurredAt);
        }
        return true;
      }
      if (data._operation === 'product_delete') {
        if (!data.id) throw new Error('Missing product id for deletion');
        const { error } = await sb.rpc('hard_delete_product_atomic', { _product_id: String(data.id) });
        if (error) {
          if (error.message?.includes('not found') || (error as typeof error & { code?: string }).code === 'P0002') return true;
          throw error;
        }
        return true;
      }
      // ✅ العمليات القديمة (legacy) — تمريرها بدون حجب الطابور
      console.warn('[SyncProcessor] Legacy sale queue item skipped (auto-cleaned):', operation.id, data);
      return true;
    }
    case 'store_settings_update': {
      const { saveStoreSettingsDirect } = await import('@/lib/supabase-store');
      return saveStoreSettingsDirect(data as Record<string, unknown>);
    }
    case 'recurring_expense_create': {
      const ownerId = await getOwnerIdForInsert();
      if (!ownerId) throw new Error('No owner id');
      const cleanData = filterTablePayload('recurring_expenses', data);
      return assertSuccess(sb.from('recurring_expenses').upsert(asInsert<'recurring_expenses'>({ ...cleanData, user_id: ownerId }), { onConflict: 'id', ignoreDuplicates: true }));
    }
    case 'recurring_expense_update': {
      const { id, ...updates } = data;
      if (!id) throw new Error('Missing recurring expense id');
      const cleanUpdates = filterTablePayload('recurring_expenses', updates);
      return assertSuccess(sb.from('recurring_expenses').update(asUpdate<'recurring_expenses'>(cleanUpdates)).eq('id', String(id)));
    }
    case 'recurring_expense_delete': {
      if (!data.id) throw new Error('Missing recurring expense id');
      return assertSuccess(sb.from('recurring_expenses').delete().eq('id', String(data.id)));
    }
    case 'category_create': {
      const ownerId = await getOwnerIdForInsert();
      if (!ownerId) throw new Error('No owner id');
      const cleanData = filterTablePayload('categories', data);
      return assertSuccess(sb.from('categories').upsert(asInsert<'categories'>({ ...cleanData, user_id: ownerId }), { onConflict: 'id', ignoreDuplicates: true }));
    }
    case 'category_update': {
      const { id, ...updates } = data;
      if (!id) throw new Error('Missing category id');
      const cleanUpdates = filterTablePayload('categories', updates);
      return assertSuccess(sb.from('categories').update(asUpdate<'categories'>(cleanUpdates)).eq('id', String(id)));
    }
    case 'category_delete': {
      if (!data.id) throw new Error('Missing category id');
      return assertSuccess(sb.from('categories').delete().eq('id', String(data.id)));
    }
    case 'expense_reverse': {
      if (!data.id) throw new Error('Missing expense id');
      const { data: revResult, error } = await sb.rpc('delete_expense_atomic', withOccurredAt({
        _expense_id: String(data.id),
        _reason: String(data.reason || 'تراجع بواسطة المستخدم'),
        _shift_id: typeof data.shiftId === 'string' && data.shiftId.trim().length > 0 ? data.shiftId.trim() : null,
      }, occurredAt));
      if (error) throw closedShiftError(error.message, 'تراجع عن مصروف');
      const serverResult = (revResult || {}) as { success?: boolean; error?: string };
      if (!serverResult.success) {
        throw closedShiftError(serverResult.error || 'رفض الخادم التراجع عن المصروف', 'تراجع عن مصروف');
      }
      invalidatePartnersCache();
      return true;
    }
    case 'maintenance_invoice': {
      // ACC-03 (migration 20261207030000): invoice + service line + partner profit + debt + drawer in ONE transaction.
      // The client operation id makes a replay return the first result; a closed shift is parked with (F-20).
      if (!data.operationId) throw new Error('Invalid maintenance invoice');
      const [{ maintenanceRpcArgs }, { saleAtForPosting }] = await Promise.all([import('./maintenance-invoice-atomic'), import('./pos-sale-atomic')]);
      const args = maintenanceRpcArgs(data as unknown as import('./maintenance-invoice-atomic').MaintenanceQueueData, saleAtForPosting);
      const { data: mRes, error } = await (sb.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>)(
        'process_maintenance_invoice_atomic', args as unknown as Record<string, unknown>);
      if (error) throw closedShiftError(error.message || 'فشل حفظ فاتورة الصيانة', 'فاتورة صيانة');
      if (!(mRes as { success?: boolean } | null)?.success) throw new Error('رفض الخادم فاتورة الصيانة');
      invalidatePartnersCache();
      // Cache refresh only (best-effort): the invoice is already posted, so a failure here must not fail the replay.
      try {
        const [{ invalidateInvoicesCache }, { invalidateDebtsCache }, { invalidateCustomersCache }, { emitEvent, EVENTS }] = await Promise.all([
          import('./invoices-cloud'), import('./debts-cloud'), import('./customers-cloud'), import('../events')]);
        invalidateInvoicesCache(); invalidateDebtsCache(); invalidateCustomersCache();
        emitEvent(EVENTS.INVOICES_UPDATED, null); emitEvent(EVENTS.DEBTS_UPDATED, null); emitEvent(EVENTS.PARTNERS_UPDATED, null);
      } catch (e) {
        console.warn('[sync] maintenance invoice posted; cache refresh failed:', e);
      }
      return true;
    }
    case 'maintenance_upsert': {
      const ownerId = await getOwnerIdForInsert();
      if (!ownerId) throw new Error('No owner id');
      const cleanData = filterTablePayload('maintenance_services', data);
      return assertSuccess(
        sb.from('maintenance_services').upsert(asInsert<'maintenance_services'>({ ...cleanData, user_id: ownerId }), { onConflict: 'id' })
      );
    }
    case 'maintenance_delete': {
      if (!data.id) throw new Error('Missing maintenance service id');
      return assertSuccess(sb.from('maintenance_services').delete().eq('id', String(data.id)));
    }
    case 'supplier_create': {
      // create_supplier_atomic returns the existing supplier when the name is already there: a replay never duplicates.
      if (!String(data.name || '').trim()) throw new Error('Missing supplier name');
      const { error } = await (sb.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>)(
        'create_supplier_atomic', { _name: String(data.name).trim(), _company: data.company || null, _phone: data.phone || null, _notes: data.notes || null });
      if (error) throw new Error(error.message || 'فشل إنشاء المورد');
      return true;
    }
    case 'library_member_create': {
      if (!data.id) throw new Error('Missing member id');
      const ownerId = await getOwnerIdForInsert();
      if (!ownerId) throw new Error('No owner id');
      const row = { id: data.id, user_id: data.user_id || ownerId, name: data.name, phone: data.phone ?? null, email: data.email ?? null,
        membership_status: data.membership_status || 'active', notes: data.notes ?? null };
      return assertSuccess(sb.from('library_members').upsert(row as never, { onConflict: 'id', ignoreDuplicates: true }));
    }
    case 'partner_create': {
      if (!data.id) throw new Error('Missing partner id');
      if (Number(data.initial_capital) > 0 || Number(data.current_capital) > 0) {
        // F-23: capital deposits are online-only. Never replay one.
        throw new Error('شريك برأس مال لا يُضاف دون اتصال (F-23)');
      }
      // W-6 (migration 20261207080000): created through partner_save_atomic with the same client id. A partner that
      // already exists (a late online create, or a replay) is left as is, like the old insert-or-ignore.
      const { data: existing, error: lookupError } = await sb.from('partners').select('id').eq('id', String(data.id)).maybeSingle();
      if (lookupError) throw lookupError;
      if (existing) return true;
      const { partnerProfileFields } = await import('../atomic-fields');
      const { error } = await sb.rpc('partner_save_atomic' as never, { _partner_id: String(data.id), _fields: partnerProfileFields(data) } as never);
      if (error) throw error;
      invalidatePartnersCache();
      return true;
    }
    default:
      throw new Error(`Unsupported sync operation: ${operation.type}`);
  }
}
