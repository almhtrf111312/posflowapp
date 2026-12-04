// General drawer matrix (display only): one column per currency, one row per movement kind, the balance on top.
// The currency sits BESIDE the number (wraps under it only when the column is too narrow) so nothing is ever clipped.
// Figures are derived from the drawer's cloud movements exactly like the balance (units of each currency, F-18).
import { useMemo } from 'react';
import { INFLOW_TYPES } from '@/lib/shift-adopt';
import { round8, roundForCurrency, getEnabledCurrencies } from '@/lib/money-engine';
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

function Amount({ value, code, signed, tone }: { value: number; code: string; signed?: boolean; tone: string }) {
  const def = getEnabledCurrencies().find(c => c.code.toUpperCase() === code);
  const v = roundForCurrency(value, code);
  const sym = code === 'USD' ? '$' : (def?.symbol || code);
  const num = Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 8 });
  const sign = v < 0 ? '-' : (signed && v > 0 ? '+' : '');
  return (
    <span dir="ltr" className={`inline-flex flex-wrap items-baseline justify-center gap-x-1 leading-tight ${tone}`}>
      <span className="whitespace-nowrap tabular-nums">{sign}{num}</span>
      <span className="whitespace-nowrap text-[0.85em] opacity-75">{sym}</span>
    </span>
  );
}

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
    const order = ['USD', ...Array.from(present).filter(c => c !== 'USD').sort()];
    return { codes: order, cells: cellMap };
  }, [byCurrency, moves, since]);

  const visibleRows = ROWS.filter(r => ALWAYS.has(r.types[0]) || codes.some(c => (cells[r.ar]?.[c] || 0) !== 0));
  const grid = { gridTemplateColumns: `minmax(4.75rem,1.05fr) repeat(${codes.length}, minmax(0,1fr))` };
  const cellCls = 'px-1 py-1.5 text-center flex items-center justify-center min-w-0';

  return (
    <div className="rounded-xl border border-border overflow-hidden bg-card text-[12px]" role="table">
      <div className="grid bg-muted/60 border-b border-border" style={grid} role="row">
        <div className="px-2 py-2 text-[11px] font-bold text-muted-foreground flex items-center">{isEn ? 'Item' : 'البند'}</div>
        {codes.map(c => (
          <div key={c} className={cellCls}><span dir="ltr" className="rounded-md bg-background px-1.5 py-0.5 text-[11px] font-bold">{c === 'USD' ? '$ USD' : c}</span></div>
        ))}
      </div>
      <div className="grid bg-primary/5 border-b border-border" style={grid} role="row">
        <div className="px-2 py-2 text-[12px] font-bold flex items-center leading-tight">{isEn ? 'Balance' : 'الرصيد'}</div>
        {codes.map(c => (
          <div key={c} className={cellCls}>
            <Amount value={byCurrency[c] ?? 0} code={c} tone={(byCurrency[c] ?? 0) < 0 ? 'text-[13px] font-black text-destructive' : 'text-[13px] font-black'} />
          </div>
        ))}
      </div>
      {visibleRows.map((r, i) => {
        const inflow = INFLOW_TYPES.includes(r.types[0]);
        return (
          <div key={r.ar} className={`grid ${i === 0 ? '' : 'border-t border-border/60'}`} style={grid} role="row">
            <div className="px-2 py-1.5 text-[11.5px] font-medium text-muted-foreground flex items-center leading-tight">{isEn ? r.en : r.ar}</div>
            {codes.map(c => {
              const v = cells[r.ar]?.[c] || 0;
              return (
                <div key={c} className={cellCls}>
                  {v === 0
                    ? <span className="text-muted-foreground/50">—</span>
                    : <Amount value={inflow ? v : -v} code={c} signed tone={`text-[11.5px] font-semibold ${inflow ? 'text-success' : 'text-destructive'}`} />}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
