/**
 * Profit ledger: the dated debt payments and debt write-offs the profit engine
 * needs to place credit-sale profit on the day it was actually collected.
 *
 * Read-only. Cached locally so the dashboard and reports keep working offline;
 * a failed fetch never replaces a good cache with an empty one.
 */
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import { isAppOffline } from '@/hooks/use-network-status';
import { isLocalOnlyMode } from '@/lib/subscription-lock';
import { getCurrentUserId } from '../supabase-store';
import type { ProfitPartialRefundInput, ProfitPaymentInput, ProfitWriteoffInput } from '../profit-engine';

const sb = supabase;

export interface ProfitLedger {
  payments: ProfitPaymentInput[];
  cashDetails?: Array<{ debtId: string; cash: number; settled: number; down: boolean }>;
  writeoffs: ProfitWriteoffInput[];
  /**
   * F-27 / D-06: FX differences of foreign-currency debt payments credited at the invoice rate (USD, > 0 gain, < 0 loss).
   * Reported on their own line at the bottom of the net result — never part of sales profit, never shared with partners.
   * Empty until migration 20261123071000 is applied.
   */
  fxDifferences: Array<{ date: string; amountUsd: number }>;
  /**
   * Inventory valuation adjustments (purchase return / cancel / edit: the stock left at a cost other than its average).
   * The official period close adds them to the net result (_inventory_valuation_for_period); the reports show the same
   * line (owner 2026-12-06, ACC-08). USD, > 0 gain, < 0 loss. Empty when they cannot be read.
   */
  inventoryAdjustments?: Array<{ date: string; amountUsd: number }>;
  /**
   * Partial refunds written by refund_invoice_partial_atomic in the activity log (owner 2026-12-06, ACC-09): the amount
   * returned and its real day, for the returns report. Empty when they cannot be read.
   */
  partialRefunds?: Array<{
    invoiceNumber: string; date: string; amountUsd: number; profitReduction?: number | null;
    /** Part taken off the open debt of a credit invoice (`debt_reduced`); null when the log has none (D-47). */
    debtReduced?: number | null;
    /** Units returned in invoice-line units (`restored_units`); checks the stock movements below (D-47). */
    restoredUnits?: number | null;
    /** The lines it returned (`returned_lines`, server since 20261207130000); null on older logs. */
    returnedLines?: Array<{ lineId: string | null; productId: string | null; productName: string | null; quantity: number; netRevenue: number; profit: number }> | null;
  }>;
  /**
   * Products returned by each partial refund (stock_movements of type partial_refund, same timestamp as the log row): the
   * products report dates its returns with them (D-47). Only stock-tracked products have one. Empty when unreadable.
   */
  refundMovements?: Array<{ invoiceNumber: string; productId: string; quantity: number; date: string }>;
  /** Original sale profit and refund day per invoice (audit F5). Empty when the records cannot be read. */
  profitSnapshots?: Array<{ invoiceId: string; grossProfit: number; recordedAt: string; reversedAt: string | null }>;
  /** When the ledger was last fetched from the server; 0 if never. */
  fetchedAt: number;
  /**
   * Optional sections the last fetch could NOT read (review of 1.5.307, Gemini B): they hold the previous saved copy of the
   * same user (or nothing if none), never a silent empty list. The reports show a notice while this is not empty.
   */
  staleSections?: LedgerOptionalSection[];
  /**
   * The CORE sections (debts, debt payments, write-offs) of this ledger (audit 2026-12-08). 'fresh' (or absent) = read from
   * the server; 'cached' = the server could not be read and this is the saved copy of `fetchedAt`; 'unavailable' = could not
   * be read and there is no saved copy: collections and write-offs are missing, the profit figures are incomplete. The
   * reports and the dashboard say so (was: a silent empty list on a first open, an old copy shown as current).
   */
  coreStatus?: LedgerCoreStatus;
}

export type LedgerCoreStatus = 'fresh' | 'cached' | 'unavailable';

/** Sections read apart from the payments and write-offs: a failure in one never blocks the ledger. */
export type LedgerOptionalSection = 'profitSnapshots' | 'inventoryAdjustments' | 'partialRefunds' | 'refundMovements';

const CACHE_KEY = 'posflow_profit_ledger_v1';
const CACHE_TTL_MS = 20000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

/** Source types the official period close counts (_inventory_valuation_for_period). */
export const INVENTORY_ADJUSTMENT_SOURCES = ['purchase_return', 'purchase_cancel', 'purchase_edit'] as const;

const EMPTY_LEDGER: ProfitLedger = { payments: [], writeoffs: [], fxDifferences: [], fetchedAt: 0 };

let memoryLedger: ProfitLedger | null = null;
let memoryUserId: string | null = null;
const inflightByUser = new Map<string, Promise<ProfitLedger>>();
const listeners = new Set<(ledger: ProfitLedger) => void>();

/**
 * Called with every ledger a background fetch produces: the fresh one, or the saved copy marked 'cached' / 'unavailable'
 * when the fetch failed — so a screen that opened on the saved copy learns about it (audit 2026-12-08). Returns unsubscribe.
 */
export function onProfitLedgerChange(listener: (ledger: ProfitLedger) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notifyLedger(ledger: ProfitLedger): void {
  for (const l of [...listeners]) {
    try { l(ledger); } catch (e) { console.warn('[ProfitLedger] listener failed:', e); }
  }
}

/**
 * The ledger to serve when the server fetch failed: the same user's copy SAVED ON THE DEVICE marked 'cached' (with its real
 * `fetchedAt`; the memory copy may have been invalidated to 0), or an empty ledger marked 'unavailable' when there is none.
 * Kept in memory only (the saved copy on disk is unchanged).
 */
export function markFetchFailure(saved: ProfitLedger): ProfitLedger {
  return saved.fetchedAt > 0 ? { ...saved, coreStatus: 'cached' } : { ...EMPTY_LEDGER, coreStatus: 'unavailable' };
}

/**
 * Whether the Dashboard announces the ledger state (one in-app toast per state). Owner decision 2026-12-08 (D-50): no toast
 * during a normal offline period (offline-first: the saved copy is expected; Reports still shows its dated notice); a fetch
 * that FAILED while online is announced, once per state. `last` = the state already announced; 'fresh' clears it.
 */
export function ledgerToastDecision(
  status: LedgerCoreStatus | undefined, offline: boolean, last: LedgerCoreStatus | null,
): { show: LedgerCoreStatus | null; last: LedgerCoreStatus | null } {
  if (!status || status === 'fresh') return { show: null, last: null };
  if (offline || last === status) return { show: null, last };
  return { show: status, last: status };
}

interface CachedLedger extends ProfitLedger { userId: string }

export function loadProfitLedgerLocally(): ProfitLedger {
  const userId = getCurrentUserId();
  if (memoryLedger && memoryUserId === userId) return memoryLedger;
  return readSavedLedger(userId);
}

/** The copy saved on this device for this user (never another user's), or the empty ledger. */
function readSavedLedger(userId: string | null): ProfitLedger {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return EMPTY_LEDGER;
    const parsed = JSON.parse(raw) as CachedLedger;
    if (!parsed || parsed.userId !== userId) return EMPTY_LEDGER;
    if (!Array.isArray(parsed.payments) || !Array.isArray(parsed.writeoffs)) return EMPTY_LEDGER;
    return {
      payments: parsed.payments,
      cashDetails: Array.isArray(parsed.cashDetails) ? parsed.cashDetails : undefined,
      writeoffs: parsed.writeoffs,
      fxDifferences: Array.isArray(parsed.fxDifferences) ? parsed.fxDifferences : [],
      profitSnapshots: Array.isArray(parsed.profitSnapshots) ? parsed.profitSnapshots : [],
      inventoryAdjustments: Array.isArray(parsed.inventoryAdjustments) ? parsed.inventoryAdjustments : [],
      partialRefunds: Array.isArray(parsed.partialRefunds) ? parsed.partialRefunds : [],
      refundMovements: Array.isArray(parsed.refundMovements) ? parsed.refundMovements : [],
      fetchedAt: Number(parsed.fetchedAt) || 0,
      staleSections: Array.isArray(parsed.staleSections) ? parsed.staleSections : [],
      coreStatus: parsed.coreStatus === 'cached' || parsed.coreStatus === 'unavailable' ? parsed.coreStatus : 'fresh',
    };
  } catch {
    return EMPTY_LEDGER;
  }
}

function saveLedger(userId: string, ledger: ProfitLedger): void {
  memoryLedger = ledger;
  memoryUserId = userId;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ...ledger, userId } satisfies CachedLedger));
  } catch (e) {
    console.warn('[ProfitLedger] cache save failed:', e);
  }
}

export function invalidateProfitLedgerCache(): void {
  if (memoryLedger) memoryLedger = { ...memoryLedger, fetchedAt: 0 };
}

/** Reads every row of a table (optionally only rows whose `filter.column` is in `filter.values`); throws on any error. */
async function fetchAllRows(table: string, columns: string, filter?: { column: string; values: string[] }): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const base = sb.from(table as keyof Database['public']['Tables']).select(columns);
    const { data, error } = await (filter ? base.in(filter.column as never, filter.values as never) : base).range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

/**
 * Review of 1.5.307 (Gemini B): an optional section that failed to load keeps the previous saved copy of the same user and is
 * marked stale. Was `.catch(() => [])` and the empty list overwrote the cache: one failed read of the activity log dropped
 * every partial refund from the reports (sales and profit of their days) until the next good fetch.
 */
export function keepCachedSections(fresh: ProfitLedger, previous: ProfitLedger, failed: LedgerOptionalSection[]): ProfitLedger {
  if (failed.length === 0) return { ...fresh, staleSections: [] };
  const out: ProfitLedger = { ...fresh, staleSections: [...failed] };
  for (const key of failed) out[key] = (previous[key] ?? []) as never;
  return out;
}

async function fetchLedger(userId: string): Promise<ProfitLedger> {
  const failed: LedgerOptionalSection[] = [];
  const optional = (section: LedgerOptionalSection, read: Promise<Record<string, unknown>[]>) => read.catch((err) => {
    console.warn(`[ProfitLedger] ${section} could not be read, keeping the saved copy:`, err);
    failed.push(section);
    return [] as Record<string, unknown>[];
  });
  // Original profit records: read separately so a failure never blocks the payments and write-offs.
  const snapshotRows = await optional('profitSnapshots', fetchAllRows('profit_records', 'invoice_id, gross_profit, revenue, recorded_at, is_reversed, reversed_at'));
  // Read apart too: neither may block the payments and write-offs.
  const [valuationRows, partialRefundRows, movementRows] = await Promise.all([
    optional('inventoryAdjustments', fetchAllRows('inventory_valuation_adjustments', 'variance_usd, created_at, source_type',
      { column: 'source_type', values: [...INVENTORY_ADJUSTMENT_SOURCES] })),
    optional('partialRefunds', fetchAllRows('activity_log', 'entity_name, metadata, created_at', { column: 'action_type', values: ['partial_refund'] })),
    optional('refundMovements', fetchAllRows('stock_movements', 'invoice_number, product_id, quantity_delta, created_at', { column: 'movement_type', values: ['partial_refund'] })),
  ]);
  const [debts, payments, writeoffs] = await Promise.all([
    fetchAllRows('debts', 'id, invoice_id, is_cash_debt'),
    // '*' on purpose: settled_amount / fx_difference_usd exist only after the FX migration is applied.
    fetchAllRows('debt_payments', '*'),
    // '*' on purpose: loss_amount exists only after the Phase 2 migration is applied.
    fetchAllRows('debt_writeoffs', '*'),
  ]);

  const invoiceOfDebt = new Map<string, string | null>();
  for (const d of debts) {
    const isCashDebt = d.is_cash_debt === true;
    invoiceOfDebt.set(String(d.id), isCashDebt ? null : (d.invoice_id ? String(d.invoice_id) : null));
  }

  const ledger: ProfitLedger = {
    cashDetails: payments.map(p => ({
      debtId: String(p.debt_id),
      cash: (p.payment_method || 'cash') === 'cash' ? Number(p.amount) || 0 : 0,
      settled: Number(p.settled_amount) || Number(p.amount) || 0,
      down: String(p.operation_id).endsWith(':down'),
    })),
    payments: payments
      .map(p => ({
        invoiceId: invoiceOfDebt.get(String(p.debt_id)) ?? '',
        // What the payment removed from the debt (invoice-rate credit); the cash amount for legacy rows.
        amount: Number(p.settled_amount) > 0 ? Number(p.settled_amount) : (Number(p.amount) || 0),
        date: String(p.created_at ?? ''),
      }))
      .filter(p => p.invoiceId && p.amount > 0 && p.date),
    writeoffs: writeoffs
      .map(w => {
        const debtId = w.debt_id ? String(w.debt_id) : '';
        // The write-off row keeps the invoice number in `notes`; the debt row is the fallback.
        const fromDebt = debtId && invoiceOfDebt.has(debtId) ? invoiceOfDebt.get(debtId) : undefined;
        const invoiceId = fromDebt !== undefined ? fromDebt : (w.notes ? String(w.notes) : null);
        const loss = w.loss_amount;
        return {
          invoiceId,
          amount: Number(w.amount) || 0,
          date: String(w.written_off_at ?? w.created_at ?? ''),
          lossAmount: loss === null || loss === undefined ? null : Number(loss),
        };
      })
      .filter(w => w.amount > 0 && w.date),
    fxDifferences: payments
      .map(p => ({ date: String(p.created_at ?? ''), amountUsd: Number(p.fx_difference_usd) || 0 }))
      .filter(f => f.date && f.amountUsd !== 0),
    profitSnapshots: snapshotRows
      .map(r => ({
        invoiceId: String(r.invoice_id ?? ''),
        grossProfit: Number(r.gross_profit) || 0,
        recordedAt: String(r.recorded_at ?? ''),
        reversedAt: r.reversed_at ? String(r.reversed_at) : null,
        revenue: r.revenue == null ? undefined : Number(r.revenue),
      }))
      // D-12: only the original sale row is a snapshot; partial-refund rows have negative revenue.
      .filter(r => r.invoiceId && !(typeof r.revenue === 'number' && r.revenue < 0))
      .map(({ revenue: _rev, ...r }) => r),
    inventoryAdjustments: valuationRows
      .map(r => ({ date: String(r.created_at ?? ''), amountUsd: Number(r.variance_usd) || 0 }))
      .filter(r => r.date && r.amountUsd !== 0),
    partialRefunds: partialRefundRows
      .map(r => {
        const meta = (r.metadata && typeof r.metadata === 'object' ? r.metadata : {}) as {
          invoice_number?: unknown; refund_amount?: unknown; profit_reduction?: unknown; debt_reduced?: unknown; restored_units?: unknown;
          returned_lines?: unknown;
        };
        const orNull = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
        return {
          invoiceNumber: String(meta.invoice_number ?? r.entity_name ?? ''), date: String(r.created_at ?? ''), amountUsd: Number(meta.refund_amount) || 0,
          // Profit the refund took back (server, since 20261124080700); null when an older log has none.
          profitReduction: orNull(meta.profit_reduction),
          debtReduced: orNull(meta.debt_reduced),
          restoredUnits: orNull(meta.restored_units),
          returnedLines: Array.isArray(meta.returned_lines)
            ? (meta.returned_lines as Array<Record<string, unknown>>).map(l => ({
              lineId: l.line_id == null ? null : String(l.line_id),
              productId: l.product_id == null ? null : String(l.product_id),
              productName: l.product_name == null ? null : String(l.product_name),
              quantity: Number(l.quantity) || 0,
              netRevenue: Number(l.net_revenue) || 0,
              profit: Number(l.profit) || 0,
            }))
            : null,
        };
      })
      .filter(r => r.invoiceNumber && r.date && r.amountUsd > 0),
    refundMovements: movementRows
      .map(m => ({
        invoiceNumber: String(m.invoice_number ?? ''), productId: String(m.product_id ?? ''),
        quantity: Number(m.quantity_delta) || 0, date: String(m.created_at ?? ''),
      }))
      .filter(m => m.invoiceNumber && m.productId && m.date && m.quantity > 0),
    fetchedAt: Date.now(),
    coreStatus: 'fresh',
  };

  // Same user's saved copy (loadProfitLedgerLocally checks the user) for any section that failed above
  if (getCurrentUserId() !== userId) return EMPTY_LEDGER;
  const merged = keepCachedSections(ledger, loadProfitLedgerLocally(), failed);
  saveLedger(userId, merged);
  return merged;
}

/**
 * Cached ledger when fresh, otherwise a server fetch that falls back to the
 * cache. In local-only and guest modes there is no server ledger: collected
 * amounts then count as paid on the sale day, which is the documented fallback.
 */
export async function loadProfitLedgerCloud(): Promise<ProfitLedger> {
  const userId = getCurrentUserId();
  const local = loadProfitLedgerLocally();
  if (!userId || isLocalOnlyMode()) return local;
  if (isAppOffline()) return markFetchFailure(local.fetchedAt > 0 ? local : readSavedLedger(userId));
  if (local.fetchedAt > 0 && Date.now() - local.fetchedAt < CACHE_TTL_MS) return local;

  let inflight = inflightByUser.get(userId);
  if (!inflight) {
    inflight = fetchLedger(userId)
      .catch(err => {
        // A core section (debts / payments / write-offs) could not be read: serve the saved copy said out loud, or an
        // empty ledger marked unavailable (audit 2026-12-08; was the same copy with no mark, a silent empty first open).
        console.warn('[ProfitLedger] fetch failed, serving cache:', err);
        if (getCurrentUserId() !== userId) return EMPTY_LEDGER;
        const marked = markFetchFailure(readSavedLedger(userId));
        memoryLedger = marked;
        memoryUserId = userId;
        return marked;
      })
      .then(ledger => {
        if (getCurrentUserId() !== userId) return EMPTY_LEDGER;
        notifyLedger(ledger);
        return ledger;
      })
      .finally(() => { inflightByUser.delete(userId); });
    inflightByUser.set(userId, inflight);
  }
  // Instant open on a weak network: a saved ledger is shown at once and the fresh one is saved in the background
  // for the next view. Only a device with no saved ledger waits for the server.
  if (local.fetchedAt > 0) return local;
  return inflight;
}

/** The ledger's partial refunds as profit-engine input: each lowers sales and profit on its own day (D-12, D-38 (2)). */
export function partialRefundsForEngine(ledger: ProfitLedger | undefined): ProfitPartialRefundInput[] {
  return (ledger?.partialRefunds ?? []).map(r => ({
    invoiceId: r.invoiceNumber, date: r.date, amountWithTax: r.amountUsd, profitReduction: r.profitReduction ?? null,
    debtReduced: r.debtReduced ?? null,
  }));
}

/**
 * Adds the original sale profit and the refund day to each invoice (audit F5, 2026-11-24).
 * The engine uses them to keep a sale in an earlier period when it was refunded later.
 */
export function withProfitSnapshots<T extends { id: string; invoiceNumber?: string }>(
  invoices: T[],
  ledger: ProfitLedger | undefined,
): Array<T & { originalProfit: number | null; refundedAt: string | null }> {
  const latest = new Map<string, { grossProfit: number; recordedAt: string; reversedAt: string | null }>();
  for (const snap of ledger?.profitSnapshots ?? []) {
    const current = latest.get(snap.invoiceId);
    // Earliest row = the original sale snapshot (older caches may still hold refund rows, which came later).
    if (!current || snap.recordedAt < current.recordedAt) latest.set(snap.invoiceId, snap);
  }
  return invoices.map(inv => {
    const snap = latest.get(inv.id) ?? (inv.invoiceNumber ? latest.get(inv.invoiceNumber) : undefined);
    return { ...inv, originalProfit: snap ? snap.grossProfit : null, refundedAt: snap?.reversedAt ?? null };
  });
}
