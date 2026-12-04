// Generic per-currency matrix (display only): one column per currency, one row per item. The currency is named ONCE in the
// header pill, so cells hold the number alone: nothing wraps under it and nothing is clipped. Long numbers shrink to fit.
import { getEnabledCurrencies, roundForCurrency } from '@/lib/money-engine';

export type MatrixTone = 'plain' | 'in' | 'out' | 'total' | 'diff';
export interface MatrixRow {
  key: string;
  label: string;
  values: Record<string, number>;
  tone?: MatrixTone;
  /** show a dash instead of 0 */
  dashZero?: boolean;
  /** prefix + for positive numbers */
  signed?: boolean;
  /** highlighted row (balance / expected) */
  strong?: boolean;
}

const TONE: Record<MatrixTone, string> = {
  plain: '',
  in: 'text-success',
  out: 'text-destructive',
  total: 'text-primary',
  diff: '',
};

function fmtNumber(value: number, code: string, signed?: boolean): string {
  const def = getEnabledCurrencies().find(c => c.code.toUpperCase() === code);
  const v = roundForCurrency(value, code);
  const body = Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.max(def?.decimals ?? 2, 2) });
  return `${v < 0 ? '-' : (signed && v > 0 ? '+' : '')}${body}`;
}

function sizeFor(text: string, strong?: boolean): string {
  const base = strong ? 13 : 12;
  const px = text.length > 12 ? 9.5 : text.length > 10 ? 10.5 : text.length > 8 ? 11.5 : base;
  return `${px}px`;
}

export function CurrencyMatrix({ codes, rows, headerLabel }: { codes: string[]; rows: MatrixRow[]; headerLabel: string }) {
  const grid = { gridTemplateColumns: `minmax(4.5rem,0.95fr) repeat(${codes.length}, minmax(0,1fr))` };
  const enabled = getEnabledCurrencies();
  const pill = (code: string) => {
    const sym = enabled.find(c => c.code.toUpperCase() === code)?.symbol;
    return code === 'USD' ? '$ USD' : (sym && sym !== code ? `${sym} ${code}` : code);
  };
  const cell = 'px-1 py-1.5 text-center flex items-center justify-center min-w-0';
  return (
    <div className="rounded-xl border border-border overflow-hidden bg-card" role="table">
      <div className="grid bg-muted/60 border-b border-border" style={grid} role="row">
        <div className="px-2 py-2 text-[11px] font-bold text-muted-foreground flex items-center">{headerLabel}</div>
        {codes.map(c => (
          <div key={c} className={cell}><span dir="ltr" className="rounded-md bg-background px-1.5 py-0.5 text-[11px] font-bold whitespace-nowrap">{pill(c)}</span></div>
        ))}
      </div>
      {rows.map((r, i) => (
        <div key={r.key} className={`grid ${i === 0 ? '' : 'border-t border-border/60'} ${r.strong ? 'bg-primary/5' : ''}`} style={grid} role="row">
          <div className={`px-2 ${r.strong ? 'py-2 text-[12px] font-bold' : 'py-1.5 text-[11.5px] font-medium text-muted-foreground'} flex items-center leading-tight`}>{r.label}</div>
          {codes.map(c => {
            const v = r.values[c] || 0;
            const tone = r.tone === 'diff' ? (v > 0 ? 'text-success' : v < 0 ? 'text-destructive' : '') : TONE[r.tone || 'plain'];
            const text = v === 0 && r.dashZero ? '—' : fmtNumber(v, c, r.signed);
            return (
              <div key={c} className={cell}>
                <span dir="ltr" style={{ fontSize: sizeFor(text, r.strong) }}
                  className={`whitespace-nowrap tabular-nums ${r.strong ? 'font-black' : 'font-semibold'} ${v === 0 ? (r.dashZero ? 'text-muted-foreground/50' : 'text-muted-foreground') : (v < 0 && r.tone === 'plain' && r.strong ? 'text-destructive' : tone)}`}>{text}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
