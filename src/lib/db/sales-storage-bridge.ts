// src/lib/db/sales-storage-bridge.ts
import { isNativeStorageSupported, getNativeDB } from './native-sqlite';

export interface NativeSaleItem {
  id?: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  costPrice?: number;
  totalPrice: number;
  isBox?: boolean;
  /** Pieces per box; stock is kept in pieces, so box sales must deduct quantity × factor */
  conversionFactor?: number;
}

/** Stock units (pieces) to deduct for one sale line. */
export function stockUnitsForSaleItem(item: Pick<NativeSaleItem, 'quantity' | 'isBox' | 'conversionFactor'>): number {
  const quantity = Number(item.quantity) || 0;
  const factor = Number(item.conversionFactor) || 1;
  return item.isBox && factor > 1 ? quantity * factor : quantity;
}

export interface NativeSaleRecord {
  id: string; // operationId
  invoiceNumber: string;
  customerId?: string | null;
  customerName?: string | null;
  subtotal: number;
  discount?: number;
  taxAmount?: number;
  totalAmount: number;
  paidAmount: number;
  remainingAmount?: number;
  currency?: string;
  exchangeRate?: number;
  paymentType?: 'cash' | 'debt' | 'split';
  cashierName?: string | null;
  createdAt?: string;
  items: NativeSaleItem[];
}

/**
 * تسجيل فاتورة البيع وخصم المخزون ذرياً في SQLite محلياً قبل الرفع
 */
export async function recordSaleInNativeSQLite(sale: NativeSaleRecord): Promise<boolean> {
  if (!isNativeStorageSupported()) {
    return true; // في بيئة الويب والمتصفح يتم الاكتفاء بـ IndexedDB
  }

  const db = await getNativeDB();
  if (!db) return false;

  // Review of 1.5.307 (device logcat «no current transaction»): the plugin wraps EVERY execute()/run() in its own native
  // transaction by default, so a manual BEGIN/COMMIT sent through them broke that wrapping (the commit/rollback ran with no
  // transaction, the steps were not one unit, and a failed ROLLBACK threw out of the catch). executeSet(set, true) is the
  // plugin's single atomic transaction: all statements or none.
  const set: Array<{ statement: string; values: unknown[] }> = [];

  // 1. إدراج الفاتورة بحالة pending
  set.push({
    statement: `INSERT OR REPLACE INTO local_invoices (
        id, invoice_number, customer_id, customer_name,
        subtotal, discount, tax_amount, total_amount,
        paid_amount, remaining_amount, currency, exchange_rate,
        payment_type, sync_status, cashier_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?);`,
    values: [
      sale.id,
      sale.invoiceNumber,
      sale.customerId || null,
      sale.customerName || 'عميل نقدي',
      Number(sale.subtotal) || 0,
      Number(sale.discount) || 0,
      Number(sale.taxAmount) || 0,
      Number(sale.totalAmount) || 0,
      Number(sale.paidAmount) || 0,
      Number(sale.remainingAmount) || 0,
      sale.currency || 'USD',
      Number(sale.exchangeRate) || 1,
      sale.paymentType || 'cash',
      sale.cashierName || null,
      sale.createdAt || new Date().toISOString(),
    ],
  });

  // 2. إدراج بنود الفاتورة وخصم المخزون المحلي من local_products
  for (const item of sale.items) {
    const itemId = item.id || `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    set.push({
      statement: `INSERT OR REPLACE INTO local_invoice_items (
          id, invoice_id, product_id, product_name,
          quantity, unit_price, cost_price, total_price, is_box
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      values: [
        itemId,
        sale.id,
        item.productId,
        item.productName,
        Number(item.quantity) || 0,
        Number(item.unitPrice) || 0,
        Number(item.costPrice) || 0,
        Number(item.totalPrice) || 0,
        item.isBox ? 1 : 0,
      ],
    });

    // خصم الكمية المباعة من جدول المنتجات المحلي في SQLite
    const stockUnits = stockUnitsForSaleItem(item);
    if (item.productId && stockUnits > 0) {
      set.push({
        statement: `UPDATE local_products
           SET stock = MAX(0, stock - ?)
           WHERE id = ?;`,
        values: [stockUnits, item.productId],
      });
    }
  }

  try {
    await db.executeSet(set, true);
    return true;
  } catch (error) {
    // the plugin rolled the whole set back; nothing to undo here
    console.error('❌ [NativeSQLite] فشل تسجيل البيع الذري محلياً:', error);
    return false;
  }
}

/**
 * تحديث حالة الفاتورة في SQLite إلى synced بعد المزامنة السحابية بنجاح
 */
export async function markSaleAsSyncedInNativeSQLite(
  invoiceId: string,
  invoiceNumber?: string,
  operationId?: string
): Promise<void> {
  if (!isNativeStorageSupported()) return;

  const db = await getNativeDB();
  if (!db) return;

  try {
    await db.run(
      `UPDATE local_invoices 
       SET sync_status = 'synced' 
       WHERE id = ? OR id = ? OR invoice_number = ? OR invoice_number = ?;`,
      // The local row is saved under the client operationId with the local invoice number,
      // so the server invoice id/number alone never match it.
      [invoiceId, operationId || invoiceId, invoiceId, invoiceNumber || invoiceId]
    );
  } catch (error) {
    console.warn('⚠️ [NativeSQLite] تعذر تحديث حالة الفاتورة إلى synced:', error);
  }
}
