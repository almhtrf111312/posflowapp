import { invalidateProductsCache } from './products-cloud';
import { emitEvent, EVENTS } from '../events';
import { addWithdrawalFromShift, getActiveShift } from '../cashbox-store';
/**
 * Purchase Queue Processor - processes offline purchase operations
 * Handles quick_purchase and purchase_invoice types from the sync queue
 */

import { supabase } from '@/integrations/supabase/client';
import { finalizePurchaseInvoiceCloud, invalidatePurchaseInvoicesCache } from './purchase-invoices-cloud';
import { getOwnerIdForInsert, filterTablePayload } from '@/lib/supabase-store';
import { extractErrorMessage } from '@/lib/sync-queue';

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

/** Finalize through the atomic server function; a false result must keep the operation in the queue. */
async function finalizeOrThrow(invoiceId: string, replaceItems?: Parameters<typeof finalizePurchaseInvoiceCloud>[1], occurredAt?: string | null): Promise<void> {
  const ok = await finalizePurchaseInvoiceCloud(invoiceId, replaceItems, occurredAt);
  if (!ok) throw new Error('فشل اعتماد فاتورة المشتريات على الخادم');
}

interface QuickPurchaseData {
  operationId?: string;
  productName: string;
  quantity: number;
  costPrice: number;
  paymentMethod?: 'cash' | 'credit';
  shiftId?: string;
  /** Required for credit purchases (audit F7, 2026-11-24): the supplier the purchase is owed to. */
  supplierId?: string;
  /** The device's local day when the purchase was made (YYYY-MM-DD, owner 2026-12-10); older queue items have none. */
  invoiceDate?: string;
}

interface PurchaseInvoiceData {
  invoiceNumber: string;
  supplierName: string;
  supplierCompany?: string;
  supplierId?: string;
  amountPaid?: number;
  paidFrom?: 'drawer' | 'external';
  paidShiftId?: string;
  /** Currency the cash was paid in (USD or an enabled currency), its units and rate (server checks them, F-01). */
  paidCurrency?: string;
  paidCurrencyAmount?: number;
  paidRate?: number;
  invoiceDate: string;
  notes?: string;
  imageUrl?: string;
  items: Array<{
    product_name: string;
    barcode?: string;
    category?: string;
    quantity: number;
    cost_price: number;
    sale_price?: number;
    product_id?: string;
    serials?: string[];
  }>;
  /** The invoice already exists in the cloud (created online as a draft): finalize it instead of creating a new one. */
  existingInvoiceId?: string;
  /** The supplier was added without a connection: find or create it by name first (create_supplier_atomic is idempotent by name). */
  createSupplierByName?: boolean;
}

export async function processQuickPurchaseFromQueue(data: QuickPurchaseData, occurredAt?: string | null): Promise<boolean> {
  if (!isUuid(data.operationId) || !data.paymentMethod) {
    throw new Error('عملية شراء قديمة تحتاج مطابقة الفاتورة والمخزون قبل إعادة إرسالها');
  }
  const { data: result, error } = await supabase.rpc('process_quick_purchase_atomic' as never, {
    _operation_id: data.operationId,
    _purchase: data,
    // W-19: the purchase keeps the time it was made (the server clamps it)
    ...(occurredAt ? { _occurred_at: occurredAt } : {}),
  } as never);
  if (error) throw new Error(extractErrorMessage(error));
  const confirmation = result as { success?: boolean; cash_amount?: number; shift_id?: string } | null;
  if (!confirmation?.success) throw new Error('لم يؤكد الخادم اعتماد الشراء السريع');

  // Reflect a server-confirmed movement locally at most once, including after a lost response.
  if (confirmation.shift_id && confirmation.shift_id === getActiveShift()?.id &&
      Number(confirmation.cash_amount) > 0) {
    const marker = 'hp_quick_purchase_cash_' + data.operationId;
    try {
      if (!localStorage.getItem(marker)) {
        localStorage.setItem(marker, '1');
        addWithdrawalFromShift(Number(confirmation.cash_amount), 'USD');
      }
    } catch (error) {
      console.warn('Quick purchase committed; local drawer display could not be refreshed:', error);
    }
  }
  invalidatePurchaseInvoicesCache();
  invalidateProductsCache();
  emitEvent(EVENTS.PURCHASES_UPDATED);
  emitEvent(EVENTS.PRODUCTS_UPDATED);
  return true;
}

export async function processPurchaseInvoiceFromQueue(data: PurchaseInvoiceData, operationId?: string, occurredAt?: string | null): Promise<boolean> {
  const { data: { user }, error: authErr } = await supabase.auth.getUser();
  if (authErr || !user) {
    throw new Error('المستخدم غير مسجل الدخول لمزامنة فاتورة المشتريات');
  }

  // استخدام owner_id لضمان عزل الصلاحيات
  const ownerId = await getOwnerIdForInsert() || user.id;

  if (!data.supplierId && data.createSupplierByName && data.supplierName?.trim()) {
    const { data: sid, error: supErr } = await supabase.rpc('create_supplier_atomic', {
      _name: data.supplierName.trim(), _company: data.supplierCompany?.trim() || null, _phone: null, _notes: null,
    });
    if (supErr || !sid) throw new Error(`تعذر إنشاء المورد: ${extractErrorMessage(supErr)}`);
    data = { ...data, supplierId: String(sid) };
  }

  // Stable invoice id: the existing cloud invoice when there is one, otherwise the queue operation id.
  // Either way a retry never creates a second invoice, and the queued items are the source of truth.
  const stableId = isUuid(data.existingInvoiceId)
    ? data.existingInvoiceId
    : (isUuid(operationId) ? operationId : undefined);
  let invoiceId: string | undefined;

  if (stableId) {
    const { data: existing, error: existingErr } = await supabase
      .from('purchase_invoices')
      .select('id, status')
      .eq('id', stableId)
      .maybeSingle();
    if (existingErr) {
      throw new Error(`تعذر التحقق من فاتورة المشتريات: ${extractErrorMessage(existingErr)}`);
    }
    if (existing) {
      if (existing.status === 'finalized') return true;
      // A previous attempt created the invoice but did not finish: its items are replaced by the queued ones in the
      // same server transaction as the finalize (below), never as a separate delete.
      invoiceId = stableId;
      // The payment chosen at finalize time must reach an invoice that already exists in the cloud too (before, only a
      // new invoice got amount_paid, so an online draft finalized offline lost its cash payment).
      const { error: payErr } = await supabase.from('purchase_invoices').update({
        amount_paid: data.amountPaid || 0,
        paid_from: data.amountPaid ? data.paidFrom || 'external' : null,
        paid_shift_id: data.paidFrom === 'drawer' ? data.paidShiftId || null : null,
        paid_currency: data.amountPaid ? data.paidCurrency || 'USD' : null,
        paid_currency_amount: data.amountPaid && data.paidCurrency && data.paidCurrency !== 'USD' ? data.paidCurrencyAmount ?? null : null,
        paid_rate: data.amountPaid && data.paidCurrency && data.paidCurrency !== 'USD' ? data.paidRate ?? null : null,
        payment_method: data.amountPaid ? 'cash' : 'credit',
      } as never).eq('id', stableId);
      if (payErr) throw new Error(`تعذر تسجيل دفعة الفاتورة: ${extractErrorMessage(payErr)}`);
    }
  }

  if (!invoiceId) {
    // Create the invoice
    const invPayload = filterTablePayload('purchase_invoices', {
      ...(stableId ? { id: stableId } : {}),
      user_id: ownerId,
      invoice_number: data.invoiceNumber,
      supplier_name: data.supplierName,
      supplier_company: data.supplierCompany || null,
      supplier_id: data.supplierId || null,
      amount_paid: data.amountPaid || 0,
      paid_from: data.amountPaid ? data.paidFrom || 'external' : null,
      paid_shift_id: data.paidFrom === 'drawer' ? data.paidShiftId || null : null,
      paid_currency: data.amountPaid ? data.paidCurrency || 'USD' : null,
      paid_currency_amount: data.amountPaid && data.paidCurrency && data.paidCurrency !== 'USD' ? data.paidCurrencyAmount ?? null : null,
      paid_rate: data.amountPaid && data.paidCurrency && data.paidCurrency !== 'USD' ? data.paidRate ?? null : null,
      payment_method: data.amountPaid ? 'cash' : 'credit',
      invoice_date: data.invoiceDate,
      expected_items_count: 0,
      expected_total_quantity: 0,
      expected_grand_total: 0,
      actual_items_count: data.items.length,
      actual_total_quantity: data.items.reduce((s, i) => s + i.quantity, 0),
      actual_grand_total: data.items.reduce((s, i) => s + i.quantity * i.cost_price, 0),
      status: 'draft',
      notes: data.notes || null,
      image_url: data.imageUrl || null,
    });

    const { data: invoice, error: invError } = await supabase
      .from('purchase_invoices')
      .insert(invPayload as never)
      .select()
      .single();

    if (invError || !invoice) {
      throw new Error(`فشل إنشاء فاتورة المشتريات: ${extractErrorMessage(invError)}`);
    }
    invoiceId = invoice.id;
  }

  const itemRows = data.items.map(item => ({
    product_name: item.product_name,
    barcode: item.barcode || undefined,
    category: item.category || undefined,
    quantity: item.quantity,
    cost_price: item.cost_price,
    sale_price: item.sale_price || 0,
    product_id: item.product_id || undefined,
    serials: item.serials && item.serials.length ? item.serials : null,
  }));

  if (itemRows.length === 0) {
    throw new Error('Invalid item: purchase invoice has no items');
  }

  // Review 2026-12-06 (migration 20261206170000): the queued items replace the draft's items and the invoice is finalized
  // in ONE server transaction. A cut can no longer leave an empty or partial draft; a replay after a lost answer is a no-op.
  await finalizeOrThrow(invoiceId as string, itemRows, occurredAt);
  return true;
}

