// ✅ مفاتيح التخزين المحلي مرتبطة بـ userId لمنع تداخل بيانات الورديات
// عند تبديل الكاشير على نفس الجهاز — كل مستخدم لديه قسم عزل خاص به.
// SECURITY FIX: الثابتة القديمة كانت posflow_cashbox_v1 / posflow_shifts_v1
// ولم تتضمن userId مما يتسبب في مسح ورديات الكاشير الأول عند تسجيل دخول آخر.
import { getCurrentUserId, getKnownTenantId } from './supabase-store';
import { getCachedRole } from '@/hooks/user-role-context';
import { buildAdoptedShift, expectedCashOfShift, decideCashDrawer, type CloudShiftLike } from './shift-adopt';
import { emitEvent, EVENTS } from './events';
import { addCurrency, subtractCurrency, round8, round8 as roundCurrency } from './utils';
import { getEnabledCurrencies, roundForCurrency, fromUsd } from './money-engine';
import { drawerCurrencyRefusal } from './drawer-currency';

// دوال الحساب عالية الدقة: 8 منازل للدولار، وتدوير ديناميكي لكل عملة حسب خاناتها (3 خانات لـ KWD/BHD/OMR وخانتان للبقية)
const addUsd = (a: number, b: number) => round8((a || 0) + (b || 0));
const subUsd = (a: number, b: number) => round8((a || 0) - (b || 0));
const addCur = (a: number, b: number, code: string) => roundForCurrency((a || 0) + (b || 0), code);
const subCur = (a: number, b: number, code: string) => roundForCurrency((a || 0) - (b || 0), code);

// المفاتيح القديمة (للتوافق مع البيانات المخزنة سابقاً — تُقرأ كـ fallback)
const LEGACY_CASHBOX_KEY = 'posflow_cashbox_v1';
const LEGACY_SHIFTS_KEY = 'posflow_shifts_v1';

// مفاتيح ديناميكية مرتبطة بـ userId
const getCashboxKey = () => {
  const uid = getCurrentUserId();
  return uid ? `posflow_cashbox_u_${uid}` : LEGACY_CASHBOX_KEY;
};
const getShiftsKey = () => {
  const uid = getCurrentUserId();
  return uid ? `posflow_shifts_u_${uid}` : LEGACY_SHIFTS_KEY;
};

export type AdjustmentType = 'surplus' | 'shortage';

export interface CashboxAdjustment {
  id: string;
  type: AdjustmentType;
  amount: number;
  notes?: string;
  createdAt: string;
}

export type ShiftAdjustmentType = 'expense_added' | 'income_added';

export interface ShiftAdjustment {
  id: string;
  type: ShiftAdjustmentType;
  amount: number;
  reason: string;
  createdAt: string;
}

export type ShiftCurrency = 'USD' | 'TRY' | 'SYP' | string;

export interface CurrencyShiftTotals {
  opening: number;
  sales: number;
  expenses: number;
  deposits: number;
  withdrawals: number;
  closing?: number;
  expected?: number;
  discrepancy?: number;
}

export type ShiftCurrenciesMap = Record<ShiftCurrency, CurrencyShiftTotals>;

export interface Shift {
  id: string;
  openedAt: string;
  closedAt?: string;
  openingCash: number;
  closingCash?: number;
  expectedCash?: number;
  discrepancy?: number;
  adjustment?: CashboxAdjustment;
  adjustments?: ShiftAdjustment[];
  userId: string;
  userName: string;
  status: 'open' | 'closed';
  salesTotal: number;
  expensesTotal: number;
  depositsTotal: number;
  withdrawalsTotal: number;
  // ✅ حقول جديدة لتتبع COGS والربح الإجمالي
  cogsTotal: number;             // إجمالي تكلفة البضاعة المباعة
  grossProfitTotal: number;      // إجمالي الربح الإجمالي (المبيعات - التكلفة)
  // ✅ تفصيل النقدية بالوردية حسب العملة
  currencies?: ShiftCurrenciesMap;
  currency?: string;
  exchange_rate?: number;
}

export interface CashboxState {
  currentBalance: number;
  activeShiftId?: string;
  lastUpdated: string;
}


// Load cashbox state — tries user-scoped key first, then legacy key (backwards compat)
export const loadCashboxState = (): CashboxState => {
  try {
    const userKey = getCashboxKey();
    const stored = localStorage.getItem(userKey)
      || (userKey !== LEGACY_CASHBOX_KEY ? localStorage.getItem(LEGACY_CASHBOX_KEY) : null);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch {
    // ignore
  }
  return {
    currentBalance: 0,
    lastUpdated: new Date().toISOString(),
  };
};

// Save cashbox state — always writes to user-scoped key
export const saveCashboxState = (state: CashboxState): void => {
  try {
    localStorage.setItem(getCashboxKey(), JSON.stringify(state));
    emitEvent(EVENTS.CASHBOX_UPDATED, state);
  } catch {
    // ignore
  }
};

const generateUUID = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

// Load all shifts — tries user-scoped key first, then legacy key (backwards compat)
export const loadShifts = (): Shift[] => {
  try {
    const userKey = getShiftsKey();
    const stored = localStorage.getItem(userKey)
      || (userKey !== LEGACY_SHIFTS_KEY ? localStorage.getItem(LEGACY_SHIFTS_KEY) : null);
    if (stored) {
      const parsed: Shift[] = JSON.parse(stored);
      let changed = false;
      parsed.forEach(s => {
        if (s.status === 'open' && (!s.id || !s.id.includes('-'))) {
          s.id = generateUUID();
          changed = true;
        }
      });
      if (changed) {
        saveShifts(parsed);
      }
      return parsed;
    }
  } catch {
    // ignore
  }
  return [];
};

// Save shifts — always writes to user-scoped key
export const saveShifts = (shifts: Shift[]): void => {
  try {
    localStorage.setItem(getShiftsKey(), JSON.stringify(shifts));
    emitEvent(EVENTS.SHIFTS_UPDATED, shifts);
  } catch {
    // ignore
  }
};

// Get active shift
export const getActiveShift = (): Shift | null => {
  const shifts = loadShifts();
  return shifts.find(s => s.status === 'open') || null;
};

// ── General store drawer (D-35) ──────────────────────────────────────────────────────────────────────────────
// The store's permanent drawer on the server (cash_shifts.is_general). Cash operations made without an open shift
// are posted to it, unless the owner requires a shift for this user (Settings → cashbox: cashiers by default, owner off).
const GENERAL_DRAWER_KEY = 'posflow_general_drawer';

export const getCachedGeneralDrawerId = (): string | null => {
  try {
    const v = JSON.parse(localStorage.getItem(GENERAL_DRAWER_KEY) || 'null') as { owner?: string; id?: string } | null;
    const tenant = getKnownTenantId();
    return v?.id && (!tenant || !v.owner || v.owner === tenant) ? v.id : null;
  } catch {
    return null;
  }
};

export const setCachedGeneralDrawerId = (owner: string | null, id: string): void => {
  try { localStorage.setItem(GENERAL_DRAWER_KEY, JSON.stringify({ owner, id })); } catch { /* ignore */ }
};

const decideForCurrentUser = () => {
  let sync: Record<string, unknown> = {};
  try { sync = (JSON.parse(localStorage.getItem('posflow_settings_v1') || '{}')?.syncSettings || {}) as Record<string, unknown>; } catch { /* defaults */ }
  const uid = getCurrentUserId();
  return decideCashDrawer({
    activeShiftId: getActiveShift()?.id,
    generalDrawerId: getCachedGeneralDrawerId(),
    // Right after login the role cache can still be empty: the user whose id IS the store (tenant) id is the owner.
    // Without this the owner was treated as a cashier and the general drawer was refused (round-5 test M2).
    role: uid ? (getCachedRole(uid)?.role ?? (getKnownTenantId() === uid ? 'admin' : undefined)) : undefined,
    sync,
    userId: uid,
  });
};

/** Owner setting (store sync settings): cashiers must open a shift (default yes); the owner must (default no). */
export const isShiftRequiredForCurrentUser = (): boolean => decideForCurrentUser().shiftRequired;

/** The drawer a cash operation goes to: the open shift, else the general drawer when a shift is not required (D-35). */
export const getCashDrawerId = (): string | null => decideForCurrentUser().drawerId;

/**
 * D-38 (2026-12-07): the drawer for cash the customer hands over. When no shift is required and the general drawer is not
 * known on this device yet (first use, cache cleared), it is created/fetched from the cloud first (online, 2.5 s at most),
 * so the sale is not refused for a drawer that exists on the server. Null = no drawer (the caller refuses).
 */
export const resolveCashDrawerId = async (): Promise<string | null> => {
  const now = getCashDrawerId();
  if (now || decideForCurrentUser().shiftRequired) return now;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  try {
    const { ensureGeneralDrawerCloud } = await import('./cloud/cashbox-cloud');
    await Promise.race([ensureGeneralDrawerCloud(), new Promise(resolve => setTimeout(resolve, 2500))]);
  } catch { /* stays null */ }
  return getCashDrawerId();
};

// Helper to initialize multi-currency shift totals dynamically
export const initShiftCurrencies = (
  openingUSD: number = 0,
  currencyOpenings?: Record<string, number | undefined>
): ShiftCurrenciesMap => {
  const map: ShiftCurrenciesMap = {};
  const enabled = getEnabledCurrencies();

  map['USD'] = {
    opening: roundCurrency(currencyOpenings?.['USD'] ?? openingUSD),
    sales: 0,
    expenses: 0,
    deposits: 0,
    withdrawals: 0,
  };

  enabled.forEach(curr => {
    if (curr.code !== 'USD') {
      map[curr.code] = {
        opening: roundForCurrency(currencyOpenings?.[curr.code] ?? 0, curr.code),
        sales: 0,
        expenses: 0,
        deposits: 0,
        withdrawals: 0,
      };
    }
  });

  if (currencyOpenings) {
    Object.keys(currencyOpenings).forEach(code => {
      if (!map[code]) {
        map[code] = {
          opening: roundForCurrency(currencyOpenings[code] ?? 0, code),
          sales: 0,
          expenses: 0,
          deposits: 0,
          withdrawals: 0,
        };
      }
    });
  }

  return map;
};

// Open a new shift
export const openShift = (
  openingCash: number,
  userId: string,
  userName: string,
  currencyOpenings?: Record<string, number | undefined>,
  primaryCurrency?: string,
  exchangeRate?: number
): Shift => {
  // A shift never opens with a negative or non-finite float
  const safeOpeningCash = Number.isFinite(openingCash) && openingCash > 0 ? openingCash : 0;

  const shifts = loadShifts();

  // Close any existing open shifts first
  const openShifts = shifts.filter(s => s.status === 'open');
  openShifts.forEach(shift => {
    shift.status = 'closed';
    shift.closedAt = new Date().toISOString();
  });

  const newShift: Shift = {
    id: generateUUID(),
    openedAt: new Date().toISOString(),
    openingCash: roundCurrency(safeOpeningCash),
    userId,
    userName,
    status: 'open',
    salesTotal: 0,
    expensesTotal: 0,
    depositsTotal: 0,
    withdrawalsTotal: 0,
    cogsTotal: 0,           // ✅ جديد
    grossProfitTotal: 0,    // ✅ جديد
    currencies: initShiftCurrencies(safeOpeningCash, currencyOpenings),
    currency: primaryCurrency || 'USD',
    exchange_rate: exchangeRate || 1,
  };

  shifts.unshift(newShift);
  saveShifts(shifts);

  // Update cashbox state
  const state = loadCashboxState();
  state.activeShiftId = newShift.id;
  state.currentBalance = roundCurrency(safeOpeningCash);
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  return newShift;
};

// Adopt a shift that is open in the cloud but unknown on this device (opened from another device,
// or local data was cleared). Without this the device shows "no open shift" while the cloud has one.
// The local totals are seeded from the server's expected balance (F-18) so the expected cash matches it.
export const adoptCloudOpenShift = (
  cloudShift: CloudShiftLike,
  currentUserId?: string | null
): Shift | null => {
  const opening = roundCurrency(Number(cloudShift.opening_balance) || 0);
  const adopted = buildAdoptedShift(cloudShift, currentUserId, !!getActiveShift(), initShiftCurrencies(opening));
  if (!adopted) return null;

  const shifts = loadShifts().filter(s => s.id !== adopted.id);
  shifts.unshift(adopted);
  saveShifts(shifts);

  const state = loadCashboxState();
  state.activeShiftId = adopted.id;
  state.currentBalance = roundCurrency(adopted.openingCash + adopted.salesTotal - adopted.expensesTotal);
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);
  return adopted;
};

// The cloud closed this device's open shift (decideLocalShiftSync → 'close'): mark it closed locally with the cloud figures.
export const closeLocalShiftFromCloud = (cloudShift: CloudShiftLike & { actual_balance?: number | string | null; variance?: number | string | null }): void => {
  const shifts = loadShifts();
  const idx = shifts.findIndex(s => s.id === cloudShift.id && s.status === 'open');
  if (idx === -1) return;
  const s = shifts[idx];
  s.status = 'closed';
  s.closedAt = cloudShift.closed_at || new Date().toISOString();
  if (cloudShift.actual_balance !== null && cloudShift.actual_balance !== undefined) s.closingCash = roundCurrency(Number(cloudShift.actual_balance));
  if (cloudShift.expected_balance !== null && cloudShift.expected_balance !== undefined) s.expectedCash = round8(Number(cloudShift.expected_balance));
  if (cloudShift.variance !== null && cloudShift.variance !== undefined) s.discrepancy = roundCurrency(Number(cloudShift.variance));
  saveShifts(shifts);
  const state = loadCashboxState();
  if (state.activeShiftId === cloudShift.id) {
    if (cloudShift.actual_balance != null && Number.isFinite(Number(cloudShift.actual_balance))) {
      state.currentBalance = round8(Number(cloudShift.actual_balance));
    }
    state.activeShiftId = undefined as unknown as typeof state.activeShiftId;
    state.lastUpdated = new Date().toISOString();
    saveCashboxState(state);
  }
  emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);
};

// The cloud expected cash of this device's open shift changed (decideLocalShiftSync → 'refresh'): reseed the local totals from it.
export const refreshLocalShiftFromCloud = (cloudShift: CloudShiftLike, currentUserId?: string | null): Shift | null => {
  const shifts = loadShifts();
  const local = shifts.find(s => s.id === cloudShift.id && s.status === 'open');
  if (!local) return null;
  const opening = roundCurrency(Number(cloudShift.opening_balance) || 0);
  const rebuilt = buildAdoptedShift(cloudShift, currentUserId ?? local.userId, false, initShiftCurrencies(opening));
  if (!rebuilt) return null;
  const merged: Shift = { ...local, ...rebuilt, userName: local.userName || rebuilt.userName };
  saveShifts(shifts.map(s => (s.id === merged.id ? merged : s)));
  const state = loadCashboxState();
  state.currentBalance = roundCurrency(merged.openingCash + merged.salesTotal - merged.expensesTotal);
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);
  emitEvent(EVENTS.CASH_SHIFTS_UPDATED, loadShifts());
  return merged;
};

// Replace this device's per-currency breakdown of an open shift with the one rebuilt from the cloud movements
// (adopted or refreshed shift). Totals in USD are left as they are (they already follow the server, F-18).
export const applyCloudCurrencyBreakdown = (shiftId: string, currencies: ShiftCurrenciesMap): void => {
  const shifts = loadShifts();
  const idx = shifts.findIndex(s => s.id === shiftId && s.status === 'open');
  if (idx === -1) return;
  shifts[idx] = { ...shifts[idx], currencies };
  saveShifts(shifts);
  emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);
};

// The server refused a shift this device opened (another one is already open for the cashier): forget the local one
// so the device adopts the server's open shift on the next load of the shifts page.
export const dropLocalShift = (shiftId: string): void => {
  const shifts = loadShifts();
  if (!shifts.some(s => s.id === shiftId)) return;
  const kept = shifts.filter(s => s.id !== shiftId);
  saveShifts(kept);
  const state = loadCashboxState();
  if (state.activeShiftId === shiftId) {
    state.activeShiftId = undefined as unknown as typeof state.activeShiftId;
    state.lastUpdated = new Date().toISOString();
    saveCashboxState(state);
  }
  emitEvent(EVENTS.CASH_SHIFTS_UPDATED, kept);
};

// Close the current shift
export const closeShift = (
  closingCash: number,
  notes?: string,
  currencyCounts?: Record<string, number | undefined>,
  primaryCurrency?: string,
  exchangeRate?: number
): { shift: Shift; discrepancy: number } | null => {
  const shifts = loadShifts();
  const activeIndex = shifts.findIndex(s => s.status === 'open');

  if (activeIndex === -1) return null;

  const shift = shifts[activeIndex];
  const expectedCash = round8(
    addUsd(shift.openingCash, addUsd(shift.salesTotal, shift.depositsTotal)) -
    addUsd(shift.expensesTotal, shift.withdrawalsTotal)
  );

  const discrepancy = roundCurrency(closingCash - expectedCash);

  // Multi-currency calculation on shift close
  if (!shift.currencies) {
    shift.currencies = initShiftCurrencies(shift.openingCash);
  }

  Object.keys(shift.currencies).forEach(code => {
    const c = shift.currencies![code];
    if (c) {
      c.expected = roundCurrency(c.opening + c.sales + c.deposits - c.expenses - c.withdrawals);
      if (currencyCounts && currencyCounts[code] !== undefined) {
        c.closing = roundCurrency(currencyCounts[code]!);
        c.discrepancy = roundCurrency(c.closing - c.expected);
      }
    }
  });

  shift.closedAt = new Date().toISOString();
  shift.closingCash = roundCurrency(closingCash);
  shift.expectedCash = expectedCash;
  shift.discrepancy = discrepancy;
  shift.status = 'closed';
  if (primaryCurrency) shift.currency = primaryCurrency;
  if (exchangeRate) shift.exchange_rate = exchangeRate;

  // Create adjustment if there's a discrepancy
  if (discrepancy !== 0) {
    shift.adjustment = {
      id: generateUUID(),
      type: discrepancy > 0 ? 'surplus' : 'shortage',
      amount: Math.abs(discrepancy),
      notes,
      createdAt: new Date().toISOString(),
    };
  }

  shifts[activeIndex] = shift;
  saveShifts(shifts);

  // Update cashbox state
  const state = loadCashboxState();
  state.activeShiftId = undefined;
  state.currentBalance = roundCurrency(closingCash);
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  return { shift, discrepancy };
};

/**
 * ✅ دالة جديدة: تحديث رصيد الصندوق بغض النظر عن الوردية
 * هذه الدالة تعمل دائماً حتى بدون وردية مفتوحة
 */
export const updateCashboxBalance = (
  amount: number,
  type: 'deposit' | 'withdrawal' | 'sale' | 'expense' | 'refund',
  currency: ShiftCurrency = 'USD',
  currencyAmount?: number
): void => {
  const roundedAmount = roundCurrency(amount);
  const roundedCurrAmount = currencyAmount !== undefined ? roundForCurrency(currencyAmount, currency) : roundForCurrency(fromUsd(amount, currency), currency);
  const state = loadCashboxState();

  // تحديث رصيد الصندوق (بالدولار الأساسي بدقة 8 منازل)
  if (type === 'deposit' || type === 'sale') {
    state.currentBalance = addUsd(state.currentBalance, roundedAmount);
  } else {
    // withdrawal, expense, refund
    state.currentBalance = subUsd(state.currentBalance, roundedAmount);
  }

  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  // إذا كانت هناك وردية نشطة، حدّثها أيضاً
  const shifts = loadShifts();
  const activeIndex = shifts.findIndex(s => s.status === 'open');
  if (activeIndex !== -1) {
    const shift = shifts[activeIndex];
    if (!shift.currencies) {
      shift.currencies = initShiftCurrencies(shift.openingCash);
    }
    const currMap = shift.currencies[currency] || { opening: 0, sales: 0, expenses: 0, deposits: 0, withdrawals: 0 };

    switch (type) {
      case 'sale':
        shift.salesTotal = addUsd(shift.salesTotal, roundedAmount);
        currMap.sales = addCur(currMap.sales, roundedCurrAmount, currency);
        break;
      case 'refund':
        shift.salesTotal = Math.max(0, subUsd(shift.salesTotal, roundedAmount));
        currMap.sales = Math.max(0, subCur(currMap.sales, roundedCurrAmount, currency));
        break;
      case 'expense':
        shift.expensesTotal = addUsd(shift.expensesTotal, roundedAmount);
        currMap.expenses = addCur(currMap.expenses, roundedCurrAmount, currency);
        break;
      case 'deposit':
        shift.depositsTotal = addUsd(shift.depositsTotal, roundedAmount);
        currMap.deposits = addCur(currMap.deposits, roundedCurrAmount, currency);
        break;
      case 'withdrawal':
        shift.withdrawalsTotal = addUsd(shift.withdrawalsTotal, roundedAmount);
        currMap.withdrawals = addCur(currMap.withdrawals, roundedCurrAmount, currency);
        break;
    }
    shift.currencies[currency] = currMap;
    saveShifts(shifts);
    emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);
  }
};

/**
 * Add sales to current shift مع بيانات الربح والعملة
 * ✅ يعمل بدون وردية الآن، ويسجل COGS والربح الإجمالي وتفصيل العملات
 * referenceId: the sale operation id (same value as invoices.operation_id)
 */
export const addSalesToShift = (
  amount: number,
  grossProfit: number = 0,
  cogs: number = 0,
  currency: ShiftCurrency = 'USD',
  currencyAmount?: number,
  referenceId?: string,
  drawerPostedWithInvoice: boolean = false,
): void => {
  const roundedAmount = roundCurrency(amount);
  const roundedProfit = roundCurrency(grossProfit);
  const roundedCogs = roundCurrency(cogs);
  const roundedCurrAmount = currencyAmount !== undefined ? roundCurrency(currencyAmount) : roundedAmount;

  const state = loadCashboxState();

  // تحديث رصيد الصندوق (بالدولار بدقة 8 منازل)
  state.currentBalance = addUsd(state.currentBalance, roundedAmount);
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  // إذا كانت هناك وردية نشطة، حدّثها أيضاً
  const shifts = loadShifts();
  const activeIndex = shifts.findIndex(s => s.status === 'open');
  if (activeIndex !== -1) {
    const shift = shifts[activeIndex];
    if (!shift.currencies) {
      shift.currencies = initShiftCurrencies(shift.openingCash);
    }
    const currMap = shift.currencies[currency] || { opening: 0, sales: 0, expenses: 0, deposits: 0, withdrawals: 0 };
    currMap.sales = addCur(currMap.sales, roundedCurrAmount, currency);
    shift.currencies[currency] = currMap;

    shift.salesTotal = addUsd(shift.salesTotal, roundedAmount);
    shift.grossProfitTotal = addUsd(shift.grossProfitTotal || 0, roundedProfit);
    shift.cogsTotal = addUsd(shift.cogsTotal || 0, roundedCogs);
    saveShifts(shifts);
    emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);

    // تسجيل المبيعات النقدية في حركات الوردية السحابية: إقفال الوردية في الخادم يحسب الرصيد المتوقع منها
    // audit F1: when the sale carries its shift, the server writes this movement with the invoice (no second write)
    if (roundedAmount > 0 && shift.id && !drawerPostedWithInvoice) {
      const shiftId = shift.id;
      import('./cloud/cashbox-cloud').then(({ addShiftTransactionCloud }) => {
        addShiftTransactionCloud({
          shiftId,
          type: 'sale',
          amount: roundedAmount,
          currency,
          currencyAmount: roundedCurrAmount,
          referenceId,
          notes: 'مبيعات نقدية',
        }).catch(() => {});
      }).catch(() => {});
    }
  }
};

/**
 * 💳 دفع رقمي (محفظة): لا يدخل رصيد الدرج النقدي ولا المتوقع عند الإقفال،
 * يُسجَّل في الوردية كإجمالي دفع رقمي ويُحتسب في المبيعات والأرباح.
 */
export const addDigitalSaleToShift = (
  amount: number,
  grossProfit: number = 0,
  cogs: number = 0,
  currency: ShiftCurrency = 'USD',
  currencyAmount?: number,
  referenceId?: string
): void => {
  const roundedAmount = roundCurrency(amount);
  const roundedCurrAmount = currencyAmount !== undefined ? roundCurrency(currencyAmount) : roundedAmount;
  const shifts = loadShifts();
  const idx = shifts.findIndex(s => s.status === 'open');
  if (idx === -1) return;
  const shift = shifts[idx] as Shift & { digitalTotal?: number };
  shift.digitalTotal = addUsd(shift.digitalTotal || 0, roundedAmount);
  shift.grossProfitTotal = addUsd(shift.grossProfitTotal || 0, roundCurrency(grossProfit));
  shift.cogsTotal = addUsd(shift.cogsTotal || 0, roundCurrency(cogs));
  saveShifts(shifts);
  emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);
  if (roundedAmount > 0 && shift.id) {
    const shiftId = shift.id;
    import('./cloud/cashbox-cloud').then(({ addShiftTransactionCloud }) => {
      addShiftTransactionCloud({
        shiftId, type: 'digital_sale', amount: roundedAmount, currency,
        currencyAmount: roundedCurrAmount, referenceId, notes: 'دفع رقمي',
      }).catch(() => {});
    }).catch(() => {});
  }
};

/**
 * ✅ تسجيل مرتجع نقدي وخصمه من الوردية النشطة ورصيد الصندوق
 * يمنع العجز الوهمي في درج الكاشير عند تسليم أموال المرتجع للعميل
 */
export const recordRefundInShift = (
  amount: number,
  grossProfit: number = 0,
  cogs: number = 0,
  invoiceNumber?: string,
  currency: ShiftCurrency = 'USD',
  currencyAmount?: number,
  syncCloud: boolean = true
): void => {
  if (amount <= 0) return;
  const roundedAmount = roundCurrency(amount);
  const roundedProfit = roundCurrency(grossProfit);
  const roundedCogs = roundCurrency(cogs);
  const roundedCurrAmount = currencyAmount !== undefined ? roundCurrency(currencyAmount) : roundedAmount;

  const state = loadCashboxState();
  state.currentBalance = Math.max(0, subUsd(state.currentBalance, roundedAmount));
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  const shifts = loadShifts();
  const activeIndex = shifts.findIndex(s => s.status === 'open');
  if (activeIndex !== -1) {
    const shift = shifts[activeIndex];
    if (!shift.currencies) {
      shift.currencies = initShiftCurrencies(shift.openingCash);
    }
    // Refunds may belong to a prior shift. Net movement can be negative even with a funded drawer.
    const currMap = shift.currencies[currency] || { opening: 0, sales: 0, expenses: 0, deposits: 0, withdrawals: 0 };
    currMap.sales = subCur(currMap.sales, roundedCurrAmount, currency);
    shift.currencies[currency] = currMap;

    shifts[activeIndex].salesTotal = subUsd(shifts[activeIndex].salesTotal, roundedAmount);
    shifts[activeIndex].grossProfitTotal = subUsd(shifts[activeIndex].grossProfitTotal || 0, roundedProfit);
    shifts[activeIndex].cogsTotal = subUsd(shifts[activeIndex].cogsTotal || 0, roundedCogs);
    saveShifts(shifts);
    emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);

    // تسجيل حركة الوردية سحابياً — يُتخطى عندما تكون الدالة الذرية في الخادم قد سجلتها بالفعل
    if (syncCloud) {
      try {
        import('./cloud/cashbox-cloud').then(({ addShiftTransactionCloud }) => {
          addShiftTransactionCloud({
            shiftId: shifts[activeIndex].id,
            type: 'refund',
            amount: roundedAmount,
            referenceId: invoiceNumber,
            notes: invoiceNumber ? `مرتجع فاتورة ${invoiceNumber}` : 'مرتجع نقدي',
          }).catch(() => {});
        }).catch(() => {});
      } catch { /* noop */ }
    }
  }
};

/**
 * عكس أثر عملية بيع محلية ملغاة من الصندوق والوردية النشطة بدقة ذرية
 */
export const reverseSaleFromShift = (
  amount: number,
  grossProfit: number = 0,
  cogs: number = 0,
  currency: ShiftCurrency = 'USD',
  currencyAmount?: number
): void => {
  if (amount <= 0 && grossProfit <= 0 && cogs <= 0) return;
  const roundedAmount = roundCurrency(Math.max(0, amount));
  const roundedProfit = roundCurrency(grossProfit);
  const roundedCogs = roundCurrency(cogs);
  const roundedCurrAmount = currencyAmount !== undefined ? roundCurrency(Math.max(0, currencyAmount)) : roundedAmount;

  const state = loadCashboxState();
  state.currentBalance = Math.max(0, subUsd(state.currentBalance, roundedAmount));
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  const shifts = loadShifts();
  const activeIndex = shifts.findIndex(s => s.status === 'open');
  if (activeIndex !== -1) {
    const shift = shifts[activeIndex];
    if (!shift.currencies) {
      shift.currencies = initShiftCurrencies(shift.openingCash);
    }
    const currMap = shift.currencies[currency] || { opening: 0, sales: 0, expenses: 0, deposits: 0, withdrawals: 0 };
    currMap.sales = Math.max(0, subCur(currMap.sales, roundedCurrAmount, currency));
    shift.currencies[currency] = currMap;

    shifts[activeIndex].salesTotal = Math.max(0, subUsd(shifts[activeIndex].salesTotal, roundedAmount));
    shifts[activeIndex].grossProfitTotal = Math.max(0, subUsd(shifts[activeIndex].grossProfitTotal || 0, roundedProfit));
    shifts[activeIndex].cogsTotal = Math.max(0, subUsd(shifts[activeIndex].cogsTotal || 0, roundedCogs));
    saveShifts(shifts);
    emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);
  }
};

// Add expenses to current shift (يعمل بدون وردية الآن)
export const addExpensesToShift = (amount: number, currency: ShiftCurrency = 'USD', currencyAmount?: number): void => {
  updateCashboxBalance(amount, 'expense', currency, currencyAmount);
};

/**
 * ✅ استرداد مصروف من الوردية النشطة وإعادة المبلغ لرصيد الصندوق مع تخفيض إجمالي المصاريف
 */
export const refundExpenseFromShift = (
  amount: number,
  currency: ShiftCurrency = 'USD',
  currencyAmount?: number
): void => {
  const roundedAmount = roundCurrency(amount);
  const roundedCurrAmount = currencyAmount !== undefined ? roundCurrency(currencyAmount) : roundedAmount;

  const state = loadCashboxState();
  state.currentBalance = addUsd(state.currentBalance, roundedAmount);
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  const shifts = loadShifts();
  const activeIndex = shifts.findIndex(s => s.status === 'open');
  if (activeIndex !== -1) {
    const shift = shifts[activeIndex];
    if (!shift.currencies) {
      shift.currencies = initShiftCurrencies(shift.openingCash);
    }
    // Refunds may belong to a prior shift. Net movement can be negative even with a funded drawer.
    const currMap = shift.currencies[currency] || { opening: 0, sales: 0, expenses: 0, deposits: 0, withdrawals: 0 };
    currMap.expenses = subCur(currMap.expenses, roundedCurrAmount, currency);
    shift.currencies[currency] = currMap;

    shift.expensesTotal = subUsd(shift.expensesTotal, roundedAmount);
    saveShifts(shifts);
    emitEvent(EVENTS.CASH_SHIFTS_UPDATED, shifts);
  }
};

// Add deposit to current shift (partner capital, etc.) - يعمل بدون وردية الآن
export const addDepositToShift = (amount: number, currency: ShiftCurrency = 'USD', currencyAmount?: number): void => {
  updateCashboxBalance(amount, 'deposit', currency, currencyAmount);
};

// Add withdrawal from current shift (يعمل بدون وردية الآن)
export const addWithdrawalFromShift = (amount: number, currency: ShiftCurrency = 'USD', currencyAmount?: number): void => {
  updateCashboxBalance(amount, 'withdrawal', currency, currencyAmount);
};

/**
 * D-44: refusal text for an offline cash-out of `amount` (units of `currency`) from `drawerId` when that drawer is this
 * device's open shift and does not hold that much of the currency; null otherwise (unknown drawer: the server decides).
 */
export const activeShiftCurrencyRefusal = (drawerId: string | null | undefined, currency: string, amount: number): string | null => {
  const shift = getActiveShift();
  if (!shift || !drawerId || shift.id !== drawerId) return null;
  return drawerCurrencyRefusal(shift.currencies ?? initShiftCurrencies(shift.openingCash), currency || 'USD', amount);
};

// Get shift statistics
export const getShiftStats = () => {
  const shifts = loadShifts();
  const today = new Date().toDateString();
  const todayShifts = shifts.filter(s => new Date(s.openedAt).toDateString() === today);

  return {
    totalShifts: shifts.length,
    todayShifts: todayShifts.length,
    activeShift: getActiveShift(),
    totalSurplus: shifts.reduce((sum, s) =>
      s.adjustment?.type === 'surplus' ? addUsd(sum, s.adjustment.amount) : sum, 0),
    totalShortage: shifts.reduce((sum, s) =>
      s.adjustment?.type === 'shortage' ? addUsd(sum, s.adjustment.amount) : sum, 0),
  };
};

// Get shifts by date range
export const getShiftsByDateRange = (startDate: Date, endDate: Date): Shift[] => {
  const shifts = loadShifts();
  return shifts.filter(s => {
    const shiftDate = new Date(s.openedAt);
    return shiftDate >= startDate && shiftDate <= endDate;
  });
};

/**
 * Calculate real-time shift status from invoices and expenses
 * Migrated from cash-shift-store.ts
 */
export const calculateShiftStatus = (shift: Shift): {
  cashSales: number;
  cashExpenses: number;
  expectedCash: number;
} => {
  return {
    cashSales: shift.salesTotal || 0,
    cashExpenses: shift.expensesTotal || 0,
    expectedCash: expectedCashOfShift(shift)
  };
};

/**
 * تسجيل تعديل على الوردية النشطة لتسوية الفارق
 * expense_added = عجز → يُضاف كمصروف
 * income_added = فائض → يُضاف كإيراد
 */
export const addShiftAdjustment = (
  type: ShiftAdjustmentType,
  amount: number,
  reason: string
): boolean => {
  const shifts = loadShifts();
  const activeIndex = shifts.findIndex(s => s.status === 'open');
  if (activeIndex === -1) return false;

  const roundedAmount = roundCurrency(amount);
  const shift = shifts[activeIndex];

  // إنشاء سجل التعديل
  const adjustment: ShiftAdjustment = {
    id: generateUUID(),
    type,
    amount: roundedAmount,
    reason,
    createdAt: new Date().toISOString(),
  };

  // إضافة للمصفوفة
  if (!shift.adjustments) shift.adjustments = [];
  shift.adjustments.push(adjustment);

  // تعديل المجاميع
  if (type === 'expense_added') {
    // عجز → نضيف للمصاريف حتى ينخفض المتوقع
    shift.expensesTotal = addUsd(shift.expensesTotal, roundedAmount);
  } else {
    // فائض → نضيف للمبيعات/إيداعات حتى يرتفع المتوقع
    shift.depositsTotal = addUsd(shift.depositsTotal, roundedAmount);
  }

  shifts[activeIndex] = shift;
  saveShifts(shifts);

  // تحديث رصيد الصندوق أيضاً
  const state = loadCashboxState();
  if (type === 'expense_added') {
    state.currentBalance = subUsd(state.currentBalance, roundedAmount);
  } else {
    state.currentBalance = addUsd(state.currentBalance, roundedAmount);
  }
  state.lastUpdated = new Date().toISOString();
  saveCashboxState(state);

  return true;
};
