import { isLocalDataMode } from '@/hooks/use-network-status';
import { isLocalOnlyMode } from '@/lib/subscription-lock';
/**
 * Sync Recovery - PosFlow
 * ===========================
 * إنقاذ وإلغاء العمليات العالقة في طابور المزامنة بأمان محاسبي وذري:
 * - الفصل بين إلغاء عملية غير متصلة (لم تصل السحابة) واسترداد فاتورة مؤكدة بالسحابة
 * - إرجاع كامل ومضمون للمخزون (حسب المنتج أو المستودع)
 * - عكس حركة النقد والربح والوردية بدقة
 * - معالجة أثر الدين والدفعة الأولى
 * - تعليم الفاتورة كملغاة مع الحفاظ على سجل التدقيق
 * - علامة دائمة (Cancellation Registry) تمنع إعادة الإنشاء أو الرفع
 * - منع حالات السباق (Race Conditions) بالقفل الذري
 * - عدم إعلان النجاح إذا فشل أي جزء من التعويض
 */

import { loadQueue, removeFromQueue, resetOperationForRetry, QueuedOperation } from './sync-queue';
import { emitEvent, EVENTS } from './events';
import { round8 } from './money-engine';
import { updateHistoryStatus } from './sync-history';
import {
  CancelledOpStatus,
  CancelledOperationRecord,
  getCancellationRecord,
  recordCancellation,
  updateCancellationRecord,
  loadCancellationRegistry,
} from './cancellation-registry';
import { reverseSaleFromShift } from './cashbox-store';
import { removeGrossProfit } from './profits-store';
import { markInvoiceCancelledLocally, markInvoiceRefundedLocally } from './cloud/invoices-cloud';
import { markOfflineDebtSaleSynced } from './cloud/debt-sale-handler';
import { deleteDebtByInvoiceId } from './debts-store';
import { supabase } from '@/integrations/supabase/client';
import { isGuestDemoMode } from './demo-data';

export interface StuckOperation {
  id: string;
  operationId: string;
  invoiceNumber?: string;
  type: QueuedOperation['type'];
  label: string;
  customerName?: string;
  total?: number;
  currency?: string;
  itemsCount: number;
  createdAt: string;
  retryCount: number;
  maxRetries: number;
  status: QueuedOperation['status'];
  error?: string;
  errorClass?: 'retryable' | 'terminal' | 'reconciliation';
  cancellationStatus?: CancelledOpStatus;
}

export interface DiscardResult {
  success: boolean;
  status: CancelledOpStatus;
  message: string;
  error?: string;
  operationId?: string;
  invoiceNumber?: string;
}

const TYPE_LABELS: Record<string, string> = {
  invoice_create: 'فاتورة نقدية',
  debt_sale_bundle: 'فاتورة بيع مؤجل',
  invoice_refund: 'استرداد فاتورة',
  invoice_refund_partial: 'استرداد جزئي للفاتورة',
  quick_purchase: 'شراء سريع',
  purchase_invoice: 'فاتورة شراء',
  expense: 'مصروف',
  debt_payment: 'سداد دين',
  profit_record: 'تسجيل ربح',
  shift_open: 'فتح وردية',
  shift_close: 'إغلاق وردية',
  shift_transaction: 'حركة وردية',
  store_settings_update: 'تحديث إعدادات المتجر والطباعة',
  sale: 'عملية بيع',
  debt: 'دين',
  stock_update: 'تحديث مخزون',
  customer_update: 'تحديث عميل',
  customer_create: 'إضافة عميل',
  supplier_create: 'إضافة مورد',
  library_member_create: 'إضافة عضو مكتبة',
  partner_create: 'إضافة شريك',
  restaurant_driver: 'حساب سائق',
  restaurant_op: 'طلب مطعم',
  expense_atomic: 'مصروف',
  customer_delete: 'حذف عميل',
  profit_snapshot: 'لقطة ربح',
  profit_reverse: 'عكس ربح',
  cash_shift_upsert: 'فتح وردية',
  debt_writeoff: 'شطب دين',
  recurring_expense_create: 'إضافة مصروف ثابت',
  recurring_expense_update: 'تعديل مصروف ثابت',
  recurring_expense_delete: 'حذف مصروف ثابت',
  category_create: 'إضافة تصنيف',
  category_update: 'تعديل تصنيف',
  category_delete: 'حذف تصنيف',
  expense_reverse: 'تراجع عن مصروف',
  partner_withdrawal: 'سحب شريك',
  shift_fx: 'تحويل عملة في الدرج',
  store_credit_op: 'رصيد متجر',
  maintenance_invoice: 'فاتورة صيانة',
  maintenance_upsert: 'فاتورة صيانة',
  maintenance_delete: 'حذف فاتورة صيانة',
  general_count: 'عدّ الصندوق العام',
  general_deposit: 'إيداع في الصندوق العام',
  supplier_payment: 'دفعة لمورد',
  supplier_refund: 'استرداد من مورد',
  purchase_return: 'مرتجع مشتريات',
  partner_deposit: 'إيداع شريك',
};

/** English names of the same operation types (same keys as TYPE_LABELS). */
const TYPE_LABELS_EN: Record<string, string> = {
  invoice_create: 'Cash invoice',
  debt_sale_bundle: 'Credit sale invoice',
  invoice_refund: 'Invoice refund',
  invoice_refund_partial: 'Partial invoice refund',
  quick_purchase: 'Quick purchase',
  purchase_invoice: 'Purchase invoice',
  expense: 'Expense',
  debt_payment: 'Debt payment',
  profit_record: 'Profit record',
  shift_open: 'Shift opening',
  shift_close: 'Shift closing',
  shift_transaction: 'Shift movement',
  store_settings_update: 'Store and printing settings update',
  sale: 'Sale',
  debt: 'Debt',
  stock_update: 'Stock update',
  customer_update: 'Customer update',
  customer_create: 'New customer',
  supplier_create: 'New supplier',
  library_member_create: 'New library member',
  partner_create: 'New partner',
  restaurant_op: 'Restaurant order',
  expense_atomic: 'Expense',
  customer_delete: 'Customer deletion',
  profit_snapshot: 'Profit snapshot',
  profit_reverse: 'Profit reversal',
  cash_shift_upsert: 'Shift opening',
  debt_writeoff: 'Debt write-off',
  recurring_expense_create: 'New fixed expense',
  recurring_expense_update: 'Fixed expense edit',
  recurring_expense_delete: 'Fixed expense deletion',
  category_create: 'New category',
  category_update: 'Category edit',
  category_delete: 'Category deletion',
  expense_reverse: 'Expense reversal',
  partner_withdrawal: 'Partner withdrawal',
  shift_fx: 'Currency exchange in the drawer',
  store_credit_op: 'Store credit',
  maintenance_invoice: 'Maintenance invoice',
  maintenance_upsert: 'Maintenance invoice',
  maintenance_delete: 'Maintenance invoice deletion',
  general_count: 'General cashbox count',
  general_deposit: 'General cashbox deposit',
  supplier_payment: 'Supplier payment',
  supplier_refund: 'Supplier refund',
  purchase_return: 'Purchase return',
  partner_deposit: 'Partner deposit',
};

type SaleBundle = {
  invoiceNumber?: string;
  customerId?: string;
  customerName?: string;
  total?: number;
  totalInCurrency?: number;
  currency?: string;
  exchangeRate?: number;
  profit?: number;
  cogs?: number;
  downPayment?: number;
  /** Maintenance invoice: 'cash' | 'debt'. */
  paymentType?: string;
  warehouseId?: string;
  stockItems?: Array<{ productId: string; quantity: number }>;
  items?: Array<Record<string, unknown>>;
};

const getBundle = (operation: QueuedOperation): SaleBundle | null => {
  const bundle = (operation.data as { bundle?: SaleBundle }).bundle;
  return bundle && typeof bundle === 'object' ? bundle : null;
};

const getOperationId = (operation: QueuedOperation): string =>
  String(operation.data.uniqueKey || operation.data.operationId || operation.data.localId || operation.id);

// قفل العمليات الجارية في الذاكرة لمنع الضغط المتكرر وسباق المزامنة
const inFlightCancellations = new Set<string>();

/** Plain name of a queued operation type in the UI language (Arabic by default), shared by the stuck list and the bar. */
export const syncOperationLabel = (type: string, language: string = 'ar'): string =>
  (language === 'en' ? TYPE_LABELS_EN[type] : TYPE_LABELS[type]) || TYPE_LABELS[type] || type;

/**
 * جلب جميع العمليات العالقة أو التي تحتاج معالجة، مرتبة من الأقدم للأحدث
 */
export const getStuckOperations = (): StuckOperation[] => {
  const queue = loadQueue();
  const queueOps = queue
    .filter(op => op.status !== 'completed')
    // إعدادات المتجر المحفوظة محلياً في وضع التجربة تنتظر الاشتراك عمداً — ليست عملية عالقة ولا تُنبَّه كخطأ
    .filter(op => !(op.type === 'store_settings_update' && op.status === 'pending' && isLocalOnlyMode()))
    .map(op => {
      const bundle = getBundle(op);
      const opId = getOperationId(op);
      const cancelRec = getCancellationRecord(opId);
      const invoiceNumber = bundle?.invoiceNumber || (op.data as { invoiceNumber?: string } | undefined)?.invoiceNumber;

      return {
        id: op.id,
        operationId: opId,
        invoiceNumber,
        type: op.type,
        label: TYPE_LABELS[op.type] || op.type,
        customerName: bundle?.customerName,
        total: typeof bundle?.total === 'number' ? bundle.total : undefined,
        currency: bundle?.currency,
        itemsCount: Array.isArray(bundle?.items) ? bundle!.items!.length : 0,
        createdAt: op.createdAt || op.timestamp,
        retryCount: op.retryCount,
        maxRetries: op.maxRetries,
        status: op.status,
        error: op.error,
        errorClass: op.errorClass,
        cancellationStatus: cancelRec?.status,
      };
    });

  // إضافة العمليات من سجل الإلغاء التي لا تزال تحتاج معالجة أو بانتظار مطابقة السحابة
  const queueOpIds = new Set(queueOps.map(q => q.operationId));
  const registry = loadCancellationRegistry();
  const registryStuck: StuckOperation[] = [];

  for (const rec of Object.values(registry)) {
    if (queueOpIds.has(rec.operationId)) continue;
    if (rec.status === 'local_cancelled_pending_cloud' || rec.status === 'needs_attention') {
      registryStuck.push({
        id: rec.operationQueueId || rec.operationId,
        operationId: rec.operationId,
        invoiceNumber: rec.invoiceNumber,
        type: (rec.type as StuckOperation['type']) || 'invoice_create',
        label: TYPE_LABELS[rec.type] || 'عملية بيع ملغاة',
        customerName: rec.bundleSummary?.customerName,
        total: rec.bundleSummary?.total,
        currency: rec.bundleSummary?.currency,
        itemsCount: rec.bundleSummary?.itemsCount || 0,
        createdAt: rec.cancelledAt,
        retryCount: 0,
        maxRetries: 3,
        status: rec.status === 'needs_attention' ? 'failed' : 'pending',
        error: rec.error || (rec.status === 'local_cancelled_pending_cloud' ? 'إلغاء محلي بانتظار مطابقة السحابة' : undefined),
        cancellationStatus: rec.status,
      });
    }
  }

  return [...queueOps, ...registryStuck].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
};

/**
 * استعادة المخزون المخصوم محلياً لهذه العملية مع مسار بديل مضمون
 */
const restoreLocalStockRobust = async (
  operationId: string,
  bundle: SaleBundle | null
): Promise<boolean> => {
  try {
    // 1. محاولة استعادة المخزون عبر rollbackPendingStockDeduction
    const { rollbackPendingStockDeduction } = await import('./cloud/products-cloud');
    const rolledBack = await rollbackPendingStockDeduction(operationId);
    if (rolledBack) {
      return true;
    }

    // 2. إذا لم يُعثر على حجز مؤقت (مثلاً فُقد أو لم يُحفظ في IndexedDB)، استعادة المخزون مباشرة من بيانات الحزمة
    if (bundle) {
      const warehouseId = bundle.warehouseId;
      const stockItems = bundle.stockItems || [];

      // إذا كانت stockItems فارغة، استخراجها من items
      const itemsToRestore = stockItems.length > 0
        ? stockItems
        : (bundle.items || []).map(it => {
            const qty = Number(it.quantity) || 1;
            const factor = Number(it.conversionFactor) || 1;
            const finalQty = it.unit === 'bulk' && factor > 0 ? qty * factor : qty;
            return {
              productId: String(it.productId || it.id || ''),
              quantity: finalQty,
            };
          }).filter(it => Boolean(it.productId) && it.quantity > 0);

      if (itemsToRestore.length > 0) {
        if (warehouseId) {
          const { adjustWarehouseStockLocalCache } = await import('./cloud/warehouses-cloud');
          adjustWarehouseStockLocalCache(warehouseId, itemsToRestore, 'restore');
        } else {
          const { updateProductsQuantitiesInCache } = await import('./cloud/products-cloud');
          updateProductsQuantitiesInCache(
            itemsToRestore.map(it => ({
              productId: it.productId,
              deltaQuantity: it.quantity,
            }))
          );
        }
        emitEvent(EVENTS.PRODUCTS_UPDATED, null);
        return true;
      }
    }

    // إذا لم تكن هناك أصناف، لا يوجد مخزون للإرجاع
    return true;
  } catch (error) {
    console.error('[SyncRecovery] Failed to restore local stock robustly:', error);
    return false;
  }
};

/**
 * إلغاء عملية بيع عالقة مع عكس كامل وآمن لكافة الآثار المحاسبية والمخزنية
 */
export const discardStuckOperation = async (operationQueueId: string): Promise<DiscardResult> => {
  const queue = loadQueue();
  const operation = queue.find(op => op.id === operationQueueId);

  // إذا لم تكن في الطابور، ربما تكون مسجلة في سجل الإلغاء كـ needs_attention
  if (!operation) {
    const registry = loadCancellationRegistry();
    const existingRec = Object.values(registry).find(
      r => r.operationQueueId === operationQueueId || r.operationId === operationQueueId
    );
    if (existingRec && existingRec.status === 'local_cancelled_pending_cloud') {
      // إعادة فحص السحابة
      if (typeof navigator !== 'undefined' && !isLocalDataMode()) {
        const { reconcileCancelledOperationsWithCloud } = await import('./cancellation-registry');
        await reconcileCancelledOperationsWithCloud();
        const updated = getCancellationRecord(existingRec.operationId);
        return {
          success: true,
          status: updated?.status || 'cancelled',
          message: 'تمت مطابقة حالة العملية مع السحابة',
          operationId: existingRec.operationId,
          invoiceNumber: existingRec.invoiceNumber,
        };
      }
      return {
        success: true,
        status: 'local_cancelled_pending_cloud',
        message: 'العملية ملغاة محلياً وبانتظار الاتصال لمطابقة السحابة',
        operationId: existingRec.operationId,
        invoiceNumber: existingRec.invoiceNumber,
      };
    }

    return {
      success: false,
      status: 'needs_attention',
      message: 'تعذر العثور على العملية في الطابور',
      error: 'العملية غير موجودة',
    };
  }

  const operationId = getOperationId(operation);
  const bundle = getBundle(operation);
  const invoiceNumber = bundle?.invoiceNumber || (operation.data as { invoiceNumber?: string } | undefined)?.invoiceNumber || operationId;

  // حماية من السباق: فحص القفل
  if (inFlightCancellations.has(operationId)) {
    return {
      success: false,
      status: 'needs_attention',
      message: 'العملية قيد المعالجة حالياً، يرجى الانتظار',
      error: 'In-flight lock active',
      operationId,
      invoiceNumber,
    };
  }

  // إذا كانت العملية قيد الرفع الفعلي حالياً
  if (operation.status === 'processing') {
    console.warn('[SyncRecovery] Operation is currently syncing, waiting briefly for lock resolution:', operationId);
  }

  inFlightCancellations.add(operationId);

  // تجهيز أو تحميل سجل الإلغاء لضمان الأمان الذري عند التكرار (Idempotency)
  const existingRecord = getCancellationRecord(operationId);
  const record: CancelledOperationRecord = existingRecord || {
    operationId,
    operationQueueId: operation.id,
    invoiceNumber,
    type: operation.type,
    status: 'needs_attention',
    cancelledAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    reversedEffects: {
      stock: false,
      shift: false,
      profit: false,
      debt: false,
      invoice: false,
    },
    bundleSummary: {
      total: bundle?.total,
      currency: bundle?.currency,
      customerName: bundle?.customerName,
      downPayment: bundle?.downPayment,
      itemsCount: Array.isArray(bundle?.items) ? bundle.items.length : 0,
    },
  };

  const isSaleOperation = operation.type === 'invoice_create' || operation.type === 'debt_sale_bundle';
  // ACC-03: a cash maintenance invoice added its amount to the device's drawer at once (addSalesToShift)
  const isCashMaintenance = operation.type === 'maintenance_invoice' && bundle?.paymentType === 'cash';

  try {
    // 1. عكس المخزون (إذا لم يُعكس مسبقاً)
    if (isSaleOperation && !record.reversedEffects.stock) {
      const stockRestored = await restoreLocalStockRobust(operationId, bundle);
      if (!stockRestored) {
        throw new Error('فشل إرجاع كميات المخزون للرفوف/المستودع');
      }
      record.reversedEffects.stock = true;
    } else {
      record.reversedEffects.stock = true;
    }

    // 2. عكس أثر البيع في الوردية وحركة الصندوق (إذا كان هناك نقد مقبوض ولم يُعكس مسبقاً)
    if ((isSaleOperation || isCashMaintenance) && !record.reversedEffects.shift) {
      if (bundle) {
        let cashToReverse = 0;
        let profitToReverse = 0;
        let cogsToReverse = 0;
        let currencyAmountToReverse = 0;

        if (operation.type === 'invoice_create' || isCashMaintenance) {
          cashToReverse = Number(bundle.total) || 0;
          profitToReverse = Number(bundle.profit) || 0;
          cogsToReverse = Number(bundle.cogs) || 0;
          currencyAmountToReverse = Number(bundle.totalInCurrency) || cashToReverse;
        } else if (operation.type === 'debt_sale_bundle') {
          const downPayment = Number(bundle.downPayment) || 0;
          if (downPayment > 0) {
            cashToReverse = downPayment;
            const ratio = (bundle.total || 0) > 0 ? downPayment / (bundle.total || 1) : 1;
            profitToReverse = round8((Number(bundle.profit) || 0) * ratio);
            cogsToReverse = round8((Number(bundle.cogs) || 0) * ratio);
            const rate = Number(bundle.exchangeRate) || 1;
            currencyAmountToReverse = Math.round(downPayment * rate * 100) / 100;
          }
        }

        if (cashToReverse > 0 || profitToReverse > 0 || cogsToReverse > 0) {
          // Any currency the sale was paid in (the enabled ones change per store; TRY/SYP only sent EUR or SAR back as USD).
          const shiftCurr = (typeof bundle.currency === 'string' && bundle.currency.trim()) ? bundle.currency.trim().toUpperCase() : 'USD';
          reverseSaleFromShift(
            cashToReverse,
            profitToReverse,
            cogsToReverse,
            shiftCurr,
            currencyAmountToReverse
          );
        }
      }
      record.reversedEffects.shift = true;
    } else {
      record.reversedEffects.shift = true;
    }

    // 3. عكس سجل الربح المحلي
    if (isSaleOperation && !record.reversedEffects.profit) {
      removeGrossProfit(operationId);
      if (invoiceNumber && invoiceNumber !== operationId) {
        removeGrossProfit(invoiceNumber);
      }
      emitEvent(EVENTS.PROFITS_UPDATED, null);
      record.reversedEffects.profit = true;
    } else {
      record.reversedEffects.profit = true;
    }

    // 4. عكس أثر الدين وحركة العميل (في البيع الآجل)
    if (operation.type === 'debt_sale_bundle' && !record.reversedEffects.debt) {
      markOfflineDebtSaleSynced(operationId);
      if (invoiceNumber) {
        deleteDebtByInvoiceId(invoiceNumber);
      }
      deleteDebtByInvoiceId(operationId);
      emitEvent(EVENTS.DEBTS_UPDATED, null);
      record.reversedEffects.debt = true;
    } else {
      record.reversedEffects.debt = true;
    }

    // 5. تحديث الفاتورة المحلية إلى "ملغاة" مع إبقائها في سجل التدقيق
    if (isSaleOperation && !record.reversedEffects.invoice) {
      if (invoiceNumber) {
        markInvoiceCancelledLocally(invoiceNumber, 'تم إلغاء البيع العالق قبل المزامنة');
      }
      if (operationId && operationId !== invoiceNumber) {
        markInvoiceCancelledLocally(operationId, 'تم إلغاء البيع العالق قبل المزامنة');
      }
      record.reversedEffects.invoice = true;
    } else {
      record.reversedEffects.invoice = true;
    }

    // 6. التحقق من اكتمال كافة التعويضات
    const allEffectsReversed =
      record.reversedEffects.stock &&
      record.reversedEffects.shift &&
      record.reversedEffects.profit &&
      record.reversedEffects.debt &&
      record.reversedEffects.invoice;

    if (!allEffectsReversed) {
      throw new Error('لم تكتمل جميع خطوات التعويض المحلي بنجاح');
    }

    // 7. إزالة العملية من الطابور ومسح التخزين المؤقت المعلق
    removeFromQueue(operation.id);
    try {
      localStorage.removeItem('posflow_sync_pending_' + operation.id);
    } catch { /* intentionally empty */ }

    updateHistoryStatus(operation.id, 'failed', 'تم إلغاء البيع وعكس آثاره المحاسبية بنجاح');

    // 8. فحص حالة السحابة لتحديد الحالة النهائية بدقة
    let finalStatus: CancelledOpStatus = 'local_cancelled_pending_cloud';

    if (isGuestDemoMode()) {
      finalStatus = 'cancelled';
    } else if (typeof navigator !== 'undefined' && !isLocalDataMode()) {
      try {
        let query = supabase.from('invoices').select('id, invoice_number, status');
        if (invoiceNumber && operationId && invoiceNumber !== operationId) {
          query = query.or(`invoice_number.eq.${invoiceNumber},id.eq.${operationId}`);
        } else if (invoiceNumber) {
          query = query.eq('invoice_number', invoiceNumber);
        } else {
          query = query.eq('id', operationId);
        }

        const { data: cloudInvs, error: checkError } = await query.limit(1);

        if (!checkError) {
          const cloudInv = cloudInvs && cloudInvs.length > 0 ? cloudInvs[0] : null;
          if (!cloudInv) {
            // الفاتورة لم تصل السحابة أبداً -> تأكيد الإلغاء النهائي
            finalStatus = 'cancelled';
          } else if (cloudInv.status === 'refunded') {
            finalStatus = 'refunded';
            markInvoiceRefundedLocally(cloudInv.invoice_number);
          } else {
            // الفاتورة وصلت السحابة -> استدعاء مسار الاسترداد الذري المعتمد
            const { refundInvoiceCloud } = await import('./cloud/invoices-cloud');
            const res = await refundInvoiceCloud(cloudInv.invoice_number, 'offline-sync');
            const isSuccess = res === true || (typeof res === 'object' && res.success);
            if (isSuccess) {
              finalStatus = 'refunded';
              markInvoiceRefundedLocally(cloudInv.invoice_number);
            } else {
              finalStatus = 'needs_attention';
              record.error = typeof res === 'object' && res.error ? res.error : 'فشل الاسترداد السحابي للفاتورة المنشأة مسبقاً';
            }
          }
        }
      } catch (cloudErr) {
        console.warn('[SyncRecovery] Cloud verification deferred due to connection error:', cloudErr);
        finalStatus = 'local_cancelled_pending_cloud';
      }
    }

    record.status = finalStatus;
    record.reason = finalStatus === 'cancelled'
      ? 'تم إلغاء البيع محلياً وتأكيد عدم وجوده في السحابة'
      : finalStatus === 'refunded'
      ? 'تم استرداد الفاتورة السحابية بنجاح عبر المسار المعتمد'
      : 'تم الإلغاء محلياً وبانتظار مطابقة السحابة عند توفر الإنترنت';

    recordCancellation(record);

    emitEvent(EVENTS.INVOICES_UPDATED, null);
    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    emitEvent(EVENTS.SYNC_QUEUE_UPDATED, null);

    return {
      success: true,
      status: finalStatus,
      message: record.reason,
      operationId,
      invoiceNumber,
    };

  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    console.error('[SyncRecovery] Discard failed, marking operation as needs_attention:', errorMsg);

    record.status = 'needs_attention';
    record.error = errorMsg;
    recordCancellation(record);

    // إبقاء العملية ظاهرة كـ needs_attention دون حذفها من الطابور
    const currentQueue = loadQueue();
    const idx = currentQueue.findIndex(op => op.id === operationQueueId);
    if (idx !== -1) {
      currentQueue[idx].status = 'failed';
      currentQueue[idx].error = `فشل التعويض: ${errorMsg}`;
      currentQueue[idx].errorClass = 'terminal';
      try {
        const { secureSet } = await import('./secure-storage');
        secureSet('sync_queue', currentQueue, { namespace: 'hp_sync' });
      } catch { /* intentionally empty */ }
    }

    emitEvent(EVENTS.SYNC_QUEUE_UPDATED, null);

    return {
      success: false,
      status: 'needs_attention',
      message: 'فشل إلغاء العملية بالكامل - العملية تحتاج معالجة',
      error: errorMsg,
      operationId,
      invoiceNumber,
    };
  } finally {
    inFlightCancellations.delete(operationId);
  }
};

/**
 * إلغاء كافة العمليات الفاشلة نهائياً أو التالفة دفعة واحدة بأمان محاسبي
 */
export const discardAllTerminalOperations = async (): Promise<{
  count: number;
  success: boolean;
  errors: string[];
}> => {
  const queue = loadQueue();
  const terminalOps = queue.filter(
    op =>
      op.status === 'failed' ||
      op.errorClass === 'terminal' ||
      op.retryCount >= op.maxRetries ||
      Boolean(op.error)
  );

  if (terminalOps.length === 0) return { count: 0, success: true, errors: [] };

  let count = 0;
  const errors: string[] = [];

  for (const op of terminalOps) {
    try {
      const res = await discardStuckOperation(op.id);
      if (res.success) {
        count++;
      } else {
        errors.push(`العملية ${op.id}: ${res.error || res.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`العملية ${op.id}: ${msg}`);
    }
  }

  emitEvent(EVENTS.INVOICES_UPDATED, null);
  emitEvent(EVENTS.PRODUCTS_UPDATED, null);
  emitEvent(EVENTS.SYNC_QUEUE_UPDATED, null);

  return {
    count,
    success: errors.length === 0,
    errors,
  };
};

/** إعادة عملية واحدة إلى حالة الانتظار لإعادة المحاولة فوراً */
export const retryStuckOperation = (operationQueueId: string): boolean =>
  resetOperationForRetry(operationQueueId);
