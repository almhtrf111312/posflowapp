// Products screen, largest view («البطاقات الكبيرة»): one full-width card per product. Display only — every figure,
// label and action comes from the page (prices, profit, stock text, permissions), so no money logic lives here.
// RTL: info on the right, the product image (contain, never stretched or cropped) on the left third, a ⋯ menu on the
// image's top corner and the stock badge at its bottom. Values never truncate: they shrink with the viewport and the
// whole value moves under its label only if the row is still too narrow.
import type { ReactNode } from 'react';
import { MoreHorizontal, Edit, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ProductImage } from '@/components/products/ProductImage';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export type LargeCardTone = 'sale' | 'cost' | 'profit' | 'loss' | 'zero' | 'plain';

export interface LargeCardPriceRow {
  key: string;
  label: string;
  /** Main formatted amount (already in the active currency, with its symbol). Rendered on one line. */
  value: string;
  /** Optional secondary amount (e.g. the USD equivalent), rendered small under the main one. */
  sub?: string | null;
  tone: LargeCardTone;
}

export interface ProductLargeCardProps {
  name: string;
  image?: string | null;
  /** null when the store has no inventory (no badge). */
  status: 'in_stock' | 'low_stock' | 'out_of_stock' | null;
  statusLabel: string;
  /** Stock / category line, built by the page (keeps units, conversion and custody exactly as before). */
  stockLine: ReactNode;
  /** Optional extra line (barcode chip on wide screens, size/color badges). */
  extra?: ReactNode;
  rows: LargeCardPriceRow[];
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
  editLabel: string;
  deleteLabel: string;
  moreLabel: string;
}

const TONE: Record<LargeCardTone, string> = {
  sale: 'text-sky-500 dark:text-sky-400',
  cost: 'text-foreground',
  profit: 'text-success',
  loss: 'text-destructive',
  zero: 'text-muted-foreground',
  plain: 'text-foreground',
};

const LABEL_TONE: Partial<Record<LargeCardTone, string>> = {
  profit: 'text-success',
  loss: 'text-destructive',
};

// "100,000 ل.س" (symbol after the number) is laid out like the reference: number on the right, symbol on its left,
// the sign kept glued to the number. "$10" (symbol before) stays a single left-to-right run. Never wraps.
const AFTER = /^([+\-\u2212]?[\d.,\u00a0]+)\s+(\S.*)$/;
function Amount({ text }: { text: string }) {
  const m = AFTER.exec(text);
  const size = 'text-[clamp(12.5px,3.7vw,15px)]';
  if (!m) return <span dir="ltr" className={cn('block whitespace-nowrap tabular-nums', size)}>{text}</span>;
  return (
    <span dir="rtl" className={cn('flex items-baseline justify-end gap-1 whitespace-nowrap', size)}>
      <span dir="ltr" className="tabular-nums">{m[1]}</span>
      <span className="text-[0.85em]">{m[2]}</span>
    </span>
  );
}

export function ProductLargeCard(p: ProductLargeCardProps) {
  return (
    <div className="rounded-2xl border border-border bg-card p-2 shadow-2xs fade-in" data-testid="product-large-card">
      <div className="flex items-stretch gap-2.5">
        {/* Image third with ⋯ menu and stock badge: first in the row, so it sits on the right in Arabic and on the left in English */}
        <div className="relative w-[30%] min-w-[84px] max-w-[150px] shrink-0 overflow-hidden rounded-xl bg-muted/50">
          <div className="flex h-full min-h-[96px] items-center justify-center p-1.5 pb-7">
            <ProductImage
              imageUrl={p.image || undefined}
              alt={p.name}
              className="h-full min-h-[80px] max-h-[112px] w-full bg-transparent object-contain"
              iconClassName="h-10 w-10 text-muted-foreground/40"
            />
          </div>
          {p.canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="absolute start-0.5 top-0.5 flex h-8 w-8 items-center justify-center rounded-full text-foreground/80 hover:bg-background/60"
                  aria-label={p.moreLabel}
                  title={p.moreLabel}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={p.onEdit}><Edit className="h-4 w-4" />{p.editLabel}</DropdownMenuItem>
                <DropdownMenuItem onClick={p.onDelete} className="text-destructive focus:text-destructive"><Trash2 className="h-4 w-4" />{p.deleteLabel}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {p.status && (
            <span
              className={cn(
                'absolute inset-x-1.5 bottom-1.5 truncate rounded-full px-2 py-0.5 text-center text-[11px] font-bold',
                p.status === 'out_of_stock' ? 'bg-destructive text-destructive-foreground'
                  : p.status === 'low_stock' ? 'bg-warning text-warning-foreground'
                  : 'bg-success text-success-foreground',
              )}
            >
              {p.statusLabel}
            </span>
          )}
        </div>

        {/* Details: right of the image in English, left of it in Arabic (owner 2026-12-08: image + ⋯ under the right thumb in Arabic) */}
        <div className="min-w-0 flex-1 py-1 ps-1.5">
          <h3
            className="cursor-pointer break-words text-[15px] font-bold leading-snug text-foreground transition-colors hover:text-primary sm:text-base"
            title={p.name}
            onClick={p.onEdit}
          >
            {p.name}
          </h3>
          <div className="mt-0.5 text-[12px] text-muted-foreground">{p.stockLine}</div>
          {p.extra}
          <div className="my-1.5 h-px bg-border" />
          <div className="space-y-1">
            {p.rows.map(r => (
              <div key={r.key} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0">
                <span className={cn('whitespace-nowrap text-[12px] font-semibold text-muted-foreground', LABEL_TONE[r.tone])}>{r.label}</span>
                <span className={cn('mr-auto text-left font-bold leading-tight', TONE[r.tone])}>
                  <Amount text={r.value} />
                  {r.sub && <span dir="ltr" className="block whitespace-nowrap text-[10px] font-medium tabular-nums text-muted-foreground">{r.sub}</span>}
                </span>
              </div>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
}
