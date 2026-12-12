import { isLocalDataMode, raceNetwork, NETWORK_TIMED_OUT } from '@/hooks/use-network-status';
// Cloud Customers Store - Supabase-backed customers management
import { 
  fetchFromSupabase, 
  insertToSupabase, 
  updateInSupabase, 
  deleteFromSupabase,
  getCurrentUserId 
} from '../supabase-store';
import { emitEvent, EVENTS } from '../events';
import { isGuestDemoMode } from '../demo-data';
import { triggerAutoBackup } from '../local-auto-backup';
import { supabase } from '@/integrations/supabase/client';
import { addToQueue, getPendingOperations } from '../sync-queue';

const isOfflineNow = () => typeof navigator !== 'undefined' && isLocalDataMode();
const commitLocal = (list: Customer[]) => {
  customersCache = list;
  cacheTimestamp = Date.now();
  saveCustomersLocally(list);
  emitEvent(EVENTS.CUSTOMERS_UPDATED, null);
};

export interface CloudCustomer {
  id: string;
  user_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  total_purchases: number;
  total_debt: number;
  invoice_count: number;
  last_purchase: string | null;
  created_at: string;
  updated_at: string;
  cashier_id: string | null; // ✅ من أضاف العميل
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  totalPurchases: number;
  totalDebt: number;
  invoiceCount: number;
  lastPurchase: string;
  createdAt: string;
  updatedAt: string;
  cashierId?: string; // ✅ معرف الكاشير
  cashierName?: string; // ✅ اسم الكاشير (يُحمّل لاحقاً)
}

// Transform cloud to legacy format
function toCustomer(cloud: CloudCustomer): Customer {
  return {
    id: cloud.id,
    name: cloud.name,
    phone: cloud.phone || '',
    email: cloud.email || undefined,
    address: cloud.address || undefined,
    totalPurchases: Number(cloud.total_purchases) || 0,
    totalDebt: Number(cloud.total_debt) || 0,
    invoiceCount: cloud.invoice_count || 0,
    lastPurchase: cloud.last_purchase || '',
    createdAt: cloud.created_at,
    updatedAt: cloud.updated_at,
    cashierId: cloud.cashier_id || undefined,
  };
}

// Local storage cache helpers
const LOCAL_CACHE_KEY = 'posflow_customers_cache';

const saveCustomersLocally = (customers: Customer[]) => {
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(customers));
  } catch { /* ignore */ }
};

export const loadCustomersLocally = (): Customer[] | null => {
  try {
    const data = localStorage.getItem(LOCAL_CACHE_KEY);
    return data ? JSON.parse(data) : null;
  } catch { return null; }
};

// Cache
let customersCache: Customer[] | null = null;
let cacheTimestamp = 0;
const CACHE_TTL = 30000; // 30 seconds

// Background refresh control
let bgRefreshing = false;
const refreshCustomersInBackground = async () => {
  if (bgRefreshing || isLocalDataMode()) return;
  bgRefreshing = true;
  try {
    const cloudCustomers = await fetchFromSupabase<CloudCustomer>('customers', {
      column: 'created_at',
      ascending: false,
    });
    customersCache = cloudCustomers.map(toCustomer);
    cacheTimestamp = Date.now();
    saveCustomersLocally(customersCache);
    try {
      const { emitEvent, EVENTS } = await import('../events');
      emitEvent(EVENTS.CUSTOMERS_UPDATED);
    } catch { /* noop */ }
  } catch (e) {
    console.warn('[customers-cloud] background refresh failed:', e);
  } finally {
    bgRefreshing = false;
  }
};

// In-memory profiles cache for cashier names to eliminate redundant network queries
const cashierProfilesMap = new Map<string, string>();

// Load customers — Cache-First / Zero-Wait pattern (0ms local return + silent SWR background sync)
export const loadCustomersCloud = async (): Promise<Customer[]> => {
  if (isGuestDemoMode()) {
    const local = loadCustomersLocally() || [];
    customersCache = local;
    return local;
  }
  // Fast offline return: instant local cache + queue
  if (typeof navigator !== 'undefined' && isLocalDataMode()) {
    const local = loadCustomersLocally();
    return mergeSyncQueueCustomers(local || customersCache || []);
  }

  const userId = getCurrentUserId();
  if (!userId) {
    const local = loadCustomersLocally();
    return mergeSyncQueueCustomers(local || customersCache || []);
  }

  // 1. Instant Cache-First return (0ms) - True SWR
  const local = loadCustomersLocally();
  const cachedData = local !== null ? local : customersCache;

  if (cachedData !== null) {
    customersCache = cachedData;
    if (typeof navigator !== 'undefined' && !isLocalDataMode()) {
      if (Date.now() - cacheTimestamp >= CACHE_TTL) {
        void refreshCustomersInBackground();
      }
    }
    return mergeSyncQueueCustomers(cachedData);
  }

  // 2. Cold start with zero cache: fetch from cloud
  try {
    const cloudCustomers = await fetchFromSupabase<CloudCustomer>('customers', {
      column: 'created_at',
      ascending: false,
    });

    if (cloudCustomers && cloudCustomers.length > 0) {
      customersCache = cloudCustomers.map(toCustomer);
      cacheTimestamp = Date.now();
      saveCustomersLocally(customersCache);
      return mergeSyncQueueCustomers(customersCache);
    }
  } catch (e) {
    console.warn('[customers-cloud] Failed to load customers from cloud:', e);
  }

  return mergeSyncQueueCustomers(local || customersCache || []);
};

// ✅ تحميل العملاء مع أسماء الكاشير بأمان دون تعليق أو أخطاء أوفلاين مع كاش فوري
export const loadCustomersWithCashierNamesCloud = async (): Promise<Customer[]> => {
  if (isGuestDemoMode()) {
    return loadCustomersCloud();
  }
  const customers = await loadCustomersCloud();
  
  if (typeof navigator !== 'undefined' && isLocalDataMode()) {
    return customers;
  }
  
  const cashierIds = [...new Set(customers.filter(c => c.cashierId).map(c => c.cashierId!))];
  if (cashierIds.length === 0) return customers;

  const missingIds = cashierIds.filter(id => !cashierProfilesMap.has(id));
  if (missingIds.length === 0) {
    return customers.map(c => ({
      ...c,
      cashierName: c.cashierId ? cashierProfilesMap.get(c.cashierId) || undefined : undefined,
    }));
  }

  try {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('user_id, full_name')
      .in('user_id', missingIds);
    
    if (profiles) {
      profiles.forEach((p: { user_id: string; full_name: string }) => {
        if (p.user_id && p.full_name) cashierProfilesMap.set(p.user_id, p.full_name);
      });
    }
  } catch (err) {
    console.warn('[customers-cloud] cashier names lookup failed:', err);
  }

  return customers.map(c => ({
    ...c,
    cashierName: c.cashierId ? cashierProfilesMap.get(c.cashierId) || undefined : undefined,
  }));
};

export const invalidateCustomersCache = () => {
  customersCache = null;
  cacheTimestamp = 0;
};

// Add customer
const CUSTOMER_LIST_TIMEOUT_MS = 3000;
const CUSTOMER_SAVE_TIMEOUT_MS = 6000;

export const addCustomerCloud = async (
  customer: Omit<Customer, 'id' | 'createdAt' | 'updatedAt' | 'totalPurchases' | 'totalDebt' | 'invoiceCount' | 'lastPurchase'>
): Promise<Customer | null> => {
  if (isGuestDemoMode()) {
    const nowIso = new Date().toISOString();
    const id = `demo_cust_${Date.now()}`;
    const local: Customer = {
      id,
      name: customer.name.trim(),
      phone: customer.phone || '',
      email: customer.email || undefined,
      address: customer.address || undefined,
      totalPurchases: 0,
      totalDebt: 0,
      invoiceCount: 0,
      lastPurchase: '',
      createdAt: nowIso,
      updatedAt: nowIso,
      cashierId: 'guest-demo-user',
      cashierName: 'مستخدم تجريبي (Demo)',
    };
    commitLocal([local, ...(customersCache || loadCustomersLocally() || [])]);
    return local;
  }
  const normalizedName = customer.name.trim();

  // ✅ التحقق من عدم وجود عميل بنفس الاسم
  // Weak/fake network (owner 2026-12-06): the device list answers first; the cloud list is awaited at most 3 s.
  const sameName = (c: Customer) => c.name.toLowerCase().trim() === normalizedName.toLowerCase().trim();
  const localCustomers = mergeSyncQueueCustomers(customersCache || loadCustomersLocally() || []);
  if (localCustomers.some(sameName)) {
    console.warn('[addCustomerCloud] Customer with same name already exists');
    return null;
  }
  const cloudCustomers = await raceNetwork(loadCustomersCloud(), CUSTOMER_LIST_TIMEOUT_MS);
  if (cloudCustomers !== NETWORK_TIMED_OUT && cloudCustomers.some(sameName)) {
    console.warn('[addCustomerCloud] Customer with same name already exists');
    return null;
  }

  // One client id for this customer: the online insert and the queued replay use the same id, so a slow insert
  // that lands later and its replay never create two customers (replay upserts by id, ignoreDuplicates).
  const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `cust_${Date.now()}`;
  const saveOnDevice = () => {
    const nowIso = new Date().toISOString();
    const payload = {
      id, name: normalizedName, phone: customer.phone || null, email: customer.email || null,
      address: customer.address || null, total_purchases: 0, total_debt: 0, invoice_count: 0, cashier_id: getCurrentUserId() || null,
    };
    addToQueue('customer_create', payload, 10);
    const local = toCustomer({ ...payload, user_id: '', last_purchase: null, created_at: nowIso, updated_at: nowIso } as unknown as CloudCustomer);
    commitLocal([local, ...(customersCache || loadCustomersLocally() || [])]);
    return local;
  };

  // Offline: save on device now, upload automatically when internet returns
  if (isOfflineNow()) {
    return saveOnDevice();
  }

  // ✅ جلب معرف الكاشير الحالي لحفظه مع العميل
  let cashierId = getCurrentUserId();
  if (!cashierId && typeof navigator !== 'undefined' && !isLocalDataMode()) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      cashierId = session?.user?.id || null;
    } catch { /* ignore */ }
  }

  const insertedOrTimeout = await raceNetwork(insertToSupabase<CloudCustomer>('customers', {
    id,
    name: normalizedName,
    phone: customer.phone || null,
    email: customer.email || null,
    address: customer.address || null,
    total_purchases: 0,
    total_debt: 0,
    invoice_count: 0,
    cashier_id: cashierId, // ✅ حفظ من أضاف العميل
  }), CUSTOMER_SAVE_TIMEOUT_MS);
  // The server did not answer in time: keep the customer on the device and let the queue upload it (same id).
  if (insertedOrTimeout === NETWORK_TIMED_OUT) {
    return saveOnDevice();
  }
  const inserted = insertedOrTimeout;

  if (inserted) {
    const newCustomer = toCustomer(inserted);
    // ✅ تحديث الكاش المحلي وفي الذاكرة فوراً لضمان توفره لحظياً
    const currentList = customersCache || loadCustomersLocally() || [];
    customersCache = [newCustomer, ...currentList.filter(c => c.id !== newCustomer.id)];
    cacheTimestamp = Date.now();
    saveCustomersLocally(customersCache);

    emitEvent(EVENTS.CUSTOMERS_UPDATED, null);
    triggerAutoBackup(`عميل جديد: ${normalizedName}`);
    return newCustomer;
  }
  
  return null;
};

// Update customer
export const updateCustomerCloud = async (
  id: string, 
  data: Partial<Omit<Customer, 'id' | 'createdAt'>>
): Promise<boolean> => {
  const updates: Record<string, unknown> = {};
  
  if (data.name !== undefined) updates.name = data.name;
  if (data.phone !== undefined) updates.phone = data.phone || null;
  if (data.email !== undefined) updates.email = data.email || null;
  if (data.address !== undefined) updates.address = data.address || null;
  if (data.totalPurchases !== undefined) updates.total_purchases = data.totalPurchases;
  if (data.totalDebt !== undefined) updates.total_debt = data.totalDebt;
  if (data.invoiceCount !== undefined) updates.invoice_count = data.invoiceCount;
  if (data.lastPurchase !== undefined) updates.last_purchase = data.lastPurchase || null;

  if (isOfflineNow()) {
    addToQueue('customer_update', { id, ...updates }, 10);
    const currentList = customersCache || loadCustomersLocally() || [];
    commitLocal(currentList.map(c => c.id === id ? { ...c, ...data, updatedAt: new Date().toISOString() } : c));
    return true;
  }

  const success = await updateInSupabase('customers', id, updates);
  
  if (success) {
    const currentList = customersCache || loadCustomersLocally() || [];
    customersCache = currentList.map(c => c.id === id ? { ...c, ...data, updatedAt: new Date().toISOString() } : c);
    cacheTimestamp = Date.now();
    saveCustomersLocally(customersCache);

    emitEvent(EVENTS.CUSTOMERS_UPDATED, null);
  }
  
  return success;
};

// Delete customer
export const deleteCustomerCloud = async (id: string): Promise<boolean> => {
  if (isOfflineNow()) {
    addToQueue('customer_delete', { id }, 10);
    commitLocal((customersCache || loadCustomersLocally() || []).filter(c => c.id !== id));
    return true;
  }

  const success = await deleteFromSupabase('customers', id);
  
  if (success) {
    const currentList = customersCache || loadCustomersLocally() || [];
    customersCache = currentList.filter(c => c.id !== id);
    cacheTimestamp = Date.now();
    saveCustomersLocally(customersCache);

    emitEvent(EVENTS.CUSTOMERS_UPDATED, null);
  }
  
  return success;
};

// Find or create customer
export const findOrCreateCustomerCloud = async (name: string, phone?: string): Promise<Customer | null> => {
  const normalizedName = name.trim();
  const normalizedPhone = phone?.trim();
  const customers = await loadCustomersCloud();
  
  let customer = customers.find(c => 
    c.name.trim().toLowerCase() === normalizedName.toLowerCase() || 
    (normalizedPhone && c.phone === normalizedPhone)
  );

  // ✅ إذا كان العميل موجوداً وتم تمرير رقم هاتف جديد/مفقود: حدّث الهاتف حتى لا يُطلب مرة أخرى
  if (customer && normalizedPhone) {
    const currentPhone = (customer.phone || '').trim();
    if (!currentPhone || currentPhone !== normalizedPhone) {
      await updateCustomerCloud(customer.id, { phone: normalizedPhone });
      customer = { ...customer, phone: normalizedPhone };
    }
  }
  
  if (!customer) {
    customer = await addCustomerCloud({ name: normalizedName, phone: normalizedPhone || '' });
  }
  
  return customer;
};

/**
 * ✅ إعادة احتساب أرقام العميل من الفواتير النشطة (مصدر حقيقة واحد).
 * البارامترات القديمة تُتجاهل ويُحتفظ بها فقط لتوافق النداءات الحالية.
 */
export const updateCustomerStatsCloud = async (
  customerId: string,
  _legacyAmount?: number,
  _legacyIsDebt?: boolean
): Promise<void> => {
  if (!customerId) return;

  // نداءات قديمة كانت تمرّر الاسم بدل المعرّف — نحوّلها لمعرّف حقيقي
  let resolvedId = customerId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(customerId)) {
    const customers = await loadCustomersCloud();
    const match = customers.find(
      c => c.name.trim().toLowerCase() === customerId.trim().toLowerCase()
    );
    if (!match) return;
    resolvedId = match.id;
  }

  const { data, error, count } = await supabase
    .from('invoices')
    .select('total, debt_remaining, payment_type, status, created_at', { count: 'exact' })
    .eq('customer_id', resolvedId);

  if (error || !completeCustomerRows({ data, count })) {
    console.warn('[updateCustomerStatsCloud] failed to recompute:', error);
    return;
  }

  const active = (data || []).filter(
    inv => inv.status !== 'refunded' && inv.status !== 'cancelled'
  );

  // F-02: 8 decimals. The open debt is the SAME formula as the server's recalc_customer_open_debt — the remaining
  // amount of the customer's debts that are not paid, written off or cancelled, matched by customer id (or, for an old
  // debt without an id, by the exact name). The previous client formula counted written-off debts and matched names with
  // ilike, then overwrote the server's correct figure.
  // lazy: money-engine registers window listeners at load; this module is also loaded where they are not wanted
  const { round8 } = await import('../money-engine');
  const totalPurchases = round8(active.reduce((s, inv) => s + (Number(inv.total) || 0), 0));

  let openDebt: number | null = null;
  try {
    const customers = await loadCustomersCloud();
    const cname = customers.find(c => c.id === resolvedId)?.name ?? null;
    const closed = '("fully_paid","written_off","cancelled")';
    const [byId, byName] = await Promise.all([
      supabase.from('debts').select('remaining_debt', { count: 'exact' }).eq('customer_id', resolvedId).not('status', 'in', closed),
      cname
        ? supabase.from('debts').select('remaining_debt', { count: 'exact' }).is('customer_id', null).eq('customer_name', cname).not('status', 'in', closed)
        : Promise.resolve({ data: [] as { remaining_debt: number | null }[], count: 0, error: null }),
    ]);
    if (byId.error || byName.error) throw byId.error || byName.error;
    if (!completeCustomerRows(byId) || !completeCustomerRows(byName)) throw new Error('Incomplete debt response');
    openDebt = [...(byId.data || []), ...(byName.data || [])]
      .reduce((s, d) => s + Math.max(0, Number(d.remaining_debt) || 0), 0);
  } catch (err) {
    // Without the server figure, keep the stored total untouched rather than writing a wrong one.
    console.warn('[updateCustomerStatsCloud] debts query failed; total debt left unchanged:', err);
  }

  const lastPurchase = active
    .map(inv => inv.created_at)
    .filter(Boolean)
    .sort()
    .pop();

  await updateCustomerCloud(resolvedId, {
    totalPurchases,
    ...(openDebt !== null ? { totalDebt: round8(openDebt) } : {}),
    invoiceCount: active.length,
    ...(lastPurchase ? { lastPurchase } : {}),
  });
};

/** ربط الفاتورة بسجل العميل ثم إعادة احتساب أرقامه */
export const linkInvoiceToCustomerCloud = async (
  invoiceNumber: string,
  customerId: string
): Promise<void> => {
  const userId = getCurrentUserId();
  if (!userId || !invoiceNumber || !customerId) return;
  try {
    await supabase
      .from('invoices')
      .update({ customer_id: customerId })
      .eq('invoice_number', invoiceNumber);
    const { invalidateInvoicesCache } = await import('./invoices-cloud');
    invalidateInvoicesCache();
  } catch (e) {
    console.warn('[linkInvoiceToCustomerCloud] failed:', e);
  }
  await updateCustomerStatsCloud(customerId);
};

// Get customers stats — محسوبة من الفواتير النشطة
export const getCustomersStatsCloud = async () => {
  const customers = await loadCustomersCloud();
  const { loadCustomersStatsMap, getCustomerStatsFrom } = await import('./customer-stats');

  let statsMap: Awaited<ReturnType<typeof loadCustomersStatsMap>> | null = null;
  try {
    statsMap = await loadCustomersStatsMap();
  } catch {
    statsMap = null;
  }

  const rows = customers.map(c =>
    statsMap
      ? getCustomerStatsFrom(statsMap, { id: c.id, name: c.name })
      : { invoiceCount: c.invoiceCount, totalPurchases: c.totalPurchases, totalDebt: c.totalDebt }
  );

  return {
    total: customers.length,
    withDebt: rows.filter(r => r.totalDebt > 0).length,
    totalDebt: rows.reduce((sum, r) => sum + r.totalDebt, 0),
    totalPurchases: rows.reduce((sum, r) => sum + r.totalPurchases, 0),
  };
};

function mergeSyncQueueCustomers(customers: Customer[]): Customer[] {
  try {
    const pending = getPendingOperations();
    const queueCustomers: Customer[] = [];
    for (const op of pending) {
      if (op.type === 'customer_create') {
        const data = (op.data || {}) as { id?: string; name?: string; phone?: string; email?: string; address?: string; total_purchases?: number | string; total_debt?: number | string; invoice_count?: number | string; last_purchase?: string; cashier_id?: string };
        const nowIso = op.timestamp || op.createdAt || new Date().toISOString();
        queueCustomers.push({
          id: data.id || op.id,
          name: data.name || '',
          phone: data.phone || '',
          email: data.email || undefined,
          address: data.address || undefined,
          totalPurchases: Number(data.total_purchases) || 0,
          totalDebt: Number(data.total_debt) || 0,
          invoiceCount: Number(data.invoice_count) || 0,
          lastPurchase: data.last_purchase || '',
          createdAt: nowIso,
          updatedAt: nowIso,
          cashierId: data.cashier_id || undefined,
        });
      }
    }
    const existingNames = new Set(customers.map(c => c.name.toLowerCase().trim()));
    const existingIds = new Set(customers.map(c => c.id));
    const uniqueQueue = queueCustomers.filter(qc => !existingIds.has(qc.id) && !existingNames.has(qc.name.toLowerCase().trim()));
    return [...uniqueQueue, ...customers];
  } catch {
    return customers;
  }
}


// PostgREST may return a successful but capped page. Never overwrite totals from it.
export function completeCustomerRows(result: {data: unknown[] | null; count: number | null}): boolean {
  return result.count != null && result.data?.length === result.count;
}
