// General drawer matrix (display only): one column per currency, one row per movement kind, the balance on top.
// The currency is named once in the header pill; cells hold the number alone, so nothing wraps or is clipped.
// Figures are derived from the drawer's cloud movements exactly like the balance (units of each currency, F-18).
import { useMemo } from 'react';
import { INFLOW_TYPES } from '@/lib/shift-adopt';
import { round8, getEnabledCurrencies } from '@/lib/money-engine';
import { orderCurrencyColumns } from './currency-columns';
import { CurrencyMatrix, type MatrixRow } from './CurrencyMatrix';
import type { ShiftMovementRow } from '@/lib/cloud/cashbox-cloud';

// [row label ar, en, movement types folded into the row]
const ROWS: Array<{ ar: string; en: string; types: string[] }> = [
  { ar: 'الفائض', en: 'Surplus', types: ['surplus'] },
  { ar: 'العجز', en: 'Shortage', types: ['shortage'] },
  { ar: 'إيداع رأس مال', en: 'Capital deposit', types: ['deposit', 'deposit_capital', 'deposit_revenue', 'deposit_purchase_cover'] },
  { ar: 'مبيعات نقدية', en: 'Cash sales', types: ['sale'] },
  { ar: 'تحويل داخل', en: 'Transfer in', types: ['transfer_in'] },
  { ar: 'تسديد ديون', en: 'Debt payments', types: ['debt_payment'] },
  { ar: 'استرجاعات', en: 'Refunds in', types: ['expense_refund', 'supplier_refund'] },
  { ar: 'صرف عملة (داخل)', en: 'FX in', types: ['fx_in'] },
  { ar: 'مصاريف', en: 'Expenses', types: ['expense'] },
  { ar: 'مرتجعات زبائن', en: 'Customer returns', types: ['refund', 'store_credit_refund'] },
  { ar: 'دفعات موردين', en: 'Supplier payments', types: ['supplier_payment'] },
  { ar: 'تحويل خارج', en: 'Transfer out', types: ['transfer_out'] },
  { ar: 'سحب', en: 'Withdrawals', types: ['withdrawal'] },
  { ar: 'صرف عملة (خارج)', en: 'FX out', types: ['fx_out'] },
];
const ALWAYS = new Set(['surplus', 'shortage']);

export function GeneralDrawerMatrix({ byCurrency, moves, since, isEn }: {
  byCurrency: Record<string, number>; moves: ShiftMovementRow[]; since: string | null; isEn: boolean;
}) {
  const { codes, cells } = useMemo(() => {
    const from = since ? new Date(since).getTime() : null;
    const cellMap: Record<string, Record<string, number>> = {};
    const present = new Set<string>(['USD', ...Object.keys(byCurrency).filter(c => byCurrency[c] !== 0)]);
    moves.forEach(r => {
      if (from !== null && new Date(r.created_at).getTime() < from) return;
      const code = (r.currency || 'USD').toUpperCase();
      present.add(code);
      const units = Number(r.currency_amount ?? r.amount) || 0;
      const row = ROWS.find(x => x.types.includes(r.type));
      if (!row) return;
      const m = (cellMap[row.ar] ||= {});
      m[code] = round8((m[code] || 0) + units);
    });
    const order = orderCurrencyColumns(present, getEnabledCurrencies().map(c => c.code));
    return { codes: order, cells: cellMap };
  }, [byCurrency, moves, since]);

  const visibleRows = ROWS.filter(r => ALWAYS.has(r.types[0]) || codes.some(c => (cells[r.ar]?.[c] || 0) !== 0));
  const rows: MatrixRow[] = [
    { key: 'balance', label: isEn ? 'Balance' : 'الرصيد', values: Object.fromEntries(codes.map(c => [c, byCurrency[c] ?? 0])), tone: 'plain', strong: true },
    ...visibleRows.map(r => {
      const inflow = INFLOW_TYPES.includes(r.types[0]);
      return {
        key: r.ar, label: isEn ? r.en : r.ar, tone: inflow ? 'in' : 'out', signed: true, dashZero: true,
        values: Object.fromEntries(codes.map(c => [c, inflow ? (cells[r.ar]?.[c] || 0) : -(cells[r.ar]?.[c] || 0)])),
      } as MatrixRow;
    }),
  ];
  return <CurrencyMatrix codes={codes} rows={rows} headerLabel={isEn ? 'Item' : 'البند'} />;
}
