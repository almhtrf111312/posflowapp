import { isLocalDataMode } from '@/hooks/use-network-status';
import { realizedProfitToDate } from '../profit-engine';
import { storedTaxMode } from '../sale-discount';
import { queuedOccurredAt } from '../occurred-at';
import { projectedCollection } from '../debt-settlement';
import { loadQueue, addToQueue } from '../sync-queue';
// Cloud Invoices Store - Supabase-backed invoices management
import {
  fetchFromSupabase,
  insertToSupabase,
  updateInSupabase,
  deleteFromSupabase,
  getCurrentUserId,
  setCurrentUserId,
  isCashierUser
} from '../supabase-store';
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';

/** One line of a queued sale bundle, as the offline replay reads it. */
type QueuedItem = { unit?: string; conversionFactor?: number; id?: string; name?: string; price?: unknown; quantity?: unknown; total?: unknown; costPrice?: unknown; profit?: unknown; category?: string };
/** A queued sale bundle, as the offline replay reads it (text fields are text; numeric fields go through Number()). */
type QueuedBundle = {
  type?: string; customerId?: string; customerName?: string; customerPhone?: string;
  currency?: string; currencySymbol?: string; exchangeRate?: unknown; totalInCurrency?: unknown;
  subtotal?: unknown; discount?: unknown; discountPercentage?: unknown; taxRate?: unknown; taxAmount?: unknown; total?: unknown;
  paymentMethod?: string; taxMode?: 'inclusive' | 'exclusive'; saleAt?: string;
  restaurantTableLabel?: string;
  profit?: unknown; cogs?: unknown; downPayment?: unknown; paymentType?: string; status?: string; notes?: string;
  cashierId?: string; cashierName?: string; invoiceNumber?: string; items?: QueuedItem[];
};
/** The queued operation payload the replay reads. */
type QueuedData = { operationId?: string; localId?: string; uniqueKey?: string; invoiceNumber?: string; customerId?: string; bundle?: QueuedBundle };
const sb = supabase;
import { emitEvent, EVENTS } from '../events';
import { isGuestDemoMode } from '../demo-data';
import { roundCurrency, addCurrency, subtractCurrency } from '../utils';
import { roundForCurrency, fromUsd, round8 } from '../money-engine';
import { triggerAutoBackup } from '../local-auto-backup';
import { logActivity, diffFields } from '../activity-log';
import { resolveHistoricalCurrency } from '../currencies';
import { isOperationCancelled } from '../cancellation-registry';

export type InvoiceType = 'sale' | 'maintenance';
export type PaymentType = 'cash' | 'debt';
export type InvoiceStatus = 'paid' | 'pending' | 'cancelled' | 'refunded' | 'written_off';

export interface InvoiceItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
  total: number;
  productId?: string;
  costPrice?: number; // ✅ سعر التكلفة لحظة البيع
  profit?: number;    // ✅ الربح لكل عنصر
  refunded?: boolean; // ✅ بند مُسترد بالكامل (كمية 0 بعد استرداد جزئي)
  unit?: string;
  conversionFactor?: number;
  /** invoice_items.id: names the line a partial refund returned (server `returned_lines`, D-47). */
  lineId?: string;
}

export interface CloudInvoice {
  id: string;
  user_id: string;
  invoice_number: string;
  operation_id?: string | null;
  invoice_type: string;
  date: string;
  time: string;
  cashier_id: string | null;
  cashier_name: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  subtotal: number;
  discount: number;
  discount_percentage: number;
  tax_rate: number;
  tax_amount: number;
  total: number;
  profit: number;
  currency: string;
  currency_symbol?: string | null;
  exchange_rate: number;
  payment_type: string;
  status: string;
  debt_paid: number;
  debt_remaining: number;
  /** Amount collected at sale time (Phase 2 column; absent on older databases). */
  paid_at_sale?: number | null;
  /** Tax included in the prices (`_tax_mode = 'inclusive'` at the sale). */
  tax_inclusive?: boolean | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface Invoice {
  taxMode?: 'inclusive' | 'exclusive';
  pending_sync?: boolean;
  sync_failed?: boolean;
  warehouseId?: string;
  dueDate?: string;
  currencyName?: string;
  currencyCode?: string;
  invoiceNumber?: string;
  id: string;
  type: InvoiceType;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  discountPercentage?: number;
  taxRate?: number;
  taxAmount?: number;
  total: number;
  totalInCurrency: number;
  subtotalInCurrency?: number;
  debtRemainingInCurrency?: number;
  currency: string;
  currencySymbol: string;
  paymentType: PaymentType;
  /** cash | digital (payment channel; digital sales are excluded from the cash drawer) */
  paymentMethod?: string;
  status: InvoiceStatus;
  serviceDescription?: string;
  serviceType?: string;
  productType?: string;
  partsCost?: number;
  profit?: number;
  debtPaid?: number;
  /** Amount collected at sale time, when the server recorded it. */
  paidAtSale?: number | null;
  debtRemaining?: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  cashierId?: string;
  cashierName?: string;
  exchangeRate?: number;
  restaurantTableLabel?: string;
  operationId?: string;
  ownerId?: string;
}

/**
 * Single source of truth for active financial invoices.
 * Excludes cancelled, refunded, and written off invoices.
 */
export function isValidActiveInvoice(inv: { status?: string }): boolean {
  return inv.status !== 'cancelled' && inv.status !== 'refunded' && inv.status !== 'written_off';
}

// Normalize customer name based on payment type
function normalizeCustomerName(name: string | null | undefined, paymentType: PaymentType): string {
  if (name && name.trim() && name.trim() !== 'عميل') return name.trim();
  return paymentType === 'debt' ? 'عميل دين' : 'عميل نقدي';
}

// Transform cloud to legacy
function toInvoice(cloud: CloudInvoice): Invoice {
  const subtotal = Number(cloud.subtotal) || 0;
  const rawDiscount = Number(cloud.discount) || 0;
  const discountPercentage = Number(cloud.discount_percentage) || 0;

  // Use stored discount amount directly — it was already rounded when persisted.
  // Only fall back to computing from percentage if the stored amount is missing/zero
  // while a percentage is present (legacy rows).
  const actualDiscount = rawDiscount > 0
    ? rawDiscount
    : (discountPercentage > 0 ? (subtotal * discountPercentage) / 100 : 0);

  const rawExchangeRate = Number(cloud.exchange_rate) || 1;
  const resolved = resolveHistoricalCurrency({
    currency: cloud.currency,
    currencySymbol: (cloud as { currency_symbol?: string }).currency_symbol,
    exchangeRate: rawExchangeRate,
  });

  const rawCurrency = resolved.code;
  const currencySymbol = resolved.symbol;
  const exchangeRate = resolved.rate;
  const isForeign = rawCurrency !== 'USD' && exchangeRate > 0;
  
  const total = Number(cloud.total) || 0;
  const totalInCurrency = isForeign ? roundForCurrency(fromUsd(total, rawCurrency, exchangeRate), rawCurrency) : total;
  const subtotalInCurrency = isForeign ? roundForCurrency(fromUsd(subtotal, rawCurrency, exchangeRate), rawCurrency) : subtotal;
  const debtRemaining = cloud.payment_type !== 'debt' || ['paid','refunded','cancelled','written_off'].includes(cloud.status)
    ? 0 : Math.max(0, round8(Number(cloud.debt_remaining ?? total - Number(cloud.debt_paid || 0))));
  const debtRemainingInCurrency = isForeign ? roundForCurrency(fromUsd(debtRemaining, rawCurrency, exchangeRate), rawCurrency) : debtRemaining;

  return {
    id: cloud.invoice_number || cloud.id,
    operationId: cloud.operation_id || undefined,
    type: (cloud.invoice_type as InvoiceType) || 'sale',
    customerId: cloud.customer_id || undefined,
    customerName: normalizeCustomerName(cloud.customer_name, cloud.payment_type as PaymentType),
    customerPhone: cloud.customer_phone || undefined,
    items: [], // Items loaded separately
    subtotal,
    subtotalInCurrency,
    discount: actualDiscount,
    discountPercentage,
    taxRate: Number(cloud.tax_rate) || 0,
    taxAmount: Number(cloud.tax_amount) || 0,
    // F-09: the reports' profit fallback needs it (audit 1.5.303 #1: an inclusive sale was recomputed as exclusive)
    taxMode: storedTaxMode(cloud.tax_inclusive),
    total,
    totalInCurrency,
    currency: rawCurrency,
    currencyCode: rawCurrency,
    currencySymbol,
    paymentType: (cloud.payment_type as PaymentType) || 'cash',
    paymentMethod: ((cloud as unknown as { payment_method?: string }).payment_method) || undefined,
    status: (cloud.status as InvoiceStatus) || 'paid',
    profit: Number(cloud.profit) || 0,
    debtPaid: Number(cloud.debt_paid) || 0,
    paidAtSale: cloud.paid_at_sale === null || cloud.paid_at_sale === undefined ? undefined : Number(cloud.paid_at_sale),
    debtRemaining,
    debtRemainingInCurrency,
    serviceDescription: cloud.notes || undefined,
    partsCost: (cloud.invoice_type === 'maintenance') ? Math.max(0, (Number(cloud.total) || 0) - (Number(cloud.profit) || 0)) : undefined,
    createdAt: cloud.created_at,
    updatedAt: cloud.updated_at,
    cashierId: cloud.cashier_id || undefined,
    cashierName: cloud.cashier_name || undefined,
    exchangeRate,
  };
}

// Cache
let invoicesCache: Invoice[] | null = null;
let cacheTimestamp = 0;
const CACHE_TTL = 30000;

// Local storage key for offline fallback
const LOCAL_INVOICES_CACHE_KEY = 'posflow_invoices_cache';

// Save invoices to localStorage for offline access
const saveInvoicesToLocalCache = (invoices: Invoice[]) => {
  try {
    // حماية حد 5MB في localStorage بتدرّج آمن يمنع فشل الحفظ الصامت مع الفواتير الضخمة
    const sorted = invoices.length > 1000
      ? [...invoices].sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      : invoices;
    for (const limit of [1500, 750, 300]) {
      try {
        const capped = sorted.length > limit ? sorted.slice(0, limit) : sorted;
        localStorage.setItem(LOCAL_INVOICES_CACHE_KEY, JSON.stringify({
          invoices: capped,
          timestamp: Date.now()
        }));
        break;
      } catch (quotaErr) {
        if (limit === 300) throw quotaErr;
      }
    }
  } catch (e) {
    console.warn('[InvoicesCloud] localStorage save failed:', e);
  }
};

// Load invoices from localStorage
export const loadInvoicesFromLocalCache = (): Invoice[] | null => {
  try {
    const cached = localStorage.getItem(LOCAL_INVOICES_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      const invoices = Array.isArray(parsed) ? parsed : parsed?.invoices;
      if (Array.isArray(invoices) && invoices.length > 0) {
        console.log('[InvoicesCloud] 📴 Serving', invoices.length, 'invoices from local cache');
        return invoices;
      }
    }
  } catch (e) {
    console.warn('[InvoicesCloud] localStorage load failed:', e);
  }
  return null;
};

/**
 * قراءة مباشرة وفورية للفواتير من الكاش المحلي (الذاكرة RAM أو localStorage) مع دمج طابور المزامنة بشكل متزامن وبدون انتظار
 * تضمن ظهور الفواتير فوراً 0ms في أول رندر لشاشة الفواتير (Instant-Render SWR)
 */
export const loadCachedInvoicesSync = (): Invoice[] => {
  try {
    if (invoicesCache && Array.isArray(invoicesCache) && invoicesCache.length > 0) {
      return mergeSyncQueueInvoices(invoicesCache);
    }
    const local = loadInvoicesFromLocalCache();
    if (local && Array.isArray(local) && local.length > 0) {
      invoicesCache = local;
      return mergeSyncQueueInvoices(local);
    }
    const queueOnly = mergeSyncQueueInvoices([]);
    if (queueOnly.length > 0) {
      return queueOnly;
    }
  } catch (e) {
    console.warn('[InvoicesCloud] loadCachedInvoicesSync error:', e);
  }
  return [];
};

/**
 * تسجيل فاتورة بيع منفذة محلياً فوراً في كاش الفواتير وذاكرة الجهاز وإطلاق حدث التحديث
 * يضمن ظهور الفاتورة للمستخدم في شاشة الفواتير بسرعة 0ms حتى في حالة عدم توفر الإنترنت
 */
export const recordOfflineInvoiceLocal = (offlineInvoice: Invoice) => {
  try {
    const currentList = invoicesCache || loadInvoicesFromLocalCache() || [];
    invoicesCache = [offlineInvoice, ...currentList.filter(i => i.id !== offlineInvoice.id)];
    cacheTimestamp = Date.now();
    saveInvoicesToLocalCache(invoicesCache);
    emitEvent(EVENTS.INVOICES_UPDATED, invoicesCache);
  } catch (err) {
    console.warn('[InvoicesCloud] recordOfflineInvoiceLocal failed:', err);
  }
};

/**
 * تحديث حالة الفاتورة كمستردة فورياً في الذاكرة والكاش المحلي وبث الحدث للشاشات (0ms)
 */
export const markInvoiceRefundedLocally = (id: string) => {
  try {
    const currentList = invoicesCache || loadInvoicesFromLocalCache() || [];
    const updated = currentList.map(inv =>
      inv.id === id ? { ...inv, status: 'refunded' as InvoiceStatus, updatedAt: new Date().toISOString() } : inv
    );
    invoicesCache = updated;
    cacheTimestamp = Date.now();
    saveInvoicesToLocalCache(updated);
    emitEvent(EVENTS.INVOICES_UPDATED, updated);
  } catch (err) {
    console.warn('[InvoicesCloud] markInvoiceRefundedLocally failed:', err);
  }
};

/**
 * تحديث حالة الفاتورة كملغاة محلياً وبث الحدث للشاشات مع إبقائها في سجل التدقيق
 */
export const markInvoiceCancelledLocally = (id: string, reason?: string) => {
  try {
    const currentList = invoicesCache || loadInvoicesFromLocalCache() || [];
    const updated = currentList.map(inv => {
      const match = inv.id === id || (inv.notes && inv.notes.includes(id));
      if (!match) return inv;
      return {
        ...inv,
        status: 'cancelled' as InvoiceStatus,
        pending_sync: false,
        sync_failed: false,
        notes: reason ? `${inv.notes || ''} [ملغاة: ${reason}]`.trim() : inv.notes,
        updatedAt: new Date().toISOString(),
      };
    });
    invoicesCache = updated;
    cacheTimestamp = Date.now();
    saveInvoicesToLocalCache(updated);
    emitEvent(EVENTS.INVOICES_UPDATED, updated);
  } catch (err) {
    console.warn('[InvoicesCloud] markInvoiceCancelledLocally failed:', err);
  }
};

// Generate invoice number — uses central RPC for cross-device uniqueness, falls back to date-based scan
const getNextInvoiceNumber = async (): Promise<string> => {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const datePrefix = `${year}${month}${day}`;

  // If offline, generate sequentially from local cache immediately
  if (isGuestDemoMode() || (typeof navigator !== 'undefined' && isLocalDataMode())) {
    const local = loadInvoicesFromLocalCache() || [];
    const todayInvoices = local.filter(inv => inv.id && inv.id.startsWith(datePrefix));
    const nextNumber = todayInvoices.length + 1;
    return `${datePrefix}-${String(nextNumber).padStart(3, '0')}`;
  }

  // Try central sequence RPC first
  try {
    const { data, error } = await sb.rpc('get_next_invoice_number');
    if (!error && data != null) {
      const seq = Number(data);
      return `${datePrefix}-${String(seq).padStart(5, '0')}`;
    }
  } catch (e) {
    console.warn('[invoices-cloud] RPC sequence failed, falling back:', e);
  }

  // Fallback: scan today's invoices
  try {
    const { data } = await sb
      .from('invoices')
      .select('invoice_number')
      .like('invoice_number', `${datePrefix}-%`)
      .order('invoice_number', { ascending: false })
      .limit(1);

    let nextNumber = 1;
    if (data && data.length > 0) {
      const lastNum = data[0].invoice_number;
      const parts = lastNum.split('-');
      if (parts.length >= 2) {
        nextNumber = (parseInt(parts[1], 10) || 0) + 1;
      }
    }
    return `${datePrefix}-${String(nextNumber).padStart(3, '0')}`;
  } catch {
    const invoices = loadInvoicesFromLocalCache() || [];
    const todayInvoices = invoices.filter(inv => inv.id && inv.id.startsWith(datePrefix));
    const nextNumber = todayInvoices.length + 1;
    return `${datePrefix}-${String(nextNumber).padStart(3, '0')}`;
  }
};

let bgFetchingInvoices = false;
// Q-3: a request that arrives while a fetch is running is not dropped — that fetch may have started before the new
// invoice was saved on the server, so exactly one more fetch runs after it.
let bgRefreshAgain = false;
const refreshInvoicesInBackground = async (userId: string): Promise<void> => {
  if (typeof navigator !== 'undefined' && isLocalDataMode()) return;
  if (bgFetchingInvoices) { bgRefreshAgain = true; return; }
  bgFetchingInvoices = true;
  try {
    const oldCache = invoicesCache || loadInvoicesFromLocalCache() || [];
    const fresh = await fetchInvoicesFromCloud(userId);
    if (fresh && fresh.length > 0) {
      if (oldCache.length !== fresh.length || fresh.some((invoice, index) => {
        const old = oldCache[index];
        return !old || old.id !== invoice.id || old.updatedAt !== invoice.updatedAt;
      })) {
        emitEvent(EVENTS.INVOICES_UPDATED, fresh);
      }
    }
  } catch (err) {
    console.warn('[InvoicesCloud] Background refresh failed:', err);
  } finally {
    bgFetchingInvoices = false;
    if (bgRefreshAgain) { bgRefreshAgain = false; void refreshInvoicesInBackground(userId); }
  }
};

/**
 * Q-3: the server says an invoice row changed (realtime, e.g. a cashier's sale on another device). The cached list is
 * kept on screen, but its age is reset so the next loadInvoicesCloud fetches from the server at once instead of
 * waiting out the 30-second cache window (before this, a change inside that window was not shown until a later event).
 */
export const markInvoicesCacheStale = () => {
  cacheTimestamp = 0;
};

// Load invoices — Cache-First / Zero-Wait pattern (0ms local return + silent SWR background sync)
// ✅ Owners see all invoices, cashiers see only their own
export const loadInvoicesCloud = async (): Promise<Invoice[]> => {
  if (isGuestDemoMode()) {
    const localInvoices = loadInvoicesFromLocalCache() || [];
    invoicesCache = localInvoices;
    return localInvoices;
  }

  // 1. Instant offline fast-path: zero network delay, instant local cache + queue
  if (typeof navigator !== 'undefined' && isLocalDataMode()) {
    const localInvoices = invoicesCache ?? loadInvoicesFromLocalCache();
    if (localInvoices && localInvoices.length > 0) {
      invoicesCache = localInvoices;
      cacheTimestamp = Date.now();
      return mergeSyncQueueInvoices(localInvoices);
    }
    return mergeSyncQueueInvoices(invoicesCache || []);
  }

  // 2. Safe userId retrieval using local session (no blocking network request)
  let userId = getCurrentUserId();
  if (!userId) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        userId = session.user.id;
        setCurrentUserId(session.user.id);
      }
    } catch { /* ignore */ }
  }

  // 3. Cache-First: Always serve local cache immediately (0ms) - True SWR
  const cachedData = invoicesCache ?? loadInvoicesFromLocalCache();

  if (cachedData !== null) {
    invoicesCache = cachedData;
    // Launch background fetch if online and TTL expired
    if (userId && typeof navigator !== 'undefined' && !isLocalDataMode()) {
      if (Date.now() - cacheTimestamp >= CACHE_TTL) {
        void refreshInvoicesInBackground(userId);
      }
    }
    return mergeSyncQueueInvoices(cachedData);
  }

  if (!userId) {
    return mergeSyncQueueInvoices(cachedData || []);
  }

  // 4. Cold start with zero cache: fetch from cloud
  try {
    const cloudInvoices = await fetchInvoicesFromCloud(userId);
    return mergeSyncQueueInvoices(cloudInvoices);
  } catch (err) {
    console.warn('[InvoicesCloud] Cloud fetch failed, serving local cache:', err);
    return mergeSyncQueueInvoices(invoicesCache ?? loadInvoicesFromLocalCache() ?? []);
  }
};

/** نافذة الفواتير المحمّلة (افتراضي 18 شهراً) — قابلة للتغيير عبر posflow_invoice_window_days؛ 0 = بلا حد */
const invoiceWindowStart = (): string => {
  let days = 548;
  try { const v = Number(localStorage.getItem('posflow_invoice_window_days')); if (Number.isFinite(v) && localStorage.getItem('posflow_invoice_window_days') !== null) days = v; } catch { /* ignore */ }
  return days > 0 ? new Date(Date.now() - days * 86400000).toISOString() : '1970-01-01T00:00:00Z';
};

// مخزن الجلسة للمزامنة التزايدية مع عزل صارم لكل مستخدم/متجر لمنع تسرب الفواتير عند تبديل الحساب
const invoiceStore = new Map<string, Invoice>();
let invoiceStoreUserId: string | null = null;
let lastFullSyncAt = 0;
let lastDeltaSyncAt = 0;
const FULL_RESYNC_MS = 6 * 3600 * 1000;

const fetchInvoicesFromCloud = async (userId: string): Promise<Invoice[]> => {
  try {
    if (invoiceStoreUserId !== userId) {
      invoiceStore.clear();
      lastFullSyncAt = 0;
      lastDeltaSyncAt = 0;
      invoiceStoreUserId = userId;
    }
    const delta = invoiceStore.size > 0 && Date.now() - lastFullSyncAt < FULL_RESYNC_MS;
    const syncStartedAt = Date.now();
    // Check if user is cashier
    const isCashier = await isCashierUser();

    let cloudInvoices = await fetchFromSupabase<CloudInvoice>('invoices', {
      column: 'created_at',
      ascending: false,
    }, 3800, { strict: true, gte: delta
      ? { column: 'updated_at', value: new Date(lastDeltaSyncAt - 5 * 60000).toISOString() }
      : { column: 'created_at', value: invoiceWindowStart() } });

    // If cloud returned empty, check local cache
    if (cloudInvoices.length === 0 && !delta) {
      const localInvoices = loadInvoicesFromLocalCache();
      if (localInvoices && localInvoices.length > 0) {
        console.log('[InvoicesCloud] ⚠️ Cloud returned empty, using local cache');
        invoicesCache = localInvoices;
        cacheTimestamp = Date.now();
        return mergeSyncQueueInvoices(localInvoices);
      }
    }

    // ✅ If cashier, filter to only show their own invoices
    if (isCashier) {
      cloudInvoices = cloudInvoices.filter(inv => inv.cashier_id === userId);
    }

    // Load invoice items in batches (avoids one request per invoice / N+1)
    const itemsByInvoice = new Map<string, Record<string, unknown>[]>();
    const ids = cloudInvoices.map(c => c.id);
    // One request per batch used to be capped silently at the server row limit (1000 rows):
    // invoices past the cap came back with no items. Each batch is now read page by page.
    const BATCH = 100;
    const ITEMS_PAGE = 1000;
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
    const concurrency = 4;
    for (let offset = 0; offset < batches.length; offset += concurrency) {
      const batchResults = await Promise.all(batches.slice(offset, offset + concurrency).map(async (batch) => {
        const rows: Record<string, unknown>[] = [];
        for (let from = 0; ; from += ITEMS_PAGE) {
          const { data, error } = await sb
            .from('invoice_items')
            .select('*')
            .in('invoice_id', batch)
            .order('id', { ascending: true })
            .range(from, from + ITEMS_PAGE - 1);
          if (error) throw error;
          const page = (data || []) as Record<string, unknown>[];
          rows.push(...page);
          if (page.length < ITEMS_PAGE) break;
        }
        return rows;
      }));
      for (const rows of batchResults) {
        for (const row of rows) {
          const key = row.invoice_id as string;
          const list = itemsByInvoice.get(key);
          if (list) list.push(row); else itemsByInvoice.set(key, [row]);
        }
      }
    }

    const invoicesWithItems = await Promise.all(
      cloudInvoices.map(async (cloud) => {
        const invoice = toInvoice(cloud);
        const items = itemsByInvoice.get(cloud.id) || [];

        invoice.items = items.map((item: Record<string, unknown>) => {
          const rawQty = item.quantity == null ? 1 : Number(item.quantity);
          const qty = Number.isFinite(rawQty) ? rawQty : 1;
          return {
            id: (item.product_id as string) || (item.id as string),
            name: item.product_name as string,
            price: Number(item.unit_price) || 0,
            quantity: qty,
            total: Number(item.amount_usd ?? item.amount_original) || 0,
            costPrice: Number(item.cost_price) || 0,
            profit: Number(item.profit) || 0,
            refunded: qty <= 0,
            // Bulk lines: stock moves in base units (qty x factor); the products report converts returns back (D-47)
            unit: item.unit == null ? undefined : String(item.unit),
            conversionFactor: item.conversion_factor == null ? undefined : Number(item.conversion_factor) || undefined,
            lineId: item.id == null ? undefined : String(item.id),
          };
        });

        return invoice;
      })
    );

    if (!delta) { invoiceStore.clear(); lastFullSyncAt = syncStartedAt; }
    for (const inv of invoicesWithItems) invoiceStore.set(inv.id, inv);
    lastDeltaSyncAt = syncStartedAt;
    const allInvoices = delta
      ? [...invoiceStore.values()].sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      : invoicesWithItems;

    // دمج العمليات المعلقة في طابور المزامنة لمنع اختفاء الفواتير غير المرفوعة
    // Persist only confirmed balances. Reapply the queue at read time.
    invoicesCache = allInvoices;
    cacheTimestamp = Date.now();

    // Save to local cache for offline access
    if (invoicesCache.length > 0) {
      saveInvoicesToLocalCache(invoicesCache);
    }

    return mergeSyncQueueInvoices(invoicesCache);
  } catch (error) {
    console.error('[InvoicesCloud] Cloud fetch failed:', error);
    const localInvoices = loadInvoicesFromLocalCache();
    if (localInvoices) return mergeSyncQueueInvoices(localInvoices);
    return mergeSyncQueueInvoices(invoicesCache || []);
  }
};

export const invalidateInvoicesCache = () => {
  invoicesCache = null;
  cacheTimestamp = 0;
  invoiceStore.clear();
  invoiceStoreUserId = null;
  lastFullSyncAt = 0;
  lastDeltaSyncAt = 0;
};

// Add invoice
export const addInvoiceCloud = async (
  invoice: Omit<Invoice, 'id' | 'createdAt' | 'updatedAt'>
): Promise<Invoice | null> => {
  const invoiceNumber = await getNextInvoiceNumber();
  const now = new Date();

  // ✅ جلب معرف المستخدم بأمان دون تعليق الشبكة
  let userId = getCurrentUserId();
  if (!userId && typeof navigator !== 'undefined' && !isLocalDataMode()) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      userId = session?.user?.id || null;
    } catch { /* ignore */ }
  }

  // ✅ جلب اسم الكاشير/المستخدم الحالي
  let cashierName = invoice.cashierName || '';
  if (userId && !cashierName && typeof navigator !== 'undefined' && !isLocalDataMode()) {
    try {
      const { data: profile } = await sb
        .from('profiles')
        .select('full_name')
        .eq('user_id', userId)
        .maybeSingle();
      cashierName = profile?.full_name || '';
    } catch (e) {
      console.warn('[addInvoiceCloud] Could not fetch cashier name:', e);
    }
  }

  // فرع أوفلاين فوري إذا كان الإنترنت مقطوعاً
  if (typeof navigator !== 'undefined' && isLocalDataMode()) {
    const offlineInvoice: Invoice = {
      ...invoice,
      id: invoiceNumber,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      cashierId: userId || undefined,
      cashierName: cashierName || undefined,
      pending_sync: true,
    };
    addToQueue('invoice_create', {
      operationId: invoiceNumber,
      bundle: {
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        items: invoice.items,
        stockItems: invoice.items.map(item => ({
          productId: item.id,
          quantity: item.quantity,
        })),
        subtotal: invoice.subtotal,
        discount: invoice.discount,
        discountPercentage: invoice.discountPercentage,
        taxRate: invoice.taxRate,
        taxAmount: invoice.taxAmount,
        total: invoice.total,
        totalInCurrency: invoice.totalInCurrency,
        currency: invoice.currency,
        currencySymbol: invoice.currencySymbol,
        exchangeRate: Number(invoice.exchangeRate) || 1,
        profit: invoice.profit,
        notes: invoice.notes || invoice.serviceDescription,
        cashierId: userId,
        cashierName: cashierName || undefined,
        paymentType: invoice.paymentType,
      }
    }, 10);
    const currentList = invoicesCache || loadInvoicesFromLocalCache() || [];
    invoicesCache = [offlineInvoice, ...currentList.filter(i => i.id !== offlineInvoice.id)];
    cacheTimestamp = Date.now();
    saveInvoicesToLocalCache(invoicesCache);
    emitEvent(EVENTS.INVOICES_UPDATED, null);
    triggerAutoBackup(`فاتورة جديدة #${invoiceNumber}`);
    return offlineInvoice;
  }

  const inserted = await insertToSupabase<CloudInvoice>('invoices', {
    invoice_number: invoiceNumber,
    invoice_type: invoice.type,
    date: now.toISOString().split('T')[0],
    time: now.toTimeString().split(' ')[0],
    customer_id: invoice.customerId || null,
    customer_name: invoice.customerName,
    customer_phone: invoice.customerPhone || null,
    subtotal: Math.round((invoice.subtotal || 0) * 100) / 100,
    discount: Math.round((invoice.discount || 0) * 100) / 100,
    discount_percentage: invoice.discountPercentage || 0,
    tax_rate: invoice.taxRate || 0,
    tax_amount: Math.round((invoice.taxAmount || 0) * 100) / 100,
    total: Math.round((invoice.total || 0) * 100) / 100,
    profit: Math.round((invoice.profit || 0) * 100) / 100,
    currency: invoice.currency,
    currency_symbol: invoice.currencySymbol || null,
    exchange_rate: Number(invoice.exchangeRate) || 1,
    payment_type: invoice.paymentType,
    status: invoice.status,
    debt_paid: invoice.debtPaid || 0,
    debt_remaining: invoice.debtRemaining || 0,
    notes: invoice.notes || invoice.serviceDescription || null,
    cashier_id: userId, // ✅ تسجيل معرف الكاشير
    cashier_name: cashierName || invoice.cashierName || null, // ✅ تسجيل اسم الكاشير
  });

  if (inserted) {
    // ✅ Batch insert - إدراج جميع العناصر دفعة واحدة لتسريع العملية
    if (invoice.items.length > 0) {
      const itemsToInsert = invoice.items.map(item => ({
        invoice_id: inserted.id,
        product_id: item.id || null,
        product_name: item.name,
        quantity: item.quantity,
        unit_price: round8(Number(item.price) || 0),
        cost_price: round8(Number(item.costPrice) || 0),
        amount_original: round8(Number(item.total) || 0),
        amount_usd: round8(Number(item.total) || 0),
        profit: round8(Number(item.profit) || 0),
      }));

      await sb.from('invoice_items').insert(itemsToInsert);
    }

    invalidateInvoicesCache();
    emitEvent(EVENTS.INVOICES_UPDATED, null);
    triggerAutoBackup(`فاتورة جديدة #${invoiceNumber}`);

    return {
      ...invoice,
      id: invoiceNumber,
      createdAt: inserted.created_at,
      updatedAt: inserted.updated_at,
      cashierId: userId || undefined,
      cashierName: cashierName || undefined,
    };
  }

  // Fallback: If cloud insert failed, keep locally and queue for retry
  const offlineInvoice: Invoice = {
    ...invoice,
    id: invoiceNumber,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    cashierId: userId || undefined,
    cashierName: cashierName || undefined,
    pending_sync: true,
  };
  addToQueue('invoice_create', {
    operationId: invoiceNumber,
    bundle: {
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      items: invoice.items,
      stockItems: invoice.items.map(item => ({
        productId: item.id,
        quantity: item.quantity,
      })),
      subtotal: invoice.subtotal,
      discount: invoice.discount,
      discountPercentage: invoice.discountPercentage,
      taxRate: invoice.taxRate,
      taxAmount: invoice.taxAmount,
      total: invoice.total,
      totalInCurrency: invoice.totalInCurrency,
      currency: invoice.currency,
      currencySymbol: invoice.currencySymbol,
      exchangeRate: Number(invoice.exchangeRate) || 1,
      profit: invoice.profit,
      notes: invoice.notes || invoice.serviceDescription,
      cashierId: userId,
      paymentType: invoice.paymentType,
    }
  }, 10);
  const currentList = invoicesCache || loadInvoicesFromLocalCache() || [];
  invoicesCache = [offlineInvoice, ...currentList.filter(i => i.id !== offlineInvoice.id)];
  cacheTimestamp = Date.now();
  saveInvoicesToLocalCache(invoicesCache);
  emitEvent(EVENTS.INVOICES_UPDATED, null);
  return offlineInvoice;
};

// Update invoice
export const updateInvoiceCloud = async (
  id: string,
  updates: Partial<Invoice>
): Promise<Invoice | null> => {
  if (isGuestDemoMode()) {
    const invoices = loadInvoicesFromLocalCache() || invoicesCache || [];
    const invoice = invoices.find(inv => inv.id === id);
    if (!invoice) return null;
    const updatedInvoice = { ...invoice, ...updates, updatedAt: new Date().toISOString() };
    const currentList = invoices.map(inv => inv.id === id ? updatedInvoice : inv);
    invoicesCache = currentList;
    saveInvoicesToLocalCache(currentList);
    emitEvent(EVENTS.INVOICES_UPDATED, null);
    return updatedInvoice;
  }
  if (updates.status === 'refunded') {
    console.warn('[updateInvoiceCloud] Refunded status is protected; use refundInvoiceCloud');
    return null;
  }
  // Find invoice by invoice_number
  const invoices = await loadInvoicesCloud();
  const invoice = invoices.find(inv => inv.id === id);
  if (!invoice) return null;

  // Get the actual UUID from cloud (scoped via RLS get_owner_id)
  const { data: cloudInvoice } = await sb
    .from('invoices')
    .select('id')
    .eq('invoice_number', id)
    .maybeSingle();

  if (!cloudInvoice) return null;

  const cloudUpdates: Record<string, unknown> = {};
  if (updates.status !== undefined) cloudUpdates.status = updates.status;
  if (updates.paymentType !== undefined) cloudUpdates.payment_type = updates.paymentType;
  if (updates.debtPaid !== undefined) cloudUpdates.debt_paid = updates.debtPaid;
  if (updates.debtRemaining !== undefined) cloudUpdates.debt_remaining = updates.debtRemaining;

  const success = await updateInSupabase('invoices', cloudInvoice.id, cloudUpdates);

  if (success) {
    const diff = diffFields(
      invoice,
      { ...invoice, ...updates },
      ['status', 'paymentType', 'debtPaid', 'debtRemaining']
    );
    if (Object.keys(diff).length > 0) {
      void logActivity('invoice_updated', `تعديل فاتورة: ${invoice.id} - ${invoice.customerName}`, {
        entityType: 'invoice',
        entityId: invoice.id,
        entityName: invoice.customerName,
        changes: diff,
      });
    }
    invalidateInvoicesCache();
    emitEvent(EVENTS.INVOICES_UPDATED, null);
    return { ...invoice, ...updates, updatedAt: new Date().toISOString() };
  }

  return null;
};

// W-18 (audit 2026-12-07): the old status-only invoice delete (deleteInvoiceCloud) was removed. It had no caller since
// W-5 (D-42(4)) and wrote the invoice status and profit_records directly (F-25); the app uses the full refund instead.

export interface RefundAllocation {
  method: 'cash' | 'transfer';
  currency: string;
  currencyAmount: number;
  tenderUsd: number;
}

const mapRefundAllocations = (value: unknown): RefundAllocation[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap(row => {
    if (!row || (row.method !== 'cash' && row.method !== 'transfer') || typeof row.currency !== 'string') return [];
    return [{
      method: row.method as RefundAllocation['method'],
      currency: row.currency,
      currencyAmount: Number(row.currency_amount) || 0,
      tenderUsd: Number(row.tender_usd) || 0,
    }];
  });
};

const applyRefundDrawerCache = async (
  shiftId: string | null, invoiceNumber: string, allocations: RefundAllocation[],
  profit = 0, cogs = 0,
): Promise<void> => {
  if (!shiftId) return;
  const { getActiveShift, recordRefundInShift } = await import('../cashbox-store');
  if (getActiveShift()?.id !== shiftId) return;

  const cash = allocations.filter(row => row.method === 'cash' && row.tenderUsd > 0);
  cash.forEach((row, index) => recordRefundInShift(
    row.tenderUsd, index === 0 ? profit : 0, index === 0 ? cogs : 0,
    invoiceNumber, row.currency, row.currencyAmount, false,
  ));
};

export interface RefundResult {
  success: boolean;
  alreadyRefunded?: boolean;
  error?: string;
  restoredItemsCount: number;
  restoredUnitsCount: number;
  deletedDebtAmount: number;
  customerBalanceBefore: number;
  customerBalanceAfter: number;
  customerName: string | null;
  invoiceTotal: number;
  invoiceCurrency: string | null;
  debtPaidAmount?: number;
  cashToRefund?: number;
  settlementAllocations?: RefundAllocation[];
}

const failedRefund = (error: string): RefundResult => ({
  success: false,
  error,
  restoredItemsCount: 0,
  restoredUnitsCount: 0,
  deletedDebtAmount: 0,
  customerBalanceBefore: 0,
  customerBalanceAfter: 0,
  customerName: null,
  invoiceTotal: 0,
  invoiceCurrency: null,
  debtPaidAmount: 0,
  cashToRefund: 0,
});


// ✅ In-flight mutex: blocks concurrent refund calls for the same invoice
// (protects against double-click race even before the network round-trip)
const refundInFlight = new Set<string>();

// Refund invoice - marks as refunded, restores stock, settles debts, reverses customer stats
// ✅ حالة الاسترداد مثبتة افتراضياً على 'good' (سليم) بحيث تعود الكميات دائماً للمخزون بشكل مباشر
export const refundInvoiceCloud = async (
  id: string, source: 'online' | 'offline-sync' = 'online', shiftId?: string | null, occurredAt?: string | null,
): Promise<RefundResult | boolean> => {
  // ✅ Client-side mutex - reject duplicate concurrent calls immediately
  if (refundInFlight.has(id)) {
    console.warn('[refundInvoiceCloud] Refund already in-flight for:', id);
    return failedRefund('عملية استرداد لهذه الفاتورة قيد التنفيذ بالفعل');
  }
  refundInFlight.add(id);
  try {
    return await refundInvoiceCloudImpl(id, source, shiftId, occurredAt);
  } finally {
    refundInFlight.delete(id);
  }
};

const refundInvoiceCloudImpl = async (
  id: string, source: 'online' | 'offline-sync', shiftId?: string | null, occurredAt?: string | null,
): Promise<RefundResult | boolean> => {
  if (isGuestDemoMode()) {
    const invoices = loadInvoicesFromLocalCache() || invoicesCache || [];
    const targetInvoice = invoices.find(inv => inv.id === id);
    if (!targetInvoice) return failedRefund('الفاتورة غير موجودة');
    if (targetInvoice.status === 'refunded') {
      return { success: false, alreadyRefunded: true, restoredItemsCount: 0, restoredUnitsCount: 0, deletedDebtAmount: 0, customerBalanceBefore: 0, customerBalanceAfter: 0, customerName: targetInvoice.customerName, invoiceTotal: targetInvoice.total, invoiceCurrency: targetInvoice.currency, debtPaidAmount: 0, cashToRefund: 0 };
    }
    const updatedInvoice = { ...targetInvoice, status: 'refunded' as InvoiceStatus, updatedAt: new Date().toISOString() };
    const currentList = invoices.map(inv => inv.id === id ? updatedInvoice : inv);
    invoicesCache = currentList;
    saveInvoicesToLocalCache(currentList);
    if (targetInvoice.items && targetInvoice.items.length > 0) {
      const { updateProductsQuantitiesInCache } = await import('./products-cloud');
      updateProductsQuantitiesInCache(targetInvoice.items.filter(it => it.productId || it.id).map(it => ({
        productId: it.productId || it.id,
        deltaQuantity: it.quantity
      })));
    }
    emitEvent(EVENTS.INVOICES_UPDATED, null);
    return {
      success: true,
      restoredItemsCount: targetInvoice.items?.length || 0,
      restoredUnitsCount: targetInvoice.items?.reduce((s, it) => s + it.quantity, 0) || 0,
      deletedDebtAmount: targetInvoice.debtRemaining || 0,
      customerBalanceBefore: 0,
      customerBalanceAfter: 0,
      customerName: targetInvoice.customerName,
      invoiceTotal: targetInvoice.total,
      invoiceCurrency: targetInvoice.currency,
      debtPaidAmount: targetInvoice.debtPaid || 0,
      cashToRefund: targetInvoice.paymentType === 'cash' ? targetInvoice.total : (targetInvoice.debtPaid || 0),
    };
  }
  // ✅ Reliable userId: always fallback to supabase.auth.getUser()
  let userId = getCurrentUserId();
  if (!userId) {
    const { data: { user } } = await supabase.auth.getUser();
    userId = user?.id || null;
    if (userId) setCurrentUserId(userId);
  }
  if (!userId) return failedRefund('تعذّر تحديد المستخدم الحالي');

  const targetInvoice = (invoicesCache || loadInvoicesFromLocalCache() || []).find(inv => inv.id === id);
  const { getCashDrawerId } = await import('../cashbox-store');
  const activeShiftId = shiftId === undefined && source === 'online' ? getCashDrawerId() : shiftId ?? null;
  const { data, error } = await sb.rpc('refund_invoice_atomic', {
    _invoice_number: id,
    _source: source,
    _shift_id: activeShiftId,
    // W-19: a queued refund keeps the time it was made (sent only by the queue replay)
    ...(occurredAt ? { _occurred_at: occurredAt } : {}),
  });
  if (error) {
    console.error('[refundInvoiceCloud] Atomic refund failed:', error);
    void import('../sync-history').then(m => m.logDirectSync(`direct-refund-${id}`, 'invoice_refund', `استرداد فاتورة ${id}`, false, error.message, undefined, 'sale'));
    return failedRefund(error.message || 'فشل تنفيذ الاسترداد على الخادم');
  }
  void import('../sync-history').then(m => m.logDirectSync(`direct-refund-${id}`, 'invoice_refund', `استرداد فاتورة ${id}`, true, undefined, undefined, 'sale'));

  const atomic = data?.[0] as (NonNullable<typeof data>[number] & {
    refunded_profit?: number; profit_reduced?: number; refunded_cogs?: number; cogs_reduced?: number;
  }) | undefined;
  if (!atomic) return failedRefund('لم يرد الخادم بأي نتيجة للاسترداد');


  if (atomic.already_refunded) {
    return {
      success: false,
      alreadyRefunded: true,
      restoredItemsCount: 0,
      restoredUnitsCount: 0,
      deletedDebtAmount: 0,
      customerBalanceBefore: 0,
      customerBalanceAfter: 0,
      customerName: atomic.customer_name,
      invoiceTotal: Number(atomic.invoice_total) || 0,
      invoiceCurrency: atomic.invoice_currency,
      debtPaidAmount: 0,
      cashToRefund: 0,
    };
  }

  if (!atomic.success) {
    return failedRefund('تعذّر إتمام الاسترداد — لم يتم العثور على الفاتورة أو رفض الخادم العملية');
  }

  const { data: settlement, error: settlementError } = await sb.rpc('get_sales_full_refund_settlement', {
    _invoice_number: id,
  });
  if (settlementError) console.warn('[refundInvoiceCloud] Could not load committed allocations:', settlementError.message);
  const details = (settlement || {}) as Record<string, unknown>;
  const settlementAllocations = mapRefundAllocations(details.allocations);
  if (details.drawer_recorded === true) {
    try {
      await applyRefundDrawerCache(activeShiftId, id, settlementAllocations, targetInvoice?.profit, targetInvoice?.partsCost);
    } catch (cacheError) {
      console.warn('[refundInvoiceCloud] Failed to update local drawer:', cacheError);
    }
  }

  invalidateInvoicesCache();
  const { invalidateProductsCache, refreshProductsFromCloud } = await import('./products-cloud');
  invalidateProductsCache();
  refreshProductsFromCloud().catch(() => {});
  const { invalidateDebtsCache } = await import('./debts-cloud');
  invalidateDebtsCache();
  const { invalidateCustomersCache } = await import('./customers-cloud');
  invalidateCustomersCache();

  emitEvent(EVENTS.INVOICES_UPDATED, null);
  emitEvent(EVENTS.DEBTS_UPDATED, null);
  emitEvent(EVENTS.CUSTOMERS_UPDATED, null);
  emitEvent(EVENTS.PRODUCTS_UPDATED, null);

  return {
    success: true,
    restoredItemsCount: Number(atomic.restored_item_count) || 0,
    restoredUnitsCount: Number(atomic.restored_unit_count) || 0,
    deletedDebtAmount: Number(atomic.deleted_debt_amount) || 0,
    customerBalanceBefore: 0,
    customerBalanceAfter: 0,
    customerName: atomic.customer_name,
    invoiceTotal: Number(atomic.invoice_total) || 0,
    invoiceCurrency: atomic.invoice_currency,
    debtPaidAmount: settlementAllocations.reduce((sum, item) => sum + item.tenderUsd, 0),
    cashToRefund: Number(details.cash) || 0,
    settlementAllocations,
  };
};

export interface PartialRefundItem {
  productId?: string;
  productName: string;
  quantityToRefund?: number;
  quantity?: number;
  unitPrice: number;
  costPrice?: number;
  profit?: number;
  warehouseId?: string;
}

export interface PartialRefundResult {
  success: boolean;
  error?: string;
  refundedAmount: number;
  cashToRefund: number;
  debtReduced: number;
  restoredItemsCount: number;
  restoredUnitsCount: number;
  isFullyRefunded: boolean;
  newInvoiceTotal: number;
  settlementAllocations?: RefundAllocation[];
}

/**
 * ✅ استرداد جزئي لأصناف محددة من الفاتورة
 * يعيد كميات الأصناف المحددة فقط للمخزون، ويعدل إجمالي الفاتورة، وأرباحها، والدين أو النقدية
 * حالة الاسترداد مثبتة افتراضياً على 'good' (سليم) لإعادة البضاعة للمخزون بشكل مباشر
 */
export const refundInvoicePartialCloud = async (
  invoiceNumber: string,
  itemsToRefund: PartialRefundItem[],
  operationId?: string,
  shiftId?: string | null,
  occurredAt?: string | null,
): Promise<PartialRefundResult> => {
  const fail = (error: string): PartialRefundResult => ({ success: false, error, refundedAmount: 0, cashToRefund: 0, debtReduced: 0, restoredItemsCount: 0, restoredUnitsCount: 0, isFullyRefunded: false, newInvoiceTotal: 0 });

  const items = itemsToRefund
    .map(item => ({
      product_id: item.productId || null,
      product_name: item.productName,
      quantity: Math.round((Number(item.quantityToRefund ?? item.quantity) || 0) * 1000) / 1000,
      unit_price: Number(item.unitPrice) || 0,
      cost_price: Number(item.costPrice) || 0,
    }))
    .filter(item => item.quantity > 0);
  if (items.length === 0) return fail('يرجى تحديد كمية للإرجاع أكبر من الصفر');

  const opId = operationId || (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `pr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  const { getCashDrawerId } = await import('../cashbox-store');
  const activeShiftId = shiftId === undefined ? getCashDrawerId() : shiftId;
  const { data, error } = await sb.rpc('refund_invoice_partial_atomic', {
    _invoice_number: invoiceNumber,
    _items: items,
    _operation_id: opId,
    _shift_id: activeShiftId,
    // W-19: a queued refund keeps the time it was made (sent only by the queue replay)
    ...(occurredAt ? { _occurred_at: occurredAt } : {}),
  });
  if (error) {
    void import('../sync-history').then(m => m.logDirectSync(`direct-prefund-${opId}`, 'invoice_refund_partial', `استرداد جزئي ${invoiceNumber}`, false, error.message, undefined, 'sale'));
    return fail(error.message || 'فشل الاسترداد الجزئي');
  }
  void import('../sync-history').then(m => m.logDirectSync(`direct-prefund-${opId}`, 'invoice_refund_partial', `استرداد جزئي ${invoiceNumber}`, true, undefined, undefined, 'sale'));

  const r = (data || {}) as Record<string, unknown>;
  if (r.success !== true) return fail(r.already_refunded ? 'الفاتورة مستردة سابقاً' : 'تعذّر إتمام الاسترداد الجزئي');
  const settlementAllocations = mapRefundAllocations(r.settlement_allocations);
  // ✅ التوافق المزدوج للمفاتيح (Backward/Forward Compatibility) بين مختلف إصدارات الدالة في قاعدة البيانات
  const refundedAmount = Number(r.refunded_amount ?? r.refund_amount ?? 0) || 0;
  const debtReduced = Number(r.debt_reduced ?? r.debt_reduction ?? 0) || 0;
  const cashToRefund = Number(r.cash_to_refund ?? 0) || 0;
  const refundedProfit = Number(r.refunded_profit ?? r.profit_reduced ?? 0) || 0;
  const refundedCogs = Number(r.refunded_cogs ?? r.cogs_reduced ?? 0) || 0;
  const restoredUnitsCount = Number(r.restored_units ?? r.restored_units_count ?? 0) || 0;
  const restoredItemsCount = Number(r.restored_items ?? r.restored_items_count ?? (items.length > 0 ? 1 : 0)) || 0;
  const isFullyRefunded = Boolean(r.is_fully_refunded ?? r.is_full_refund ?? r.full ?? false);
  const newInvoiceTotal = Number(r.new_total ?? r.new_invoice_total ?? 0) || 0;
  const alreadyProcessed = r.already_processed === true;
  if (r.drawer_tx_recorded === true && !alreadyProcessed) {
    try {
      await applyRefundDrawerCache(activeShiftId, invoiceNumber, settlementAllocations, refundedProfit, refundedCogs);
    } catch (cacheError) {
      console.warn('[refundInvoicePartialCloud] Failed to update local drawer:', cacheError);
    }
  }

  invalidateInvoicesCache();
  const { invalidateProductsCache, refreshProductsFromCloud } = await import('./products-cloud');
  invalidateProductsCache();
  refreshProductsFromCloud().catch(() => {});
  const { invalidateDebtsCache } = await import('./debts-cloud');
  invalidateDebtsCache();
  const { invalidateCustomersCache } = await import('./customers-cloud');
  invalidateCustomersCache();

  emitEvent(EVENTS.INVOICES_UPDATED, null);
  emitEvent(EVENTS.PRODUCTS_UPDATED, null);
  emitEvent(EVENTS.DEBTS_UPDATED, null);
  emitEvent(EVENTS.CUSTOMERS_UPDATED, null);

  return {
    success: true,
    refundedAmount,
    cashToRefund,
    debtReduced,
    restoredItemsCount,
    restoredUnitsCount,
    isFullyRefunded,
    newInvoiceTotal,
    settlementAllocations,
  };
};

// Get invoice by ID
export const getInvoiceByIdCloud = async (id: string): Promise<Invoice | null> => {
  const invoices = await loadInvoicesCloud();
  return invoices.find(inv => inv.id === id) || null;
};

// Get invoice stats
export const getInvoiceStatsCloud = async () => {
  const invoices = await loadInvoicesCloud();
  // ✅ Exclude refunded invoices from stats
  const activeInvoices = invoices.filter(inv => inv.status !== 'refunded' && inv.status !== 'cancelled');
  const today = new Date().toDateString();
  const todayInvoices = activeInvoices.filter(inv =>
    new Date(inv.createdAt).toDateString() === today
  );

  return {
    total: activeInvoices.length,
    todayCount: todayInvoices.length,
    todaySales: todayInvoices.reduce((sum, inv) => sum + inv.total, 0),
    totalSales: activeInvoices.reduce((sum, inv) => sum + inv.total, 0),
    pendingDebts: activeInvoices.filter(inv =>
      inv.paymentType === 'debt' && inv.status === 'pending'
    ).length,
    // الربح المحقق حتى الآن (تعريف الربح الموحّد): النقدي كاملاً، والآجل بنسبة ما حُصّل منه
    totalProfit: activeInvoices.reduce((sum, inv) => sum + realizedProfitToDate(inv), 0),
  };
};

// Update invoice by invoice_number - للتحديث المباشر بدون تحميل كل الفواتير
export const updateInvoiceByNumberCloud = async (
  invoiceNumber: string,
  updates: Partial<Invoice>
): Promise<boolean> => {
  const userId = getCurrentUserId();
  if (!userId) return false;

  const cloudUpdates: Database['public']['Tables']['invoices']['Update'] = {};
  if (updates.status !== undefined) cloudUpdates.status = updates.status;
  if (updates.paymentType !== undefined) cloudUpdates.payment_type = updates.paymentType;
  if (updates.debtPaid !== undefined) cloudUpdates.debt_paid = updates.debtPaid;
  if (updates.debtRemaining !== undefined) cloudUpdates.debt_remaining = updates.debtRemaining;

  const { error } = await sb
    .from('invoices')
    .update(cloudUpdates)
    .eq('invoice_number', invoiceNumber);

  if (!error) {
    invalidateInvoicesCache();
    emitEvent(EVENTS.INVOICES_UPDATED, null);
    return true;
  }

  return false;
};

function mergeSyncQueueInvoices(invoices: Invoice[]): Invoice[] {
  try {
    const pending = loadQueue().filter(op => op.status === 'processing' || op.status === 'pending' || (op.status === 'failed' && op.retryCount < op.maxRetries));
    const persistedSymbols = (() => {
      try {
        const s = localStorage.getItem('posflow_settings_v1');
        if (s) {
          const parsed = JSON.parse(s);
          return parsed.currencySymbols as Record<string, string> | undefined;
        }
      } catch { /* intentionally empty */ }
      return undefined;
    })();
    const queueInvoices: Invoice[] = [];
    for (const op of pending) {
      // ACC-03: a queued maintenance invoice (maintenance_invoice) shows on the device until the server's copy arrives
      if (op.type === 'invoice_create' || op.type === 'debt_sale_bundle' || op.type === 'maintenance_invoice') {
        const opKey = String(op.data.operationId || op.data.localId || op.data.uniqueKey || op.id);
        const bInvoiceNum = (op.data?.bundle as { invoiceNumber?: string } | undefined)?.invoiceNumber || op.data?.invoiceNumber;
        if (isOperationCancelled(opKey) || (bInvoiceNum && isOperationCancelled(String(bInvoiceNum)))) {
          continue;
        }
        const data = op.data as QueuedData;
        const bundle = (data?.bundle || {}) as QueuedBundle;
        const isFailed = op.status === 'failed';
        const rawExRate = Number(bundle.exchangeRate) || 1;
        const resolved = resolveHistoricalCurrency({
          currency: bundle.currency,
          currencySymbol: bundle.currencySymbol,
          exchangeRate: rawExRate,
        });
        const rawCurr = resolved.code;
        const sym = resolved.symbol;
        const exRate = resolved.rate;

        const items = (bundle.items || []).map((it) => ({
          id: it.id,
          name: it.name,
          price: Number(it.price) || 0,
          quantity: Number(it.quantity) || 1,
          total: Number(it.total) || (Number(it.price) || 0) * (Number(it.quantity) || 1),
          costPrice: Number(it.costPrice) || 0,
          profit: typeof it.profit === 'number' ? it.profit : ((Number(it.price) || 0) - (Number(it.costPrice) || 0)) * (Number(it.quantity) || 1),
          category: it.category || 'عام', unit: it.unit, conversionFactor: it.conversionFactor,
        }));

        const discount = Number(bundle.discount) || 0;
        const totalDiscountedProfit = items.reduce((sum: number, it) => sum + (it.profit || 0), 0) - discount;
        const computedProfit = typeof bundle.profit === 'number' ? bundle.profit : totalDiscountedProfit;
        const computedPartsCost = typeof bundle.cogs === 'number'
          ? bundle.cogs
          : items.reduce((sum: number, it) => sum + ((it.costPrice || 0) * (it.quantity || 1)), 0);

        const invId = bundle.invoiceNumber || data?.invoiceNumber || data?.operationId || data?.localId || op.id;

        const credit = op.type === 'debt_sale_bundle' || bundle.paymentType === 'debt';
        const total = Number(bundle.total) || 0;
        const paid = credit ? round8(Math.min(total, Math.max(0, Number(bundle.downPayment) || 0))) : 0;
        const remaining = credit ? Math.max(0, round8(total - paid)) : 0;
        const time = bundle.saleAt || queuedOccurredAt(op) || new Date().toISOString();
        const original = (usd: number) => rawCurr === 'USD' ? usd : roundForCurrency(fromUsd(usd, rawCurr, exRate), rawCurr);
        queueInvoices.push({
          operationId: opKey,
          paymentMethod: bundle.paymentMethod,
          taxMode: bundle.taxMode,
          currencyCode: rawCurr,
          id: invId,
          restaurantTableLabel: bundle.restaurantTableLabel,
          type: (bundle.type as InvoiceType) || 'sale',
          customerId: bundle.customerId || data?.customerId,
          customerName: bundle.customerName || 'عميل نقدي',
          customerPhone: bundle.customerPhone || undefined,
          items,
          subtotal: Number(bundle.subtotal) || 0,
          subtotalInCurrency: original(Number(bundle.subtotal) || 0),
          discount,
          discountPercentage: Number(bundle.discountPercentage) || 0,
          taxRate: Number(bundle.taxRate) || 0,
          taxAmount: Number(bundle.taxAmount) || 0,
          total: Number(bundle.total) || 0,
          totalInCurrency: original(total),
          currency: rawCurr,
          currencySymbol: sym,
          exchangeRate: exRate,
          profit: computedProfit,
          partsCost: computedPartsCost,
          // A credit sale with a down payment is still a 'debt' sale (the server stores it that way, with debt_paid = the down payment),
          // so an unsynced one must be classified like a synced one in reports ('split' is only a receipt label in the POS).
          paymentType: (op.type === 'debt_sale_bundle' ? 'debt' : (bundle.paymentType || 'cash')) as PaymentType,
          status: credit ? (remaining > 0 ? 'pending' : 'paid') : (bundle.status as InvoiceStatus || 'paid'),
          serviceDescription: bundle.notes || undefined,
          createdAt: time, updatedAt: time,
          pending_sync: true,
          sync_failed: isFailed,
          cashierId: bundle.cashierId,
          cashierName: bundle.cashierName,
          debtPaid: paid, paidAtSale: credit ? paid : undefined,
          debtRemaining: remaining, debtRemainingInCurrency: original(remaining),
        });
      }
    }
    const existingIds = new Set(invoices.map(i => i.id));
    const operations = new Set(invoices.map(i => i.operationId).filter(Boolean));
    const uniqueQueue = queueInvoices.filter(qi => {
      if (existingIds.has(qi.id) || operations.has(qi.operationId)) return false;
      if (qi.operationId) operations.add(qi.operationId);
      return true;
    });
    const payments = pending.filter(op => op.type === 'debt_payment');
    if (!payments.length) return [...uniqueQueue, ...invoices];
    return [...uniqueQueue, ...invoices].map(inv => {
      if (inv.paymentType !== 'debt' || inv.status !== 'pending') return inv;
      const result = projectedCollection(payments, { invoiceId: inv.id, saleOperationId: inv.operationId,
        totalDebt: inv.total, totalPaid: inv.debtPaid ?? 0 });
      if (!result) return inv;
      const remaining = result.remainingDebt;
      return { ...inv, pending_sync: true, debtRemaining: remaining, debtPaid: result.totalPaid,
        status: remaining === 0 ? 'paid' as const : 'pending' as const,
        debtRemainingInCurrency: inv.currency === 'USD' ? remaining : roundForCurrency(fromUsd(remaining, inv.currency, inv.exchangeRate), inv.currency) };
    });
  } catch {
    return invoices;
  }
}


