// Partner statement for one period (owner request 2026-12-10: «تقارير للشركاء … أرباحهم، خسائرهم، رأس مالهم»).
// Read-only view over the partner's stored ledgers (profit/expense/capital/withdrawal history written by the server's atomic
// RPCs); it computes nothing the server did not post. Profit rows are the same set the partners report already used
// (confirmed rows only: no pending credit rows, no superseded rows). They are netted PER INVOICE inside the period:
// an invoice whose net share is above 0 is profit, below 0 is a loss (sold at a loss, or a refund that took back more than
// the period's sale share). Profit + loss = the period's net share = the old «أرباح الفترة».
import { round8 } from './money-engine';
import { isDateInRange, toLocalDateString } from './date-utils';

export interface StatementProfitRow { id?: string; invoiceId?: string; amount: number; createdAt: string; isDebt?: boolean; superseded?: boolean; category?: string }
export interface StatementExpenseRow { expenseId?: string; type?: string; amount: number; date?: string; createdAt?: string; notes?: string }
export interface StatementCapitalRow { id?: string; amount: number; type: 'deposit' | 'withdrawal'; date: string; notes?: string; target?: string }
export interface StatementWithdrawalRow { id?: string; amount: number; type: 'profit' | 'capital'; date: string; notes?: string }

export interface PartnerStatementInput {
  profitHistory?: StatementProfitRow[];
  expenseHistory?: StatementExpenseRow[];
  capitalHistory?: StatementCapitalRow[];
  withdrawalHistory?: StatementWithdrawalRow[];
}

export type StatementMovementKind = 'profit' | 'loss' | 'expense' | 'capital_deposit' | 'balance_deposit' | 'capital_withdrawal' | 'profit_withdrawal';

export interface StatementMovement {
  kind: StatementMovementKind;
  /** Signed effect on what the partner holds: + adds, − takes away (USD). */
  amount: number;
  at: string;
  ref?: string;
  notes?: string;
}

export interface PartnerStatement {
  profit: number;          // Σ invoices with a positive net share in the period
  loss: number;            // Σ invoices with a negative net share in the period (≤ 0)
  netProfit: number;       // profit + loss
  profitInvoices: number;
  lossInvoices: number;
  expenseShare: number;    // partner's share of expenses in the period (≥ 0)
  capitalDeposits: number; // deposits to capital in the period
  balanceDeposits: number; // deposits to the profit balance in the period
  capitalWithdrawals: number;
  profitWithdrawals: number;
  movements: StatementMovement[]; // newest first
}

const inRange = (at: string | undefined, from: string, to: string) => !!at && isDateInRange(toLocalDateString(at), from, to);

export function buildPartnerStatement(p: PartnerStatementInput, from: string, to: string): PartnerStatement {
  const rows = (p.profitHistory || []).filter(r => !r.isDebt && !r.superseded && inRange(r.createdAt, from, to));

  // Net per invoice (rows without an invoice stand alone)
  const byInvoice = new Map<string, { amount: number; at: string }>();
  rows.forEach((r, i) => {
    const key = r.invoiceId ? `inv:${r.invoiceId}` : `row:${r.id ?? i}`;
    const cur = byInvoice.get(key);
    const at = !cur || r.createdAt > cur.at ? r.createdAt : cur.at;
    byInvoice.set(key, { amount: round8((cur?.amount || 0) + (Number(r.amount) || 0)), at });
  });

  let profit = 0, loss = 0, profitInvoices = 0, lossInvoices = 0;
  const movements: StatementMovement[] = [];
  byInvoice.forEach((v, key) => {
    if (v.amount > 0) { profit = round8(profit + v.amount); profitInvoices++; }
    else if (v.amount < 0) { loss = round8(loss + v.amount); lossInvoices++; }
    else return; // an invoice fully refunded inside the period nets to 0: nothing to show
    movements.push({ kind: v.amount > 0 ? 'profit' : 'loss', amount: v.amount, at: v.at, ref: key.startsWith('inv:') ? key.slice(4) : undefined });
  });

  let expenseShare = 0;
  (p.expenseHistory || []).forEach(e => {
    const at = e.createdAt || e.date;
    if (!inRange(at, from, to)) return;
    const a = Number(e.amount) || 0;
    expenseShare = round8(expenseShare + a);
    movements.push({ kind: 'expense', amount: -a, at: at as string, notes: e.notes || e.type });
  });

  let capitalDeposits = 0, balanceDeposits = 0, capitalWithdrawals = 0;
  (p.capitalHistory || []).forEach(c => {
    if (!inRange(c.date, from, to)) return;
    const a = Number(c.amount) || 0;
    if (c.type === 'deposit') {
      if (c.target === 'balance') { balanceDeposits = round8(balanceDeposits + a); movements.push({ kind: 'balance_deposit', amount: a, at: c.date, notes: c.notes }); }
      else { capitalDeposits = round8(capitalDeposits + a); movements.push({ kind: 'capital_deposit', amount: a, at: c.date, notes: c.notes }); }
    } else {
      capitalWithdrawals = round8(capitalWithdrawals + a);
      movements.push({ kind: 'capital_withdrawal', amount: -a, at: c.date, notes: c.notes });
    }
  });

  // Capital withdrawals are also mirrored in the withdrawal history: only PROFIT withdrawals are taken from it
  let profitWithdrawals = 0;
  (p.withdrawalHistory || []).forEach(w => {
    if (w.type !== 'profit' || !inRange(w.date, from, to)) return;
    const a = Number(w.amount) || 0;
    profitWithdrawals = round8(profitWithdrawals + a);
    movements.push({ kind: 'profit_withdrawal', amount: -a, at: w.date, notes: w.notes });
  });

  const t = (s: string) => { const d = new Date(s).getTime(); return isNaN(d) ? 0 : d; };
  movements.sort((a, b) => t(b.at) - t(a.at));

  return {
    profit, loss, netProfit: round8(profit + loss), profitInvoices, lossInvoices,
    expenseShare, capitalDeposits, balanceDeposits, capitalWithdrawals, profitWithdrawals, movements,
  };
}
