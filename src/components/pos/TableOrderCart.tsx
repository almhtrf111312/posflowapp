import { Check, Loader2, Minus, Plus, ShoppingCart, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PosTableLine } from '@/lib/restaurant-pos-draft';

interface TableOrderCartProps {
  tableName: string;
  lines: PosTableLine[];
  saved: Array<{ id: string; productName: string; quantity: number; unitPrice: number }>;
  busy: boolean;
  frozen: boolean;
  locked: boolean;
  tx: (ar: string, en: string) => string;
  money: (usd: number) => string;
  onChangeQuantity: (id: string, delta: number) => void;
  onRemove: (id: string) => void;
  onConfirm: () => void;
  onClose?: () => void;
}

export function TableOrderCart({
  tableName, lines, saved, busy, frozen, locked, tx, money, onChangeQuantity, onRemove, onConfirm, onClose,
}: TableOrderCartProps) {
  const savedIds = new Set(saved.map((line) => line.id));
  const outstanding = lines.filter((line) => !savedIds.has(line.id));
  const total = [...saved, ...outstanding].reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card text-card-foreground" aria-label={tx('سلة طلب الطاولة', 'Table order cart')}>
      <header className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
        <ShoppingCart className="size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted-foreground">{tx('سلة طلب الطاولة', 'Table order cart')}</div>
          <h2 className="break-words font-bold">{tableName}</h2>
        </div>
        {onClose && <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" disabled={busy}
          aria-label={tx('إغلاق السلة', 'Close cart')} onClick={onClose}><X className="size-4" /></Button>}
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
        {!outstanding.length && !saved.length && (
          <p className="text-sm text-muted-foreground">{tx('اختَر الأصناف من نقطة البيع.', 'Pick items from the POS.')}</p>
        )}
        {saved.length > 0 && <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{tx('الأصناف المثبّتة', 'Confirmed items')}</div>
          {saved.map((line) => <div key={line.id} className="flex justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
            <span className="min-w-0 break-words">{line.productName} × {line.quantity}</span>
            <span className="shrink-0 tabular-nums">{money(line.unitPrice * line.quantity)}</span>
          </div>)}
        </div>}
        {outstanding.length > 0 && <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{tx('إضافات بانتظار التثبيت', 'Items awaiting confirmation')}</div>
          {outstanding.map((line) => <div key={line.id} className="rounded-lg border px-3 py-2">
            <div className="flex items-center justify-between gap-2 font-medium">
              <span className="min-w-0 break-words">{line.productName}</span>
              <span className="shrink-0 text-sm tabular-nums">{money(line.unitPrice * line.quantity)}</span>
            </div>
            <div className="mt-1 flex items-center gap-1">
              <Button type="button" variant="ghost" size="icon" className="size-11" disabled={busy || frozen || locked || line.quantity <= 1}
                aria-label={tx('إنقاص كمية', 'Decrease quantity') + ' ' + line.productName} onClick={() => onChangeQuantity(line.id, -1)}>
                <Minus className="size-4" /></Button>
              <span className="min-w-7 text-center text-sm tabular-nums">{line.quantity}</span>
              <Button type="button" variant="ghost" size="icon" className="size-11" disabled={busy || frozen || locked}
                aria-label={tx('زيادة كمية', 'Increase quantity') + ' ' + line.productName} onClick={() => onChangeQuantity(line.id, 1)}>
                <Plus className="size-4" /></Button>
              <Button type="button" variant="ghost" size="icon" className="ms-auto size-11 text-destructive" disabled={busy || frozen || locked}
                aria-label={tx('إزالة', 'Remove') + ' ' + line.productName} onClick={() => onRemove(line.id)}>
                <Trash2 className="size-4" /></Button>
            </div>
          </div>)}
        </div>}
      </div>
      <footer className="shrink-0 space-y-2 border-t bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex justify-between gap-2 font-semibold"><span>{tx('مجموع الطلب', 'Order total')}</span><span>{money(total)}</span></div>
        {locked && <p role="status" className="text-sm text-muted-foreground">{tx('الطلب قيد الدفع.', 'This order is being paid.')}</p>}
        <Button type="button" className="min-h-11 w-full" disabled={busy || locked || !lines.length} onClick={onConfirm}>
          {busy ? <Loader2 className="me-2 size-4 animate-spin" aria-hidden /> : <Check className="me-2 size-4" aria-hidden />}
          {tx('تثبيت الطلب', 'Confirm order')}
        </Button>
      </footer>
    </section>
  );
}
