/**
 * Profit engine: the single definition of sales, realized profit, pending
 * profit, bad-debt loss and net profit used by the dashboard, the reports and
 * (mirrored in SQL) the accounting period close.
 *
 * Owner-approved definition (Phase 2 of the accounting remediation):
 *   - Sales            = invoice totals excluding tax, cash and credit, on the sale day.
 *   - Realized profit  = cash invoice: full profit on the sale day.
 *                        credit invoice: profit x (amount paid / invoice total),
 *                        booked on the day each amount was paid. Amounts paid
 *                        without a dated payment record count as paid on the sale day.
 *   - Pending profit   = profit x (remaining / total) for every open debt.
 *                        Shown separately, never part of net profit.
 *   - Bad-debt loss    = written-off amount minus its pending profit, on the
 *                        write-off day (the pending profit is cancelled, not a loss).
 *   - Net profit       = realized profit - expenses - bad-debt loss.
 *
 * This file is pure: no storage, no network, no React. All amounts are in the
 * base currency (USD) exactly as stored on the invoice.
 */

export interface ProfitInvoiceInput {
  /** Original sale profit from the profit records. Kept because a refund zeroes the stored profit (audit F5). */
  originalProfit?: number | null;
  /** When the invoice was refunded (from the profit record). A refund after a period end does not change that period. */
  refundedAt?: string | null;
  /** Invoice number: the key debts and write-offs refer to. */
  id: string;
  type?: string;
  status?: string;
  paymentType?: string;
  total: number;
  taxAmount?: number;
  /** Tax rate in percent; splits a refunded amount into net and tax when nothing is left on the invoice. */
  taxRate?: number;
  profit?: number;
  /** Total collected so far on a credit invoice (down payment + later payments). */
  debtPaid?: number;
  /** Amount collected at sale time, when the server recorded it. Diagnostic only. */
  paidAtSale?: number | null;
  createdAt: string;
  updatedAt?: string;
}

export interface ProfitPaymentInput {
  invoiceId: string;
  amount: number;
  /** When the payment was received. */
  date: string;
}

/** A partial refund of an invoice (server activity log `partial_refund`). */
export interface ProfitPartialRefundInput {
  invoiceId: string;
  /** When the refund was made. */
  date: string;
  /** Amount returned, on the same basis as the invoice total (tax included). */
  amountWithTax: number;
  /** Profit the refund took back (server `profit_reduction`; negative when the profit went up). Null = not recorded. */
  profitReduction?: number | null;
  /**
   * Credit invoice: part of the amount taken off the open debt (server `debt_reduced`); the rest came out of what had
   * been collected. Null = not recorded: then the server rule is replayed (min(amount, debt open at that moment)).
   */
  debtReduced?: number | null;
}

export interface ProfitWriteoffInput {
  /** Invoice number, or null/empty for a cash loan with no invoice. */
  invoiceId?: string | null;
  amount: number;
  date: string;
  /** Loss stored by the server at write-off time; preferred over recomputing. */
  lossAmount?: number | null;
}

export interface ProfitExpenseInput {
  amount: number;
  date: string;
  isReversed?: boolean;
  /** When the expense was reversed. Needed so earlier periods keep it (audit U6, 2026-11-24). */
  reversedAt?: string | null;
}

/**
 * A refunded invoice whose refund day and original profit are known (profit_records): it is a sale on its sale day and a
 * refund on its refund day, like the server's accounting events (D-12, D-38 (2); review of 1.5.305 #1: the refund day
 * showed 0 instead of the refund, so the days did not add up to the period). Without them it stays out (KD-10).
 */
export function hasDatedFullRefund(inv: { status?: string; refundedAt?: string | null; originalProfit?: number | null }): boolean {
  return inv.status === 'refunded' && Boolean(inv.refundedAt) && inv.originalProfit !== null && inv.originalProfit !== undefined;
}

/** Is the invoice a sale of its sale day? (a refunded one with a dated refund is: its refund lands on its own day, D-12) */
export function isCountedAsOf(inv: ProfitInvoiceInput, _range?: ProfitRange, _dayOf: (value: string) => string = defaultDayOf): boolean {
  if (inv.type && inv.type !== 'sale' && inv.type !== 'maintenance') return false;
  return isCountedInvoice(inv) || hasDatedFullRefund(inv);
}

/**
 * An expense counts for a period ending on `rangeTo` unless it was reversed on or before that day.
 * A reversal after the period end does not remove the expense from that period.
 */
export function expenseIsCounted(
  e: { isReversed?: boolean; is_reversed?: boolean; reversedAt?: string | null },
  rangeTo: string | undefined,
  dayOf: (value: string) => string,
): boolean {
  // Cloud expenses carry the flag as `is_reversed` (expenses-cloud.ts). Reading only `isReversed` counted reversed expenses
  // in the Reports expense total and net profit (found by plan J-04, 2026-11-26).
  if (!(e.isReversed ?? e.is_reversed)) return true;
  if (!e.reversedAt || !rangeTo) return false;
  return dayOf(e.reversedAt) > rangeTo;
}

export interface ProfitRange {
  /** Inclusive local day, YYYY-MM-DD. Omit for "from the beginning". */
  from?: string;
  /** Inclusive local day, YYYY-MM-DD. Omit for "until now". */
  to?: string;
}

export interface ProfitEngineInput {
  invoices: ProfitInvoiceInput[];
  payments?: ProfitPaymentInput[];
  writeoffs?: ProfitWriteoffInput[];
  /** Partial refunds: each lowers sales and profit on its own day; the sale day keeps the sale (D-12, D-38 (2)). */
  partialRefunds?: ProfitPartialRefundInput[];
  expenses?: ProfitExpenseInput[];
  range?: ProfitRange;
  /** Turns a stored timestamp into a local YYYY-MM-DD day. */
  dayOf?: (value: string) => string;
  /**
   * Report filters (cashier, payment type...). Invoices that fail it are left
   * out of every figure, and so are the write-offs that belong to them.
   */
  invoiceFilter?: (invoice: ProfitInvoiceInput) => boolean;
}

export interface ProfitDay {
  date: string;
  sales: number;
  /** The same day's invoice totals including tax (the sales figure shown in reports, owner decision 2026-11-26). */
  salesWithTax: number;
  orders: number;
  realizedProfit: number;
  expenses: number;
  badDebtLoss: number;
  netProfit: number;
}

export interface ProfitSummary {
  /** Invoice totals excluding tax, for invoices sold in the range. */
  sales: number;
  /** The same invoices including tax. */
  salesWithTax: number;
  orders: number;
  realizedProfit: number;
  /** Part of realizedProfit that came from cash invoices. */
  realizedFromCash: number;
  /** Part that came from amounts paid on credit invoices on the sale day. */
  realizedFromDownPayments: number;
  /** Part that came from later, dated debt payments. */
  realizedFromCollections: number;
  /** Profit still waiting on open debts sold up to the end of the range. */
  pendingProfit: number;
  expenses: number;
  badDebtLoss: number;
  /** Pending profit cancelled by write-offs in the range (not a loss). */
  cancelledPendingProfit: number;
  netProfit: number;
  /** Paid amounts with no dated record that exceed the recorded down payment. */
  undatedCollections: number;
  days: ProfitDay[];
  /**
   * Each invoice's share of `sales` / `salesWithTax` / `orders` in the range: its sale when sold in the range, minus its
   * partial refunds made in the range (D-47). Lists grouped by customer add these up, so they match the sales card.
   * `realizedProfit` = its share of the realized profit in the range (sale day, collections, refunds; review of 1.5.305),
   * so lists grouped by cashier add up to the profit card.
   */
  invoiceSales: { id: string; sales: number; salesWithTax: number; orders: number; realizedProfit: number }[];
  /**
   * The same figures one row per MOVEMENT, on its own day (audit of 2026-12-08): the sale on its sale day, each refund
   * (partial or full) and each dated collection on its day. Per invoice they add up to `invoiceSales`, so to the cards.
   * The sales export and the detailed list use these rows (a refund of an earlier sale is its own dated row).
   */
  invoiceMovements: InvoiceMovement[];
}

export interface InvoiceMovement {
  id: string;
  kind: 'sale' | 'refund' | 'collection';
  day: string;
  sales: number;
  salesWithTax: number;
  /** 1 for the sale, 0 otherwise. */
  orders: number;
  realizedProfit: number;
  /** Collection: the amount collected; 0 otherwise. */
  collected: number;
}

export interface InvoiceProfitTimeline {
  saleDay: string;
  revenue: number;
  revenueWithTax: number;
  isCredit: boolean;
  /** Profit realized on the sale day. */
  saleDayProfit: number;
  /** Profit realized by each dated payment. */
  collections: { day: string; amount: number; profit: number }[];
  writeoff: { day: string; amount: number; cancelledPending: number; loss: number } | null;
  pendingProfit: number;
  undatedCollections: number;
  /**
   * Inputs needed to value the pending profit as of a given day (audit F6, 2026-11-24). `steps` = the invoice state after
   * the sale and after each payment / partial refund (credit invoice with partial refunds, D-47): the state of the last
   * step on or before the day gives its pending profit.
   */
  pendingBase: {
    total: number; profit: number; paidTotal: number; isWrittenOff: boolean;
    steps?: { day: string; total: number; profit: number; paid: number }[];
  };
  /**
   * Partial refunds, each on its own day (negative revenue, D-12 / D-38 (2)). Profit = the realized-profit change of that
   * day: the profit taken back on a cash invoice; on a credit invoice profit x collected / total after minus before (D-47).
   */
  refunds: { day: string; revenue: number; revenueWithTax: number; profit: number }[];
}

/** Pending profit of an invoice as of `to`: payments dated after `to` have not happened yet for that period. */
function pendingProfitAsOf(t: InvoiceProfitTimeline, to?: string): number {
  if (!t.isCredit) return 0;
  if (!to) return t.pendingProfit;
  if (t.writeoff && t.writeoff.day <= to) return 0;
  const steps = t.pendingBase.steps;
  if (steps && steps.length > 0) {
    let state: (typeof steps)[number] | null = null;
    for (const s of steps) if (s.day <= to) state = s;
    if (!state || state.total <= 0) return 0;
    return state.profit * (Math.max(0, state.total - clamp(state.paid, 0, state.total)) / state.total);
  }
  const { total, profit, paidTotal } = t.pendingBase;
  if (total <= 0) return 0;
  const laterCollections = t.collections.filter(c => c.day > to).reduce((sum, c) => sum + c.amount, 0);
  const collectedByEnd = Math.max(0, paidTotal - laterCollections);
  const unpaidAtEnd = Math.max(0, total - collectedByEnd);
  return profit * (unpaidAtEnd / total);
}

const round8 = (value: number): number => Math.round((value + Number.EPSILON) * 1e8) / 1e8;

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Local YYYY-MM-DD of a timestamp; plain dates pass through untouched. */
export function defaultDayOf(value: string): string {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Refunded and cancelled invoices never count; written-off ones still count as sales. */
export function isCountedInvoice(invoice: { status?: string; type?: string }): boolean {
  if (invoice.status === 'refunded' || invoice.status === 'cancelled') return false;
  if (invoice.type && invoice.type !== 'sale' && invoice.type !== 'maintenance') return false;
  return true;
}

const inRange = (day: string, range?: ProfitRange): boolean => {
  if (!day) return false;
  if (range?.from && day < range.from) return false;
  if (range?.to && day > range.to) return false;
  return true;
};

/**
 * Where and when one invoice's profit lands.
 * `payments` and `writeoffs` must already be the ones of this invoice.
 */
export function buildInvoiceProfitTimeline(
  invoice: ProfitInvoiceInput,
  payments: ProfitPaymentInput[] = [],
  writeoffs: ProfitWriteoffInput[] = [],
  dayOf: (value: string) => string = defaultDayOf,
  partialRefunds: ProfitPartialRefundInput[] = [],
): InvoiceProfitTimeline {
  const total = num(invoice.total);
  const profit = num(invoice.profit);
  const saleDay = dayOf(invoice.createdAt);
  const revenueWithTax = total;
  const revenue = total - num(invoice.taxAmount);
  const isCredit = invoice.paymentType === 'debt';

  const datedRefunds = datedPartialRefunds(invoice, partialRefunds, dayOf, hasDatedFullRefund(invoice) ? String(invoice.refundedAt) : null);
  if (isCredit && datedRefunds) return creditTimelineWithRefunds(invoice, datedRefunds, payments, writeoffs, dayOf);

  if (!isCredit) {
    const dated = datedRefunds;
    if (dated) {
      return {
        saleDay, revenue: dated.originalRevenue, revenueWithTax: dated.originalWithTax, isCredit,
        saleDayProfit: dated.originalProfit,
        collections: [], writeoff: null, pendingProfit: 0, undatedCollections: 0,
        pendingBase: { total, profit, paidTotal: 0, isWrittenOff: false },
        refunds: dated.refunds,
      };
    }
  }

  if (!isCredit || total <= 0) {
    return {
      saleDay, revenue, revenueWithTax, isCredit,
      saleDayProfit: profit,
      collections: [], writeoff: null, pendingProfit: 0, undatedCollections: 0,
      pendingBase: { total, profit, paidTotal: 0, isWrittenOff: false },
      refunds: [],
    };
  }

  const share = (amount: number): number => profit * (amount / total);

  const dated = payments
    .map(p => ({ day: dayOf(p.date), amount: Math.max(0, num(p.amount)), at: p.date }))
    .filter(p => p.amount > 0 && p.day)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const datedSum = dated.reduce((s, p) => s + p.amount, 0);

  // What the invoice itself says was collected is the authority; dated
  // records can only raise it (a payment synced before the invoice refreshed).
  const paidByInvoice = invoice.status === 'paid' ? total : clamp(num(invoice.debtPaid), 0, total);
  const paidTotal = Math.max(paidByInvoice, Math.min(total, datedSum));

  // Dated payments are honoured in order, never beyond what was collected.
  let datedBudget = paidTotal;
  const collections: InvoiceProfitTimeline['collections'] = [];
  for (const p of dated) {
    const amount = Math.min(p.amount, datedBudget);
    if (amount <= 0) break;
    datedBudget -= amount;
    collections.push({ day: p.day, amount, profit: share(amount) });
  }
  // Whatever was collected without a dated record counts as paid on the sale day.
  const saleDayPaid = Math.max(0, datedBudget);
  const knownDownPayment = invoice.paidAtSale === null || invoice.paidAtSale === undefined
    ? null
    : clamp(num(invoice.paidAtSale), 0, total);
  const undatedCollections = knownDownPayment === null ? 0 : Math.max(0, saleDayPaid - knownDownPayment);

  const unpaid = Math.max(0, total - paidTotal);
  const isWrittenOff = invoice.status === 'written_off' || writeoffs.length > 0;

  const writeoff = isWrittenOff ? writeoffOf(invoice, writeoffs, unpaid, share, dayOf) : null;

  return {
    saleDay, revenue, revenueWithTax, isCredit,
    saleDayProfit: share(saleDayPaid),
    collections,
    writeoff,
    pendingProfit: isWrittenOff ? 0 : share(unpaid),
    undatedCollections,
    pendingBase: { total, profit, paidTotal, isWrittenOff },
    refunds: [],
  };
}

/** An invoice's partial refunds, dated: the sale before them and each refund's amount, profit reduction and debt part. */
interface DatedRefunds {
  originalWithTax: number;
  originalRevenue: number;
  originalProfit: number;
  taxShare: number;
  /** `full`: the full refund, after which nothing is left on the invoice (D-12). */
  events: { day: string; at: string; amount: number; reduction: number; debtReduced: number | null; full: boolean }[];
  refunds: InvoiceProfitTimeline['refunds'];
}

/** The write-off of the unpaid part: its pending profit is cancelled, the rest is a loss (stored loss preferred). */
function writeoffOf(
  invoice: ProfitInvoiceInput,
  writeoffs: ProfitWriteoffInput[],
  unpaid: number,
  share: (amount: number) => number,
  dayOf: (value: string) => string,
): InvoiceProfitTimeline['writeoff'] {
  if (unpaid <= 0) return null;
  const recorded = writeoffs.reduce((s, w) => s + Math.max(0, num(w.amount)), 0);
  const amount = recorded > 0 ? Math.min(recorded, unpaid) : unpaid;
  const cancelledPending = share(amount);
  const storedLoss = writeoffs.length === 1 && writeoffs[0].lossAmount !== null && writeoffs[0].lossAmount !== undefined
    ? num(writeoffs[0].lossAmount)
    : null;
  const lastWriteoff = writeoffs.length > 0
    ? writeoffs.reduce((latest, w) => (w.date > latest.date ? w : latest))
    : null;
  return {
    day: dayOf(lastWriteoff?.date || invoice.updatedAt || invoice.createdAt),
    amount,
    cancelledPending,
    loss: storedLoss !== null ? storedLoss : amount - cancelledPending,
  };
}

/**
 * A credit invoice with partial refunds (D-47), replayed like the server's accounting events (_invoice_accounting_state):
 * the realized profit is always profit x collected / total of the invoice as it stands, and every change lands on its
 * own day. Start = the sale (total and profit before any refund, collected = what was paid without a dated record);
 * a payment raises collected; a partial refund lowers total by its amount, profit by its reduction, and collected by the
 * part not taken off the debt (amount - debt_reduced; refund_invoice_partial_atomic takes min(amount, open debt) off the
 * debt first). Each event's realized profit = the state after minus the state before.
 */
function creditTimelineWithRefunds(
  invoice: ProfitInvoiceInput,
  dated: DatedRefunds,
  payments: ProfitPaymentInput[],
  writeoffs: ProfitWriteoffInput[],
  dayOf: (value: string) => string,
): InvoiceProfitTimeline {
  const total = num(invoice.total);
  const profit = num(invoice.profit);
  const saleDay = dayOf(invoice.createdAt);
  const paidNow = invoice.status === 'paid' ? total : clamp(num(invoice.debtPaid), 0, total);
  const pays = payments
    .map(p => ({ day: dayOf(p.date), at: p.date, amount: Math.max(0, num(p.amount)) }))
    .filter(p => p.amount > 0 && p.day);

  type Ev = { kind: 'pay'; day: string; at: string; amount: number } | { kind: 'refund'; day: string; at: string; index: number };
  const events: Ev[] = [
    ...pays.map(p => ({ kind: 'pay' as const, ...p })),
    ...dated.events.map((e, index) => ({ kind: 'refund' as const, day: e.day, at: e.at, index })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  // Replays the events from a sale-day collected amount; a refund with no recorded debt_reduced follows the server rule.
  // `skipSaleInstant`: payments stamped at the sale's own instant (the down payment's `:down` row, written in the sale's
  // transaction) are already in the sale-day amount.
  const saleInstant = Date.parse(invoice.createdAt);
  const atSale = (at: string) => at === invoice.createdAt || (!Number.isNaN(saleInstant) && Date.parse(at) === saleInstant);
  const replay = (saleDayPaid: number, budget: number, skipSaleInstant = false) => {
    let T = dated.originalWithTax;
    let P = dated.originalProfit;
    let C = saleDayPaid;
    let left = budget;
    const realized = () => (T > 0 ? P * (clamp(C, 0, T) / T) : 0);
    const saleDayProfit = realized();
    const steps: NonNullable<InvoiceProfitTimeline['pendingBase']['steps']> = [{ day: saleDay, total: T, profit: P, paid: C }];
    const collections: InvoiceProfitTimeline['collections'] = [];
    const refunds: InvoiceProfitTimeline['refunds'] = [];
    let paidOut = 0;
    let payIn = 0;
    for (const ev of events) {
      const before = realized();
      if (ev.kind === 'pay') {
        if (skipSaleInstant && atSale(ev.at)) continue;
        const amount = Math.min(ev.amount, left);
        if (amount <= 0) continue;
        left -= amount;
        payIn += amount;
        C += amount;
        collections.push({ day: ev.day, amount, profit: realized() - before });
      } else {
        const e = dated.events[ev.index];
        if (e.full) {
          // Full refund: the debt is cancelled and what was collected is paid back; nothing stays realized or pending.
          // (refund_invoice_atomic keeps debt_paid, so this pay-back is not added to paidOut: it is still in `paidNow`.)
          T = 0; P = 0; C = 0;
          refunds.push({ day: e.day, revenue: -e.amount * (1 - dated.taxShare), revenueWithTax: -e.amount, profit: realized() - before });
          steps.push({ day: ev.day, total: T, profit: P, paid: C });
          continue;
        }
        const debtCut = e.debtReduced !== null ? clamp(e.debtReduced, 0, e.amount) : Math.min(e.amount, Math.max(0, T - C));
        const paidCut = e.amount - debtCut;
        paidOut += paidCut;
        T -= e.amount;
        P -= e.reduction;
        C = Math.max(0, C - paidCut);
        refunds.push({ day: e.day, revenue: -e.amount * (1 - dated.taxShare), revenueWithTax: -e.amount, profit: realized() - before });
      }
      steps.push({ day: ev.day, total: T, profit: P, paid: C });
    }
    return { saleDayProfit, steps, collections, refunds, paidOut, payIn, end: { T, P, C } };
  };

  // Everything ever collected = collected now + what the refunds paid back. Dated payments are honoured in order within
  // it; the rest was paid on the sale day. Refunds with no recorded debt_reduced depend on that, so settle it twice.
  const datedSum = pays.reduce((s, p) => s + p.amount, 0);
  const knownPaidOut = dated.events.reduce((s, e) => s + (e.debtReduced !== null ? e.amount - clamp(e.debtReduced, 0, e.amount) : 0), 0);
  const missingDebtPart = dated.events.some(e => e.debtReduced === null);
  const recordedAtSale = invoice.paidAtSale === null || invoice.paidAtSale === undefined
    ? null
    : clamp(num(invoice.paidAtSale), 0, dated.originalWithTax);
  let everPaid = Math.min(dated.originalWithTax, Math.max(paidNow + knownPaidOut, datedSum));
  // Without debt_reduced, the current state fits more than one history (more paid at sale and less paid back, or the
  // reverse); the server's paid_at_sale settles it when recorded (its debt_paid starts there).
  let run = missingDebtPart && recordedAtSale !== null
    ? replay(recordedAtSale, datedSum, true)
    : replay(Math.max(0, everPaid - Math.min(datedSum, everPaid)), everPaid);
  for (let i = 0; i < 3 && missingDebtPart && recordedAtSale === null; i++) {
    const next = Math.min(dated.originalWithTax, Math.max(paidNow + run.paidOut, datedSum));
    if (Math.abs(next - everPaid) < 1e-9) break;
    everPaid = next;
    run = replay(Math.max(0, everPaid - Math.min(datedSum, everPaid)), everPaid);
  }

  const saleDayPaid = run.steps[0].paid;
  const knownDownPayment = invoice.paidAtSale === null || invoice.paidAtSale === undefined
    ? null
    : clamp(num(invoice.paidAtSale), 0, dated.originalWithTax);
  const undatedCollections = knownDownPayment === null ? 0 : Math.max(0, saleDayPaid - knownDownPayment);

  const unpaid = Math.max(0, total - paidNow);
  const isWrittenOff = invoice.status === 'written_off' || writeoffs.length > 0;
  const share = (amount: number): number => (total > 0 ? profit * (amount / total) : 0);
  return {
    saleDay,
    revenue: dated.originalRevenue,
    revenueWithTax: dated.originalWithTax,
    isCredit: true,
    saleDayProfit: run.saleDayProfit,
    collections: run.collections,
    writeoff: isWrittenOff ? writeoffOf(invoice, writeoffs, unpaid, share, dayOf) : null,
    pendingProfit: isWrittenOff ? 0 : share(unpaid),
    undatedCollections,
    pendingBase: { total, profit, paidTotal: paidNow, isWrittenOff, steps: run.steps },
    refunds: run.refunds,
  };
}

/**
 * A cash invoice with partial refunds, valued at its sale and then lowered on each refund day (D-12, D-38 (2); external
 * audit 1.5.303 #2: the report used the invoice's CURRENT total and profit, so a refund rewrote the sale day).
 * Sale = current total + every refunded amount; sale profit = the original snapshot (profit_records), else current profit +
 * the recorded reductions. A refund whose log has no profit_reduction takes the unexplained difference, in proportion to
 * its amount. The tax part of an amount follows the invoice's tax share (its rate when nothing is left on the invoice).
 * Credit invoices use the same amounts and reductions, replayed with their collections (creditTimelineWithRefunds, D-47).
 */
function datedPartialRefunds(
  invoice: ProfitInvoiceInput,
  partialRefunds: ProfitPartialRefundInput[],
  dayOf: (value: string) => string,
  fullRefundAt: string | null = null,
): DatedRefunds | null {
  const events = partialRefunds
    .map(r => ({ day: dayOf(r.date), at: r.date, amount: Math.max(0, num(r.amountWithTax)),
      reduction: r.profitReduction === null || r.profitReduction === undefined || !Number.isFinite(Number(r.profitReduction)) ? null : Number(r.profitReduction),
      debtReduced: r.debtReduced === null || r.debtReduced === undefined || !Number.isFinite(Number(r.debtReduced)) ? null : Math.max(0, Number(r.debtReduced)) }))
    .filter(e => e.day && e.amount > 0)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  if (events.length === 0 && !fullRefundAt) return null;

  const total = num(invoice.total);
  const profit = num(invoice.profit);
  const rate = num(invoice.taxRate);
  const taxShare = total > 0 ? clamp(num(invoice.taxAmount) / total, 0, 1) : (rate > 0 ? rate / (100 + rate) : 0);
  const refunded = events.reduce((s, e) => s + e.amount, 0);
  const known = events.reduce((s, e) => s + (e.reduction ?? 0), 0);
  const hasSnapshot = invoice.originalProfit !== null && invoice.originalProfit !== undefined;
  const originalProfit = hasSnapshot ? num(invoice.originalProfit) : profit + known;

  // A fully refunded invoice has its profit zeroed by the refund (and one restored for an earlier period carries its
  // original profit): either way the difference is not a partial-refund effect, so only the recorded reductions count.
  const missing = events.filter(e => e.reduction === null);
  const reversed = invoice.status === 'refunded' || Boolean(invoice.refundedAt);
  const residual = reversed ? 0 : originalProfit - known - profit;
  const missingAmount = missing.reduce((s, e) => s + e.amount, 0);
  const reductionOf = (e: typeof events[number], isLast: boolean): number => {
    if (e.reduction !== null) return e.reduction + (missing.length === 0 && isLast ? residual : 0);
    return missingAmount > 0 ? residual * (e.amount / missingAmount) : 0;
  };

  const originalWithTax = total + refunded;
  const out: DatedRefunds['events'] = events.map((e, i) => ({
    day: e.day, at: e.at, amount: e.amount, reduction: reductionOf(e, i === events.length - 1), debtReduced: e.debtReduced, full: false,
  }));
  // The full refund (refund_invoice_atomic, or the last item through the partial RPC) takes back what was left: the
  // current total (0 when the partials already took everything) and the profit not yet taken back by the partials.
  if (fullRefundAt && dayOf(fullRefundAt)) {
    const takenBack = out.reduce((s, e) => s + e.reduction, 0);
    out.push({ day: dayOf(fullRefundAt), at: fullRefundAt, amount: Math.max(0, total), reduction: originalProfit - takenBack, debtReduced: null, full: true });
    out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  }
  return {
    originalWithTax,
    originalRevenue: originalWithTax * (1 - taxShare),
    originalProfit,
    taxShare,
    events: out,
    refunds: out.map(e => ({
      day: e.day,
      revenueWithTax: -e.amount,
      revenue: -e.amount * (1 - taxShare),
      profit: -e.reduction,
    })),
  };
}

/**
 * Profit realized on one invoice up to now, for invoice lists (detailed sales,
 * cashier performance, maintenance, exports): the full profit of a cash invoice,
 * and only the collected share of a credit invoice. The uncollected share is
 * pending (or cancelled once the debt is written off) and is never counted.
 */
export function realizedProfitToDate(invoice: {
  status?: string;
  type?: string;
  paymentType?: string;
  total?: number;
  profit?: number;
  debtPaid?: number;
}): number {
  if (invoice.status === 'refunded' || invoice.status === 'cancelled') return 0;
  const timeline = buildInvoiceProfitTimeline({
    id: '',
    status: invoice.status,
    paymentType: invoice.paymentType,
    total: num(invoice.total),
    profit: num(invoice.profit),
    debtPaid: num(invoice.debtPaid),
    createdAt: '',
  });
  return round8(timeline.saleDayProfit);
}

export function computeProfitSummary(input: ProfitEngineInput): ProfitSummary {
  const dayOf = input.dayOf ?? defaultDayOf;
  const range = input.range;
  const filter = input.invoiceFilter;

  const paymentsByInvoice = new Map<string, ProfitPaymentInput[]>();
  for (const p of input.payments ?? []) {
    if (!p.invoiceId) continue;
    const list = paymentsByInvoice.get(p.invoiceId);
    if (list) list.push(p); else paymentsByInvoice.set(p.invoiceId, [p]);
  }
  const refundsByInvoice = new Map<string, ProfitPartialRefundInput[]>();
  for (const r of input.partialRefunds ?? []) {
    if (!r.invoiceId) continue;
    const list = refundsByInvoice.get(r.invoiceId);
    if (list) list.push(r); else refundsByInvoice.set(r.invoiceId, [r]);
  }
  const writeoffsByInvoice = new Map<string, ProfitWriteoffInput[]>();
  const looseWriteoffs: ProfitWriteoffInput[] = [];
  for (const w of input.writeoffs ?? []) {
    if (!w.invoiceId) { looseWriteoffs.push(w); continue; }
    const list = writeoffsByInvoice.get(w.invoiceId);
    if (list) list.push(w); else writeoffsByInvoice.set(w.invoiceId, [w]);
  }

  const days = new Map<string, ProfitDay>();
  const dayRow = (date: string): ProfitDay => {
    let row = days.get(date);
    if (!row) {
      row = { date, sales: 0, salesWithTax: 0, orders: 0, realizedProfit: 0, expenses: 0, badDebtLoss: 0, netProfit: 0 };
      days.set(date, row);
    }
    return row;
  };

  let sales = 0;
  let salesWithTax = 0;
  let orders = 0;
  let realizedFromCash = 0;
  let realizedFromDownPayments = 0;
  let realizedFromCollections = 0;
  let pendingProfit = 0;
  let badDebtLoss = 0;
  let cancelledPendingProfit = 0;
  let undatedCollections = 0;

  const knownInvoiceIds = new Set<string>();
  const invoiceSales: ProfitSummary['invoiceSales'] = [];
  const invoiceMovements: InvoiceMovement[] = [];
  for (const rawInvoice of input.invoices) {
    const invoice = rawInvoice;
    knownInvoiceIds.add(invoice.id);
    if (!isCountedAsOf(invoice)) continue;
    if (filter && !filter(invoice)) continue;

    const timeline = buildInvoiceProfitTimeline(
      invoice,
      paymentsByInvoice.get(invoice.id),
      writeoffsByInvoice.get(invoice.id),
      dayOf,
      refundsByInvoice.get(invoice.id),
    );

    const share = { id: invoice.id, sales: 0, salesWithTax: 0, orders: 0, realizedProfit: 0 };
    if (inRange(timeline.saleDay, range)) {
      share.sales += timeline.revenue;
      share.salesWithTax += timeline.revenueWithTax;
      share.orders += 1;
      share.realizedProfit += timeline.saleDayProfit;
      sales += timeline.revenue;
      salesWithTax += timeline.revenueWithTax;
      orders += 1;
      if (timeline.isCredit) realizedFromDownPayments += timeline.saleDayProfit;
      else realizedFromCash += timeline.saleDayProfit;
      undatedCollections += timeline.undatedCollections;
      const row = dayRow(timeline.saleDay);
      row.sales += timeline.revenue;
      row.salesWithTax += timeline.revenueWithTax;
      row.orders += 1;
      row.realizedProfit += timeline.saleDayProfit;
      invoiceMovements.push({ id: invoice.id, kind: 'sale', day: timeline.saleDay, sales: round8(timeline.revenue),
        salesWithTax: round8(timeline.revenueWithTax), orders: 1, realizedProfit: round8(timeline.saleDayProfit), collected: 0 });
    }

    // Partial refunds land on their own day: sales and profit go down there, not on the sale day.
    for (const r of timeline.refunds) {
      if (!inRange(r.day, range)) continue;
      share.sales += r.revenue;
      share.salesWithTax += r.revenueWithTax;
      share.realizedProfit += r.profit;
      sales += r.revenue;
      salesWithTax += r.revenueWithTax;
      // A credit refund changes collected-based profit (D-47): it adjusts the collections part, never the cash part.
      if (timeline.isCredit) realizedFromCollections += r.profit; else realizedFromCash += r.profit;
      const row = dayRow(r.day);
      row.sales += r.revenue;
      row.salesWithTax += r.revenueWithTax;
      row.realizedProfit += r.profit;
      invoiceMovements.push({ id: invoice.id, kind: 'refund', day: r.day, sales: round8(r.revenue), salesWithTax: round8(r.revenueWithTax),
        orders: 0, realizedProfit: round8(r.profit), collected: 0 });
    }

    for (const c of timeline.collections) {
      if (!inRange(c.day, range)) continue;
      share.realizedProfit += c.profit;
      realizedFromCollections += c.profit;
      dayRow(c.day).realizedProfit += c.profit;
      if (num(c.amount) !== 0 || c.profit !== 0) {
        invoiceMovements.push({ id: invoice.id, kind: 'collection', day: c.day, sales: 0, salesWithTax: 0, orders: 0,
          realizedProfit: round8(c.profit), collected: round8(num(c.amount)) });
      }
    }

    if (share.orders > 0 || share.salesWithTax !== 0 || share.realizedProfit !== 0) {
      invoiceSales.push({ id: share.id, sales: round8(share.sales), salesWithTax: round8(share.salesWithTax), orders: share.orders, realizedProfit: round8(share.realizedProfit) });
    }

    if (timeline.writeoff && inRange(timeline.writeoff.day, range)) {
      badDebtLoss += timeline.writeoff.loss;
      cancelledPendingProfit += timeline.writeoff.cancelledPending;
      dayRow(timeline.writeoff.day).badDebtLoss += timeline.writeoff.loss;
    }

    // Pending profit is a balance: every open debt sold up to the end of the range.
    if (!range?.to || timeline.saleDay <= range.to) {
      pendingProfit += pendingProfitAsOf(timeline, range?.to);
    }
  }

  // Write-offs with no invoice behind them (cash loans): the whole amount is lost.
  // With report filters on they are left out, like everything outside the filter.
  if (!filter) {
    const orphaned = [...writeoffsByInvoice.entries()]
      .filter(([invoiceId]) => !knownInvoiceIds.has(invoiceId))
      .flatMap(([, list]) => list);
    for (const w of [...looseWriteoffs, ...orphaned]) {
      const day = dayOf(w.date);
      if (!inRange(day, range)) continue;
      const loss = w.lossAmount !== null && w.lossAmount !== undefined ? num(w.lossAmount) : Math.max(0, num(w.amount));
      badDebtLoss += loss;
      dayRow(day).badDebtLoss += loss;
    }
  }

  let expenses = 0;
  for (const e of input.expenses ?? []) {
    const day = dayOf(e.date);
    if (!inRange(day, range)) continue;
    if (!expenseIsCounted(e, range?.to, dayOf)) continue;
    const amount = num(e.amount);
    expenses += amount;
    dayRow(day).expenses += amount;
  }

  const realizedProfit = realizedFromCash + realizedFromDownPayments + realizedFromCollections;
  const sortedDays = [...days.values()]
    .map(d => ({
      date: d.date,
      sales: round8(d.sales),
      salesWithTax: round8(d.salesWithTax),
      orders: d.orders,
      realizedProfit: round8(d.realizedProfit),
      expenses: round8(d.expenses),
      badDebtLoss: round8(d.badDebtLoss),
      netProfit: round8(d.realizedProfit - d.expenses - d.badDebtLoss),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    sales: round8(sales),
    salesWithTax: round8(salesWithTax),
    orders,
    realizedProfit: round8(realizedProfit),
    realizedFromCash: round8(realizedFromCash),
    realizedFromDownPayments: round8(realizedFromDownPayments),
    realizedFromCollections: round8(realizedFromCollections),
    pendingProfit: round8(pendingProfit),
    expenses: round8(expenses),
    badDebtLoss: round8(badDebtLoss),
    cancelledPendingProfit: round8(cancelledPendingProfit),
    netProfit: round8(realizedProfit - expenses - badDebtLoss),
    undatedCollections: round8(undatedCollections),
    days: sortedDays,
    invoiceSales,
    invoiceMovements,
  };
}
