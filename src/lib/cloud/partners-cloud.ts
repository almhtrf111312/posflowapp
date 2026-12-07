import { isLocalDataMode, raceNetwork, NETWORK_TIMED_OUT } from '@/hooks/use-network-status';
import { assertCurrencyUsable } from '../money-engine';
import { capitalWithdrawalRate, capitalUsdFromForeign, type CapitalHistoryLike } from '../partner-fx';
import { round8 } from '../utils';
import { partnerCreateFields } from '../atomic-fields';
// Cloud Partners Store - Supabase-backed partners management
import { 
  fetchFromSupabase, 
  getCurrentUserId,
  isCashierUser
} from '../supabase-store';
import { emitEvent, EVENTS } from '../events';
import { addToQueueIfNotExists, addToQueue, getPendingOperations } from '../sync-queue';
import { toast } from '@/lib/sonner-bridge';
import { supabase } from '@/integrations/supabase/client';
const sb = supabase;

export interface CategoryShare {
  categoryId: string;
  categoryName: string;
  percentage: number;
  enabled: boolean;
}

export interface Withdrawal {
  id: string;
  amount: number;
  type: 'profit' | 'capital';
  date: string;
  notes?: string;
}

export interface CapitalTransaction {
  id: string;
  amount: number;
  type: 'deposit' | 'withdrawal';
  date: string;
  notes?: string;
}

export interface PendingProfitDetail {
  invoiceId: string;
  amount: number;
  customerName: string;
  createdAt: string;
}

export interface ProfitRecord {
  id: string;
  invoiceId: string;
  amount: number;
  category: string;
  isDebt: boolean;
  createdAt: string;
}

export interface ExpenseRecord {
  expenseId: string;
  type: string;
  amount: number;
  date: string;
  notes?: string;
  createdAt: string;
}

export interface CloudPartner {
  id: string;
  user_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  initial_capital: number;
  current_capital: number;
  share_percentage: number;
  expense_share_percentage: number | null;
  access_all: boolean;
  category_shares: CategoryShare[];
  total_profit_earned: number;
  total_withdrawn: number;
  current_balance: number;
  pending_profit: number;
  confirmed_profit: number;
  pending_profit_details: PendingProfitDetail[];
  profit_history: ProfitRecord[];
  expense_history: ExpenseRecord[];
  capital_history: CapitalTransaction[];
  withdrawal_history: Withdrawal[];
  joined_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface Partner {
  id: string;
  name: string;
  phone: string;
  email?: string;
  sharePercentage: number;
  expenseSharePercentage?: number;
  categoryShares: CategoryShare[];
  accessAll: boolean;
  sharesExpenses: boolean;
  initialCapital: number;
  currentCapital: number;
  capitalWithdrawals: Withdrawal[];
  capitalHistory: CapitalTransaction[];
  confirmedProfit: number;
  pendingProfit: number;
  pendingProfitDetails: PendingProfitDetail[];
  currentBalance: number;
  totalWithdrawn: number;
  totalExpensesPaid: number;
  totalProfitEarned: number;
  profitHistory: ProfitRecord[];
  withdrawalHistory: Withdrawal[];
  expenseHistory: ExpenseRecord[];
  joinedDate: string;
}

// Transform cloud to legacy
function toPartner(cloud: CloudPartner): Partner {
  return {
    id: cloud.id,
    name: cloud.name,
    phone: cloud.phone || '',
    email: cloud.email || undefined,
    sharePercentage: Number(cloud.share_percentage) || 0,
    expenseSharePercentage: cloud.expense_share_percentage ? Number(cloud.expense_share_percentage) : undefined,
    categoryShares: cloud.category_shares || [],
    accessAll: cloud.access_all,
    sharesExpenses: true,
    initialCapital: Number(cloud.initial_capital) || 0,
    currentCapital: Number(cloud.current_capital) || 0,
    capitalWithdrawals: cloud.withdrawal_history?.filter(w => w.type === 'capital') || [],
    capitalHistory: cloud.capital_history || [],
    confirmedProfit: Number(cloud.confirmed_profit) || 0,
    pendingProfit: Number(cloud.pending_profit) || 0,
    pendingProfitDetails: cloud.pending_profit_details || [],
    currentBalance: Number(cloud.current_balance) || 0,
    totalWithdrawn: Number(cloud.total_withdrawn) || 0,
    totalExpensesPaid: 0,
    totalProfitEarned: Number(cloud.total_profit_earned) || 0,
    profitHistory: cloud.profit_history || [],
    withdrawalHistory: cloud.withdrawal_history || [],
    expenseHistory: cloud.expense_history || [],
    joinedDate: cloud.joined_date || cloud.created_at,
  };
}

// Transform legacy to cloud updates
function toCloudPartner(partner: Partial<Partner>): Record<string, unknown> {
  const cloud: Record<string, unknown> = {};
  
  if (partner.name !== undefined) cloud.name = partner.name;
  if (partner.phone !== undefined) cloud.phone = partner.phone || null;
  if (partner.email !== undefined) cloud.email = partner.email || null;
  if (partner.sharePercentage !== undefined) cloud.share_percentage = partner.sharePercentage;
  if (partner.expenseSharePercentage !== undefined) cloud.expense_share_percentage = partner.expenseSharePercentage;
  if (partner.categoryShares !== undefined) cloud.category_shares = partner.categoryShares;
  if (partner.accessAll !== undefined) cloud.access_all = partner.accessAll;
  if (partner.initialCapital !== undefined) cloud.initial_capital = partner.initialCapital;
  if (partner.currentCapital !== undefined) cloud.current_capital = partner.currentCapital;
  if (partner.confirmedProfit !== undefined) cloud.confirmed_profit = partner.confirmedProfit;
  if (partner.pendingProfit !== undefined) cloud.pending_profit = partner.pendingProfit;
  if (partner.pendingProfitDetails !== undefined) cloud.pending_profit_details = partner.pendingProfitDetails;
  if (partner.currentBalance !== undefined) cloud.current_balance = partner.currentBalance;
  if (partner.totalWithdrawn !== undefined) cloud.total_withdrawn = partner.totalWithdrawn;
  if (partner.totalProfitEarned !== undefined) cloud.total_profit_earned = partner.totalProfitEarned;
  if (partner.profitHistory !== undefined) cloud.profit_history = partner.profitHistory;
  if (partner.withdrawalHistory !== undefined) cloud.withdrawal_history = partner.withdrawalHistory;
  if (partner.expenseHistory !== undefined) cloud.expense_history = partner.expenseHistory;
  if (partner.capitalHistory !== undefined) cloud.capital_history = partner.capitalHistory;
  if (partner.joinedDate !== undefined) cloud.joined_date = partner.joinedDate;
  
  return cloud;
}

// Local storage cache helpers
const LOCAL_CACHE_KEY = 'posflow_partners_cache';

const savePartnersLocally = (partners: Partner[]) => {
  try {
    // الكاش المحلي فقط يحتفظ بآخر 90 يوماً من السجلات (السجل الكامل في partner_ledger_entries)
    const cutoff = Date.now() - 90 * 86400000;
    const recent = (arr: unknown) => Array.isArray(arr) ? arr.filter((x) => { const t = Date.parse(String((x as { createdAt?: string; date?: string })?.createdAt ?? (x as { date?: string })?.date ?? '')); return Number.isNaN(t) || t >= cutoff; }) : arr;
    const slim = partners.map((p) => { const q = { ...(p as unknown as Record<string, unknown>) }; for (const k of ['profitHistory', 'expenseHistory', 'withdrawalHistory']) if (k in q) q[k] = recent(q[k]); return q; });
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(slim));
  } catch { /* ignore */ }
};

export const loadPartnersLocally = (): Partner[] | null => {
  try {
    const data = localStorage.getItem(LOCAL_CACHE_KEY);
    return data ? JSON.parse(data) : null;
  } catch { return null; }
};

// Cache
let partnersCache: Partner[] | null = null;
let cacheTimestamp = 0;
const CACHE_TTL = 30000;

// Background refresh control
let bgPartnersRefreshing = false;
const refreshPartnersInBackground = async () => {
  if (bgPartnersRefreshing || isLocalDataMode()) return;
  if (await isCashierUser()) return;
  bgPartnersRefreshing = true;
  try {
    const cloudPartners = await fetchFromSupabase<CloudPartner>('partners', {
      column: 'created_at',
      ascending: true,
    });
    partnersCache = cloudPartners.map(toPartner);
    cacheTimestamp = Date.now();
    savePartnersLocally(partnersCache);
    emitEvent(EVENTS.PARTNERS_UPDATED, null);
  } catch (e) {
    console.warn('[partners-cloud] background refresh failed:', e);
  } finally {
    bgPartnersRefreshing = false;
  }
};

// Load partners — local-first
const loadPartnersCloudBase = async (): Promise<Partner[]> => {
  if (await isCashierUser()) return [];
  const userId = getCurrentUserId();
  if (!userId) {
    const local = loadPartnersLocally();
    return local || [];
  }

  if (partnersCache && Date.now() - cacheTimestamp < CACHE_TTL) {
    return partnersCache;
  }

  const local = loadPartnersLocally();
  if (local) {
    partnersCache = local;
    cacheTimestamp = Date.now();
    if (!isLocalDataMode()) refreshPartnersInBackground();
    return local;
  }

  if (isLocalDataMode()) return [];

  const cloudPartners = await fetchFromSupabase<CloudPartner>('partners', {
    column: 'created_at',
    ascending: true,
  });

  partnersCache = cloudPartners.map(toPartner);
  cacheTimestamp = Date.now();
  savePartnersLocally(partnersCache);

  return partnersCache;
};

/**
 * Fresh copy of the partners straight from the cloud (used when the Partners screen opens).
 * Throws on failure so the caller keeps showing its current data instead of an empty list.
 */
export const refreshPartnersFromCloud = async (): Promise<Partner[]> => {
  if (await isCashierUser()) return [];
  if (isLocalDataMode()) return withPendingPartners(loadPartnersLocally() || []);
  // Weak network: give up after 6 s (the caller keeps showing its current data, as on any failure).
  const cloudPartners = await raceNetwork(fetchFromSupabase<CloudPartner>('partners', {
    column: 'created_at',
    ascending: true,
  }), 6000);
  if (cloudPartners === NETWORK_TIMED_OUT) throw new Error('الخادم لا يستجيب');
  partnersCache = cloudPartners.map(toPartner);
  cacheTimestamp = Date.now();
  savePartnersLocally(partnersCache);
  return withPendingPartners(partnersCache);
};

// ---- Partners added without a connection (owner 2026-12-06) ----
// Queued as 'partner_create' with a client id (replay upserts by id). They show in the list until the server has them.
function withPendingPartners(list: Partner[]): Partner[] {
  try {
    const ids = new Set(list.map(p => p.id));
    const extra: Partner[] = [];
    for (const op of getPendingOperations()) {
      if (op.type !== 'partner_create' || !op.data?.id || ids.has(String(op.data.id))) continue;
      ids.add(String(op.data.id));
      extra.push(toPartner({ ...(op.data as unknown as CloudPartner), created_at: op.timestamp, updated_at: op.timestamp }));
    }
    return extra.length ? [...list, ...extra] : list;
  } catch { return list; }
}

export const loadPartnersCloud = async (): Promise<Partner[]> => withPendingPartners(await loadPartnersCloudBase());

type ShareCandidate = Pick<Partner, 'accessAll' | 'sharePercentage' | 'expenseSharePercentage' | 'categoryShares'>;
/**
 * The server's share rules (validate_partner_shares, D-07/D-09) repeated on the device for a partner added offline, so a
 * queued partner is not refused later: whole percentages; general partners' shares <= 100; expense shares <= 100 within
 * the general pool and within the category pool; each category's partners <= 100. Returns the refusal, or null.
 */
export function checkPartnerSharesLocally(existing: ShareCandidate[], p: ShareCandidate): string | null {
  const whole = (n: unknown) => Number.isInteger(Number(n || 0));
  if (!whole(p.sharePercentage) || !whole(p.expenseSharePercentage) || (p.categoryShares || []).some(c => !whole(c.percentage))) {
    return 'نسب الشركاء يجب أن تكون أعداداً صحيحة بدون فواصل';
  }
  if (Number(p.expenseSharePercentage || 0) < 0) return 'نسبة مشاركة المصاريف للشريك لا يمكن أن تكون سالبة';
  const pool = existing.filter(e => !!e.accessAll === !!p.accessAll);
  const expTotal = pool.reduce((s, e) => s + Number(e.expenseSharePercentage || 0), 0) + Number(p.expenseSharePercentage || 0);
  if (expTotal > 100) return p.accessAll ? `إجمالي مصاريف الشركاء العامين يتجاوز 100% (الإجمالي: ${expTotal}%)` : `إجمالي مصاريف شركاء الصنف يتجاوز 100% (الإجمالي: ${expTotal}%)`;
  if (p.accessAll) {
    if (Number(p.sharePercentage || 0) < 0) return 'نسبة الشريك لا يمكن أن تكون سالبة';
    const total = pool.reduce((s, e) => s + Number(e.sharePercentage || 0), 0) + Number(p.sharePercentage || 0);
    if (total > 100) return `إجمالي نسب الشركاء العامين يتجاوز 100% (الإجمالي: ${total}%)`;
    return null;
  }
  const enabled = (list: CategoryShare[] = []) => list.filter(c => c.enabled && String(c.categoryName || '').trim() && Number(c.percentage || 0) > 0);
  if ((p.categoryShares || []).some(c => c.enabled && Number(c.percentage || 0) < 0)) return 'نسبة الشريك في الفئة لا يمكن أن تكون سالبة';
  const mine = new Map<string, number>();
  for (const c of enabled(p.categoryShares)) mine.set(c.categoryName.trim(), (mine.get(c.categoryName.trim()) || 0) + Number(c.percentage));
  for (const [cat, pct] of mine) {
    const other = pool.reduce((s, e) => s + enabled(e.categoryShares).filter(c => c.categoryName.trim() === cat).reduce((a, c) => a + Number(c.percentage), 0), 0);
    if (other + pct > 100) return `إجمالي نسب الشركاء للفئة "${cat}" يتجاوز 100% (الإجمالي: ${other + pct}%)`;
  }
  return null;
}

export const invalidatePartnersCache = () => {
  partnersCache = null;
  cacheTimestamp = 0;
};

/** W-6 (migration 20261207080000): create or edit one partner through partner_save_atomic (store owner/boss only; money
 *  fields only at creation, a changed money value on an edit is refused). Throws the server error. */
const savePartnerRpc = async (id: string, fields: Record<string, unknown>): Promise<{ created: boolean }> => {
  const { data, error } = await sb.rpc('partner_save_atomic' as never, { _partner_id: id, _fields: fields } as never);
  if (error) throw error;
  return { created: Boolean((data as { created?: boolean } | null)?.created) };
};

// Save partners (setup wizard): each one is created (or, on a repeat, edited) through partner_save_atomic.
export const savePartnersCloud = async (partners: Partner[]): Promise<void> => {
  for (const partner of partners) {
    try {
      await savePartnerRpc(partner.id, partnerCreateFields(toCloudPartner(partner)));
    } catch (err) {
      console.error('[PartnersCloud] savePartnersCloud failed for', partner.name, err);
      toast.error(`تعذر حفظ الشريك ${partner.name}: ${(err as { message?: string })?.message || ''}`);
    }
  }
  invalidatePartnersCache();
  emitEvent(EVENTS.PARTNERS_UPDATED, null);
};

// Get partner by ID
export const getPartnerByIdCloud = async (id: string): Promise<Partner | null> => {
  const partners = await loadPartnersCloud();
  return partners.find(p => p.id === id) || null;
};

// Add partner
export const addPartnerCloud = async (
  partnerData: Omit<Partner, 'id' | 'capitalWithdrawals' | 'capitalHistory' | 'pendingProfitDetails' | 'profitHistory' | 'withdrawalHistory' | 'expenseHistory'>
): Promise<Partner | null> => {
  const cleanName = (partnerData.name || '').trim();
  if (!cleanName) return null;

  // 🔒 التحقق السحابي لمنع تكرار اسم الشريك
  // Weak network: the device list (with partners still in the queue) answers; the cloud list is awaited at most 3 s.
  const listed = await raceNetwork(loadPartnersCloud(), 3000);
  const existingPartners = listed === NETWORK_TIMED_OUT ? withPendingPartners(loadPartnersLocally() || partnersCache || []) : listed;
  const isDuplicate = existingPartners.some(
    p => p.name.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (isDuplicate) {
    console.warn('[PartnersCloud] Duplicate partner name rejected:', cleanName);
    return null;
  }

  // One client id for the online insert and the queued replay: a late insert and its replay never make two partners.
  const id = crypto.randomUUID();
  const row = {
    id,
    name: partnerData.name,
    phone: partnerData.phone || null,
    email: partnerData.email || null,
    share_percentage: partnerData.sharePercentage,
    expense_share_percentage: partnerData.expenseSharePercentage || null,
    category_shares: partnerData.categoryShares || [],
    access_all: partnerData.accessAll,
    initial_capital: partnerData.initialCapital || 0,
    current_capital: partnerData.currentCapital || 0,
    confirmed_profit: partnerData.confirmedProfit || 0,
    pending_profit: partnerData.pendingProfit || 0,
    pending_profit_details: [],
    current_balance: partnerData.currentBalance || 0,
    total_withdrawn: partnerData.totalWithdrawn || 0,
    total_profit_earned: partnerData.totalProfitEarned || 0,
    profit_history: [],
    expense_history: [],
    capital_history: [],
    withdrawal_history: [],
    joined_date: partnerData.joinedDate || new Date().toISOString().split('T')[0],
  };

  // Offline / server not answering: only a partner WITHOUT starting capital (capital deposits are online-only, F-23),
  // and only when the share rules pass on the device (the server repeats them on replay).
  const saveOnDevice = (): Partner | null => {
    if (Number(row.initial_capital) > 0 || Number(row.current_capital) > 0) {
      toast.error('إضافة شريك برأس مال تحتاج اتصالاً بالإنترنت');
      return null;
    }
    const refusal = checkPartnerSharesLocally(existingPartners, partnerData);
    if (refusal) { toast.error(refusal); return null; }
    addToQueue('partner_create', row as unknown as Record<string, unknown>, 10);
    const nowIso = new Date().toISOString();
    const partner = toPartner({ ...(row as unknown as CloudPartner), user_id: '', created_at: nowIso, updated_at: nowIso });
    partnersCache = [...(loadPartnersLocally() || partnersCache || []).filter(x => x.id !== id), partner];
    cacheTimestamp = Date.now();
    savePartnersLocally(partnersCache);
    emitEvent(EVENTS.PARTNERS_UPDATED, null);
    return partner;
  };
  if (isLocalDataMode()) return saveOnDevice();

  // W-6 (migration 20261207080000): created by partner_save_atomic (same client id; a late call and its replay are the
  // same partner). Only the starting capital is sent; every other money field starts at 0 on the server.
  let savedOrTimeout: { created: boolean } | typeof NETWORK_TIMED_OUT;
  try {
    savedOrTimeout = await raceNetwork(savePartnerRpc(id, partnerCreateFields(row as unknown as Record<string, unknown>)), 8000);
  } catch (err) {
    console.error('[PartnersCloud] partner_save_atomic failed:', err);
    toast.error((err as { message?: string })?.message || 'تعذر إضافة الشريك');
    return null;
  }
  if (savedOrTimeout === NETWORK_TIMED_OUT) return saveOnDevice();

  invalidatePartnersCache();
  emitEvent(EVENTS.PARTNERS_UPDATED, null);
  const nowIso = new Date().toISOString();
  return toPartner({ ...(row as unknown as CloudPartner), user_id: '', created_at: nowIso, updated_at: nowIso });
};

// Update partner
export const updatePartnerCloud = async (
  id: string, 
  updates: Partial<Partner>
): Promise<boolean> => {
  // W-6 (migration 20261207080000): edited through partner_save_atomic; a changed money value is refused by the server
  // (money moves through the deposit/withdrawal/profit functions).
  let success = false;
  try {
    await savePartnerRpc(id, toCloudPartner(updates));
    success = true;
  } catch (err) {
    console.error('[PartnersCloud] partner edit refused:', err);
  }

  if (success) {
    invalidatePartnersCache();
    emitEvent(EVENTS.PARTNERS_UPDATED, null);
  }
  
  return success;
};

// Delete partner
export const deletePartnerCloud = async (id: string): Promise<boolean> => {
  // W-6 (migration 20261207080000): partner_delete_atomic refuses a partner with capital, profit balance or pending
  // profit (D-41); a second call is a no-op.
  let success = false;
  try {
    const { error } = await sb.rpc('partner_delete_atomic' as never, { _partner_id: id } as never);
    if (error) throw error;
    success = true;
  } catch (err) {
    console.error('[PartnersCloud] partner delete refused:', err);
  }

  if (success) {
    invalidatePartnersCache();
    emitEvent(EVENTS.PARTNERS_UPDATED, null);
  }
  
  return success;
};

// Add capital
export const addCapitalCloud = async (
  partnerId: string,
  amount: number,
  notes?: string
): Promise<boolean> => {
  const partner = await getPartnerByIdCloud(partnerId);
  if (!partner || amount <= 0) return false;
  
  const roundedAmount = round8(amount);
  
  const transaction: CapitalTransaction = {
    id: Date.now().toString(),
    amount: roundedAmount,
    type: 'deposit',
    date: new Date().toISOString(),
    notes: notes || 'إضافة رأس مال',
  };
  
  return updatePartnerCloud(partnerId, {
    initialCapital: round8(partner.initialCapital + roundedAmount),
    currentCapital: round8(partner.currentCapital + roundedAmount),
    capitalHistory: [...partner.capitalHistory, transaction],
  });
};

const PARTNER_OFFLINE_MSG = 'إيداع مبالغ الشركاء يتطلب اتصالاً بالخادم ولا يُنفَّذ أوفلاين (السحب يُحفظ في الطابور). لم يتم أي تعديل.';

/** تحقق من تطابق المبلغ الأصلي مع المعادل بالدولار × سعر الصرف قبل إرسال أي طلب للخادم */
const assertFxConsistent = (amountUsd: number, originalAmount: number, rate: number, label: string) => {
  if (!(amountUsd > 0)) throw new Error(`المبلغ بالدولار غير صالح (${label})`);
  if (!(rate > 0)) throw new Error(`سعر الصرف غير صالح (${label})`);
  const expected = Math.round(amountUsd * rate * 100) / 100;
  if (Math.abs(originalAmount - expected) > Math.max(0.05, expected * 0.01)) {
    throw new Error(`تعارض في تحويل العملة (${label}): المبلغ الأصلي ${originalAmount} لا يطابق ${amountUsd} × ${rate} = ${expected}`);
  }
};

const resolveActiveShiftIdForPartner = async (): Promise<string | null> => {
  try {
    const { getCashDrawerId, getCachedGeneralDrawerId } = await import('../cashbox-store');
    // Partner capital/balance is an owner-level cash movement, so it must always land in a drawer.
    // Use the open shift when there is one; otherwise ALWAYS fall back to the general drawer — even when a
    // shift is required for sales (getCashDrawerId returns null then). This keeps owner capital tied to the
    // store's cash instead of being recorded only against the partner (otherwise the general drawer would
    // not reflect it). The sales "require a shift" rule is unaffected: it uses getCashDrawerId directly.
    const drawerId = getCashDrawerId() || getCachedGeneralDrawerId();
    return drawerId && drawerId.length >= 32 ? drawerId : null;
  } catch {
    return null;
  }
};

/**
 * ✅ إضافة رأس مال/رصيد لشريك — التنفيذ الذري الوحيد عبر partner_deposit_atomic
 * الخادم يسجل حركة الصندوق ويحدّث expected_balance داخل نفس المعاملة، لذا لا تُكتب حركة صندوق من الواجهة.
 * أي رفض من الخادم يُرمى بخطأ حقيقي ولا تُعدَّل الحالة المحلية.
 */
export const addCapitalWithCashboxCloud = async (
  partnerId: string,
  partnerName: string,
  amountUsd: number,
  notes?: string,
  depositTarget: 'capital' | 'balance' = 'capital',
  currency: string = 'USD',
  originalAmount?: number,
  exchangeRate?: number
): Promise<boolean> => {
  const roundedUsd = round8(amountUsd);
  const origAmt = originalAmount !== undefined ? Math.round(originalAmount * 100) / 100 : roundedUsd;
  const rate = exchangeRate || (currency !== 'USD' && roundedUsd > 0 ? round8(origAmt / roundedUsd) : 1.0);
  assertFxConsistent(roundedUsd, origAmt, rate, 'الإيداع');

  assertCurrencyUsable(currency); // F-05: refuse a currency that is not set up instead of converting at rate 1
  if (isLocalDataMode()) throw new Error(PARTNER_OFFLINE_MSG);

  const shiftId = await resolveActiveShiftIdForPartner();
  const { data, error } = await sb.rpc('partner_deposit_atomic', {
    _partner_id: partnerId,
    _amount_usd: roundedUsd,
    _deposit_target: depositTarget,
    _notes: notes || null,
    _shift_id: shiftId,
    _currency: currency,
    _original_amount: origAmt,
    _exchange_rate: rate,
  });
  if (error) {
    void import('../sync-history').then(m => m.logDirectSync(`direct-pdep-${partnerId}-${Date.now()}`, 'partner_deposit', 'إيداع شريك', false, error.message, undefined, 'system'));
    throw new Error(error.message || 'فشل إيداع مبلغ الشريك');
  }
  void import('../sync-history').then(m => m.logDirectSync(`direct-pdep-${partnerId}-${Date.now()}`, 'partner_deposit', `إيداع شريك ${origAmt} ${currency}`, true, undefined, undefined, 'system'));
  const result = (data || {}) as { success?: boolean; error?: string; message?: string };
  if (!result.success) throw new Error(result.error || result.message || 'رفض الخادم عملية الإيداع');

  // تحديث الحالة المحلية بعد تأكيد الخادم فقط
  const partner = await getPartnerByIdCloud(partnerId);
  if (depositTarget === 'capital') {
    const { loadCapitalState, saveCapitalState } = await import('../capital-store');
    const state = loadCapitalState();
    state.currentCapital += roundedUsd;
    state.totalInvestments += roundedUsd;
    state.lastUpdated = new Date().toISOString();
    state.transactions.unshift({
      id: Date.now().toString(),
      type: 'partner_investment',
      amount: roundedUsd,
      partnerId,
      partnerName,
      description: notes || `إيداع رأس مال من ${partnerName}`,
      previousBalance: state.currentCapital - roundedUsd,
      newBalance: state.currentCapital,
      createdAt: new Date().toISOString(),
      createdBy: 'system',
    });
    saveCapitalState(state);
    emitEvent(EVENTS.CAPITAL_UPDATED, state);
  }

  if (partner) {
    const capRecord: CapitalTransaction = {
      id: Date.now().toString(),
      amount: roundedUsd,
      type: 'deposit',
      date: new Date().toISOString(),
      notes: notes || (depositTarget === 'balance' ? 'إيداع رصيد للشريك' : 'إيداع رأس مال'),
    };
    if (depositTarget === 'balance') {
      partner.currentBalance = round8(partner.currentBalance + roundedUsd);
    } else {
      partner.initialCapital = round8(partner.initialCapital + roundedUsd);
      partner.currentCapital = round8(partner.currentCapital + roundedUsd);
    }
    partner.capitalHistory = [...(partner.capitalHistory || []), capRecord];
    if (partnersCache) {
      const idx = partnersCache.findIndex(p => p.id === partnerId);
      if (idx !== -1) partnersCache[idx] = partner;
      savePartnersLocally(partnersCache);
    }
    emitEvent(EVENTS.PARTNERS_UPDATED, partnersCache);
  }

  // الصندوق المحلي فقط (حركة الصندوق السحابية سجلتها الدالة الذرية)
  const { updateCashboxBalance } = await import('../cashbox-store');
  updateCashboxBalance(origAmt, 'deposit', currency);

  invalidatePartnersCache();
  return true;
};

type PartnerWithdrawalType = 'profit' | 'capital' | 'auto';

export interface PartnerAutoWithdrawalResult {
  success: boolean;
  alreadyProcessed: boolean;
  profitDeducted: number;
  capitalDeducted: number;
  newBalance: number;
  newCapital: number;
  operationId: string | null;
  /** true when saved offline and waiting in the sync queue (applied locally, not yet on the server) */
  queued?: boolean;
}

const generateWithdrawalOperationId = (partnerId: string): string => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `pw_${crypto.randomUUID()}`;
    }
  } catch { /* fallback below */ }
  return `pw_${partnerId.slice(0, 8)}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

const applyWithdrawalLocally = async (a: {
  partner: Partner;
  partnerId: string;
  roundedAmount: number;
  profitDeducted: number;
  capitalDeducted: number;
  newBalance: number;
  newCapital: number;
  withdrawalNote: string;
  shiftId: string | null;
  origAmt: number;
  currency: string;
}): Promise<void> => {
  const { partner, partnerId, roundedAmount, profitDeducted, capitalDeducted, newBalance, newCapital, withdrawalNote, shiftId, origAmt, currency } = a;
  const now = new Date().toISOString();
  const newWithdrawals: Withdrawal[] = [];
  if (profitDeducted > 0) {
    newWithdrawals.push({
      id: Date.now().toString(),
      amount: profitDeducted,
      type: 'profit',
      date: now,
      notes: withdrawalNote,
    });
  }
  if (capitalDeducted > 0) {
    newWithdrawals.push({
      id: Date.now().toString() + '_c',
      amount: capitalDeducted,
      type: 'capital',
      date: now,
      notes: withdrawalNote,
    });
    partner.capitalHistory = [...(partner.capitalHistory || []), {
      id: Date.now().toString() + '_cap',
      amount: capitalDeducted,
      type: 'withdrawal',
      date: now,
      notes: withdrawalNote,
    } as CapitalTransaction];
  }

  partner.totalWithdrawn = round8(partner.totalWithdrawn + roundedAmount);
  partner.currentBalance = newBalance;
  partner.currentCapital = newCapital;
  partner.withdrawalHistory = [...(partner.withdrawalHistory || []), ...newWithdrawals];

  if (partnersCache) {
    const idx = partnersCache.findIndex(p => p.id === partnerId);
    if (idx !== -1) partnersCache[idx] = partner;
    savePartnersLocally(partnersCache);
  }
  emitEvent(EVENTS.PARTNERS_UPDATED, partnersCache);

  try {
    const { getActiveShift, updateCashboxBalance } = await import('../cashbox-store');
    if (shiftId && getActiveShift()?.id === shiftId) updateCashboxBalance(origAmt, 'withdrawal', currency);
  } catch (e) {
    console.warn('[executePartnerWithdrawal] local cashbox update failed:', e);
  }

};

const withdrawalNoteFor = (
  partner: Partner,
  withdrawalType: PartnerWithdrawalType | 'auto',
  notes: string | undefined,
  hasOriginalShift: boolean,
): string =>
  (hasOriginalShift ? notes?.trim() || 'سحب شريك' : notes) ||
  (withdrawalType === 'profit'
    ? 'سحب أرباح - ' + partner.name
    : withdrawalType === 'capital'
      ? 'سحب رأس مال - ' + partner.name
      : 'سحب تلقائي - ' + partner.name);

/**
 * بلا اتصال: يُتحقق من الرصيد المحلي، تُطبَّق النتيجة محلياً فوراً، وتُوضع العملية في طابور المزامنة
 * بمعرّف عملية ثابت (partner_withdrawal_atomic يمنع التكرار عبر _operation_id عند إعادة التشغيل).
 */
const queueOfflinePartnerWithdrawal = async (a: {
  partner: Partner;
  partnerId: string;
  withdrawalType: PartnerWithdrawalType | 'auto';
  roundedAmount: number;
  origAmt: number;
  rate: number;
  currency: string;
  notes: string | undefined;
  operationId: string | undefined;
  originalShift: { id: string | null } | undefined;
}): Promise<PartnerAutoWithdrawalResult> => {
  const { partner, partnerId, withdrawalType, roundedAmount, origAmt, rate, currency, notes, operationId, originalShift } = a;
  const balance = Math.max(0, partner.currentBalance || 0);
  const capital = Math.max(0, partner.currentCapital || 0);
  const r2 = round8; // F-02: USD keeps 8 decimals

  const profitDeducted = withdrawalType === 'profit' ? roundedAmount
    : withdrawalType === 'capital' ? 0
    : Math.min(roundedAmount, balance);
  const capitalDeducted = withdrawalType === 'capital' ? roundedAmount
    : withdrawalType === 'profit' ? 0
    : r2(roundedAmount - profitDeducted);
  if (profitDeducted > balance + 0.001) throw new Error('مبلغ السحب يتجاوز رصيد الأرباح المتاح');
  if (capitalDeducted > capital + 0.001) {
    throw new Error(withdrawalType === 'auto'
      ? 'مبلغ السحب يتجاوز الرصيد الإجمالي المتاح (أرباح + رأس مال)'
      : 'مبلغ السحب يتجاوز رأس المال المتاح');
  }

  const opId = operationId?.trim() || generateWithdrawalOperationId(partnerId);
  assertCurrencyUsable(currency); // F-05: refuse a currency that is not set up instead of converting at rate 1
  const shiftId = originalShift ? originalShift.id : await resolveActiveShiftIdForPartner();
  const withdrawalNote = withdrawalNoteFor(partner, withdrawalType, notes, Boolean(originalShift));
  const newBalance = r2(partner.currentBalance - profitDeducted);
  const newCapital = r2(partner.currentCapital - capitalDeducted);

  const queued = addToQueueIfNotExists('partner_withdrawal', {
    operationId: opId,
    partnerId,
    amount: roundedAmount,
    withdrawalType,
    notes: withdrawalNote,
    shiftId,
    currency,
    originalAmount: origAmt,
    exchangeRate: rate,
  }, opId, 10);

  // نفس العملية موجودة في الطابور مسبقاً (إعادة ضغط): لا نكرر الأثر المحلي
  if (queued) {
    await applyWithdrawalLocally({
      partner, partnerId, roundedAmount, profitDeducted, capitalDeducted,
      newBalance, newCapital, withdrawalNote, shiftId, origAmt, currency,
    });
  }
  return {
    success: true,
    alreadyProcessed: !queued,
    profitDeducted,
    capitalDeducted,
    newBalance,
    newCapital,
    operationId: opId,
    queued: true,
  };
};

/**
 * سحب من رصيد الشريك (أرباح أو رأس مال أو تلقائي) — التنفيذ الذري الوحيد عبر partner_withdrawal_atomic.
 * يرمي خطأً حقيقياً عند الرفض، ولا يوجد أي تحديث مباشر لأعمدة الشريك المالية.
 */
const executePartnerWithdrawal = async (
  partner: Partner,
  partnerId: string,
  withdrawalType: PartnerWithdrawalType,
  amount: number,
  notes: string | undefined,
  currency: string,
  originalAmount: number | undefined,
  exchangeRate: number | undefined,
  operationId?: string,
  originalShift?: { id: string | null },
): Promise<PartnerAutoWithdrawalResult> => {
  // D-10: a capital withdrawal in a foreign currency is valued at the ORIGINAL deposit rate (the server does the same)
  let effectiveAmount = amount;
  let effectiveRate = exchangeRate;
  if (withdrawalType === 'capital' && currency !== 'USD' && originalAmount !== undefined) {
    // no capital deposit in this currency -> today's rate sent by the screen (owner 2026-12-06; server: 20261207020000)
    const capitalRate = capitalWithdrawalRate(partner.capitalHistory as unknown as CapitalHistoryLike[], currency, exchangeRate).rate;
    if (capitalRate <= 0) throw new Error('لا يمكن حساب سعر الإيداع الأصلي لرأس مال الشريك');
    effectiveRate = capitalRate;
    effectiveAmount = capitalUsdFromForeign(originalAmount, capitalRate);
  }
  const roundedAmount = round8(effectiveAmount);
  const origAmt = originalAmount !== undefined ? Math.round(originalAmount * 100) / 100 : roundedAmount;
  const rate = effectiveRate || (currency !== 'USD' && roundedAmount > 0 ? round8(origAmt / roundedAmount) : 1.0);
  const label =
    withdrawalType === 'profit'
      ? 'سحب الأرباح'
      : withdrawalType === 'capital'
        ? 'سحب رأس المال'
        : 'السحب التلقائي';
  assertFxConsistent(roundedAmount, origAmt, rate, label);

  if (isLocalDataMode()) {
    return queueOfflinePartnerWithdrawal({
      partner, partnerId, withdrawalType, roundedAmount, origAmt, rate, currency, notes, operationId, originalShift,
    });
  }

  // تحقق من كفاية الرصيد على أحدث نسخة من الخادم قبل الإرسال
  invalidatePartnersCache();
  const live = await getPartnerByIdCloud(partnerId);
  const liveBalance = live?.currentBalance ?? partner.currentBalance;
  const liveCapital = live?.currentCapital ?? partner.currentCapital;
  const available =
    withdrawalType === 'profit'
      ? liveBalance
      : withdrawalType === 'capital'
        ? liveCapital
        : Math.max(0, liveBalance) + Math.max(0, liveCapital);

  if (!originalShift && roundedAmount > available + 0.001) {
    throw new Error(
      withdrawalType === 'profit'
        ? 'مبلغ السحب يتجاوز رصيد الأرباح المتاح'
        : withdrawalType === 'capital'
          ? 'مبلغ السحب يتجاوز رأس المال المتاح'
          : 'مبلغ السحب يتجاوز الرصيد الإجمالي المتاح (أرباح + رأس مال)'
    );
  }

  const withdrawalNote = withdrawalNoteFor(partner, withdrawalType, notes, Boolean(originalShift));
  assertCurrencyUsable(currency); // F-05: refuse a currency that is not set up instead of converting at rate 1
  const shiftId = originalShift ? originalShift.id : await resolveActiveShiftIdForPartner();
  const resolvedOpId = operationId?.trim() || null;

  const { data, error } = await sb.rpc('partner_withdrawal_atomic', {
    _partner_id: partnerId,
    _amount: roundedAmount,
    _withdrawal_type: withdrawalType,
    _notes: withdrawalNote,
    _shift_id: shiftId,
    _currency: currency,
    _original_amount: origAmt,
    _exchange_rate: rate,
    _operation_id: resolvedOpId,
  });
  if (error) {
    void import('../sync-history').then(m => m.logDirectSync(`direct-pwd-${resolvedOpId || Date.now()}`, 'partner_withdrawal', 'سحب شريك', false, error.message, undefined, 'system'));
    throw new Error(error.message || 'فشل السحب من رصيد الشريك');
  }
  void import('../sync-history').then(m => m.logDirectSync(`direct-pwd-${resolvedOpId || Date.now()}`, 'partner_withdrawal', `سحب شريك ${origAmt} ${currency}`, true, undefined, undefined, 'system'));
  const result = (data || {}) as {
    success?: boolean;
    already_processed?: boolean;
    error?: string;
    message?: string;
    profit_deducted?: number;
    capital_deducted?: number;
    new_balance?: number;
    new_capital?: number;
    operation_id?: string | null;
  };
  if (!result.success) throw new Error(result.error || result.message || 'رفض الخادم عملية السحب');

  const alreadyProcessed = Boolean(result.already_processed);
  const profitDeducted = Number(
    result.profit_deducted ?? (withdrawalType === 'profit' ? roundedAmount : 0)
  );
  const capitalDeducted = Number(
    result.capital_deducted ?? (withdrawalType === 'capital' ? roundedAmount : 0)
  );
  const newBalance = Number(
    result.new_balance ?? round8(liveBalance - profitDeducted)
  );
  const newCapital = Number(
    result.new_capital ?? round8(liveCapital - capitalDeducted)
  );

  // تحديث الحالة المحلية بعد تأكيد الخادم فقط (تجنب التكرار إذا كانت العملية منفذة مسبقاً)
  if (!alreadyProcessed) {
    await applyWithdrawalLocally({
      partner, partnerId, roundedAmount, profitDeducted, capitalDeducted,
      newBalance, newCapital, withdrawalNote, shiftId, origAmt, currency,
    });
  }

  return {
    success: true,
    alreadyProcessed,
    profitDeducted,
    capitalDeducted,
    newBalance,
    newCapital,
    operationId: result.operation_id ?? resolvedOpId,
  };
};

// Withdraw profit — يرمي خطأً حقيقياً عند رفض الخادم
export const withdrawProfitCloud = async (
  partnerId: string,
  amount: number,
  notes?: string,
  allowNegative: boolean = false,
  currency: string = 'USD',
  originalAmount?: number,
  exchangeRate?: number,
  operationId?: string
): Promise<boolean> => {
  const partner = await getPartnerByIdCloud(partnerId);
  if (!partner || amount <= 0) return false;
  if (!allowNegative && amount > partner.currentBalance) return false;
  await executePartnerWithdrawal(partner, partnerId, 'profit', amount, notes, currency, originalAmount, exchangeRate, operationId);
  return true;
};

// Withdraw capital — يرمي خطأً حقيقياً عند رفض الخادم
export const withdrawCapitalCloud = async (
  partnerId: string,
  amount: number,
  notes?: string,
  currency: string = 'USD',
  originalAmount?: number,
  exchangeRate?: number,
  operationId?: string
): Promise<boolean> => {
  const partner = await getPartnerByIdCloud(partnerId);
  if (!partner || amount <= 0) return false;
  if (amount > partner.currentCapital) return false;
  await executePartnerWithdrawal(partner, partnerId, 'capital', amount, notes, currency, originalAmount, exchangeRate, operationId);
  return true;
};

/**
 * ✅ سحب تلقائي ذري للشريك — يخصم من الأرباح المتاحة أولاً ثم الباقي من رأس المال
 * في معاملة واحدة وحركة صندوق واحدة عبر partner_withdrawal_atomic مع _withdrawal_type = 'auto' و_operation_id.
 */
export const withdrawAutoCloud = async (
  partnerId: string,
  amount: number,
  notes?: string,
  currency: string = 'USD',
  originalAmount?: number,
  exchangeRate?: number,
  operationId?: string
): Promise<PartnerAutoWithdrawalResult> => {
  const partner = await getPartnerByIdCloud(partnerId);
  if (!partner || amount <= 0) {
    throw new Error('الشريك غير موجود أو مبلغ السحب غير صالح');
  }
  const opId = operationId?.trim() || generateWithdrawalOperationId(partnerId);
  return executePartnerWithdrawal(
    partner,
    partnerId,
    'auto',
    amount,
    notes,
    currency,
    originalAmount,
    exchangeRate,
    opId
  );
};

export const withdrawPartnerFundsWithReceiptCloud = async (
  partnerId: string,
  withdrawalType: PartnerWithdrawalType,
  amount: number,
  notes: string,
  currency: string,
  originalAmount: number,
  exchangeRate: number,
  operationId: string,
  shiftId: string | null,
): Promise<PartnerAutoWithdrawalResult> => {
  const partner = await getPartnerByIdCloud(partnerId);
  if (!partner || amount <= 0) {
    throw new Error('الشريك غير موجود أو مبلغ السحب غير صالح');
  }
  return executePartnerWithdrawal(
    partner, partnerId, withdrawalType, amount, notes, currency, originalAmount, exchangeRate,
    operationId, { id: shiftId },
  );
};

export const getPartnersStatsCloud = async () => {
  const partners = await loadPartnersCloud();
  return {
    count: partners.length,
    totalCapital: partners.reduce((sum, p) => sum + p.currentCapital, 0),
    totalBalance: partners.reduce((sum, p) => sum + p.currentBalance, 0),
    totalWithdrawn: partners.reduce((sum, p) => sum + p.totalWithdrawn, 0),
    totalProfitEarned: partners.reduce((sum, p) => sum + p.totalProfitEarned, 0),
  };
};

// ✅ توزيع الأرباح على الشركاء - النسخة السحابية
export interface CategoryProfit {
  category: string;
  profit: number;
}

export interface ProfitDistribution {
  partnerId: string;
  partnerName: string;
  amount: number;
  percentage: number;
}

export const distributeDetailedProfitCloud = async (
  profits: CategoryProfit[],
  invoiceId: string,
  customerName: string,
  isDebt: boolean,
  invoiceUuid?: string
): Promise<ProfitDistribution[]> => {
  // ✅ المرحلة الأولى: محاولة التوزيع الذري عبر السيرفر مباشرة (يحل Race Condition + Cache Skew)
  if (invoiceUuid) {
    try {
      const { data, error } = await sb.rpc('distribute_invoice_partner_profits_atomic', {
        _invoice_id: invoiceUuid,
      });
      if (!error && (data as { success?: boolean; distributions?: ProfitDistribution[] } | null)?.success) {
        invalidatePartnersCache();
        return ((data as { distributions?: ProfitDistribution[] }).distributions || []) as ProfitDistribution[];
      }
      if (error) {
        console.warn('[distributeDetailedProfitCloud] Server RPC warn:', error.message);
      }
    } catch (err) {
      console.error('[distributeDetailedProfitCloud] Atomic RPC call failed:', err);
    }
    // فاتورة نقطة بيع: الخادم وزّع أرباح الشركاء داخل دالة البيع نفسها وفي المعاملة نفسها.
    // لا توزيع بديل من الواجهة هنا: كان يُعاد التوزيع عند أي خطأ في الاتصال فيتكرر ربح الشريك.
    return [];
  }

  // التوزيع من الواجهة يبقى فقط للفواتير التي لا تمر بدالة البيع في الخادم (مثل خدمات الصيانة)
  const partners = await loadPartnersCloud();
  const allDistributions: ProfitDistribution[] = [];

  if (partners.length === 0 || profits.length === 0) return allDistributions;

  const updatedPartners: Map<string, Partner> = new Map();

  profits.forEach(({ category, profit }) => {
    if (profit <= 0) return;

    let remainingProfit = profit;

    const specializedPartners = partners.filter(partner =>
      !partner.accessAll && partner.categoryShares.some(cs => cs.enabled && cs.categoryName === category)
    );

    specializedPartners.forEach(partner => {
      const categoryShare = partner.categoryShares.find(
        cs => cs.enabled && cs.categoryName === category
      );

      if (categoryShare && categoryShare.percentage > 0) {
        const partnerShare = (profit * categoryShare.percentage) / 100;
        remainingProfit -= partnerShare;

        allDistributions.push({ partnerId: partner.id, partnerName: partner.name, amount: partnerShare, percentage: categoryShare.percentage });

        const updatedPartner = updatedPartners.get(partner.id) || { ...partner };
        const profitRecord: ProfitRecord = { id: Date.now().toString() + partner.id + category, invoiceId, amount: partnerShare, category, isDebt, createdAt: new Date().toISOString() };

        if (isDebt) {
          updatedPartner.pendingProfit += partnerShare;
          updatedPartner.pendingProfitDetails = [...updatedPartner.pendingProfitDetails, { invoiceId, amount: partnerShare, customerName, createdAt: new Date().toISOString() }];
        } else {
          updatedPartner.confirmedProfit += partnerShare;
          updatedPartner.currentBalance += partnerShare;
          updatedPartner.totalProfitEarned += partnerShare;
        }

        updatedPartner.profitHistory = [...updatedPartner.profitHistory, profitRecord];
        updatedPartners.set(partner.id, updatedPartner);
      }
    });

    if (remainingProfit > 0) {
      const fullPartners = partners.filter(partner => partner.accessAll);

      fullPartners.forEach(partner => {
        if (partner.sharePercentage > 0) {
          const partnerShare = (remainingProfit * partner.sharePercentage) / 100;

          allDistributions.push({ partnerId: partner.id, partnerName: partner.name, amount: partnerShare, percentage: partner.sharePercentage });

          const updatedPartner = updatedPartners.get(partner.id) || { ...partner };
          const profitRecord: ProfitRecord = { id: Date.now().toString() + partner.id + category, invoiceId, amount: partnerShare, category, isDebt, createdAt: new Date().toISOString() };

          if (isDebt) {
            updatedPartner.pendingProfit += partnerShare;
            updatedPartner.pendingProfitDetails = [...updatedPartner.pendingProfitDetails, { invoiceId, amount: partnerShare, customerName, createdAt: new Date().toISOString() }];
          } else {
            updatedPartner.confirmedProfit += partnerShare;
            updatedPartner.currentBalance += partnerShare;
            updatedPartner.totalProfitEarned += partnerShare;
          }

          updatedPartner.profitHistory = [...updatedPartner.profitHistory, profitRecord];
          updatedPartners.set(partner.id, updatedPartner);
        }
      });
    }
  });

  await Promise.all(
    Array.from(updatedPartners.values()).map(partner => updatePartnerCloud(partner.id, {
      confirmedProfit: partner.confirmedProfit,
      pendingProfit: partner.pendingProfit,
      pendingProfitDetails: partner.pendingProfitDetails,
      currentBalance: partner.currentBalance,
      totalProfitEarned: partner.totalProfitEarned,
      profitHistory: partner.profitHistory,
    }))
  );

  return allDistributions;
};
// ✅ تأكيد الأرباح المعلقة عند سداد الدين - النسخة السحابية
export const confirmPendingProfitCloud = async (invoiceId: string, ratio: number = 1): Promise<void> => {
  if (!invoiceId || invoiceId.startsWith('CASH_')) return;
  
  // 1. المحاولة الذرية عبر دالة الخادم confirm_partner_debt_profit_atomic
  try {
    const { data, error } = await sb.rpc('confirm_partner_debt_profit_atomic', {
      _invoice_id: invoiceId,
      _payment_ratio: ratio,
    });
    if (!error && (data as { success?: boolean } | null)?.success) {
      invalidatePartnersCache();
      emitEvent(EVENTS.PARTNERS_UPDATED, null);
      return;
    }
  } catch (rpcErr) {
    console.warn('[confirmPendingProfitCloud] RPC fallback to client calculation:', rpcErr);
  }

  // 2. مسار التراجع الاحتياطي في حال تعذر استدعاء RPC
  const partners = await loadPartnersCloud();
  
  for (const partner of partners) {
    const pendingDetails = partner.pendingProfitDetails.filter(d => d.invoiceId === invoiceId);
    if (pendingDetails.length === 0) continue;
    
    let totalConfirmed = 0;
    const updatedDetails = partner.pendingProfitDetails.map(detail => {
      if (detail.invoiceId !== invoiceId) return detail;
      
      const amountToConfirm = Math.min(detail.amount, detail.amount * ratio);
      totalConfirmed += amountToConfirm;
      
      return { ...detail, amount: Math.max(0, detail.amount - amountToConfirm) };
    }).filter(d => d.amount > 0);
    
    if (totalConfirmed > 0) {
      // ✅ تحديث عناصر سجل تاريخ الأرباح لتصبح مؤكدة (غير معلقة كدين)
      const updatedProfitHistory = (partner.profitHistory || []).map(r => {
        if (r.invoiceId === invoiceId && r.isDebt) {
          return { ...r, isDebt: false };
        }
        return r;
      });

      await updatePartnerCloud(partner.id, {
        pendingProfit: Math.max(0, partner.pendingProfit - totalConfirmed),
        confirmedProfit: partner.confirmedProfit + totalConfirmed,
        currentBalance: partner.currentBalance + totalConfirmed,
        totalProfitEarned: partner.totalProfitEarned + totalConfirmed,
        pendingProfitDetails: updatedDetails,
        profitHistory: updatedProfitHistory,
      });
    }
  }
};

// Partner profit reversal on refund runs inside the refund RPCs on the server (revert_invoice_partner_profits_atomic is not callable by clients).
