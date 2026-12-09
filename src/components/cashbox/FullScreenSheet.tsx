// Shared full-screen page shell for cashbox flows (owner decision 2026-12-04): cash entry opens as a real
// second screen, not a modal popup — so the on-screen keyboard no longer resizes a dialog and there is no
// container-inside-container nesting. Same visual pattern as PurchaseInvoiceDialog / Start Shift.
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function FullScreenSheet({
  open, onClose, title, subtitle, icon, tone = 'primary', footer, isEn, disableBack, bodyClassName,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  tone?: 'primary' | 'destructive';
  footer?: ReactNode;
  isEn: boolean;
  disableBack?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}) {
  if (!open) return null;
  const ring = tone === 'destructive' ? 'bg-destructive/10 ring-destructive/20' : 'bg-primary/10 ring-primary/20';
  return createPortal(
    <div
      className="fixed inset-0 z-50 h-[100dvh] w-full bg-background flex flex-col overflow-hidden animate-in fade-in-50 duration-150 pt-[var(--app-safe-top,0px)]"
      dir={isEn ? 'ltr' : 'rtl'}
    >
      {/* Sticky header with back */}
      <div className="shrink-0 bg-card border-b border-border/80 px-4 py-3 sm:px-6 shadow-xs z-40">
        <div className="max-w-2xl w-full mx-auto flex items-center gap-2.5">
          <Button variant="ghost" size="icon" className="shrink-0 rounded-xl" onClick={onClose} disabled={disableBack} aria-label={isEn ? 'Back' : 'رجوع'}>
            {isEn ? <ArrowLeft className="h-5 w-5" /> : <ArrowRight className="h-5 w-5" />}
          </Button>
          {icon && <div className={`w-9 h-9 rounded-xl flex items-center justify-center ring-1 shrink-0 ${ring}`}>{icon}</div>}
          <div className="min-w-0 text-start">
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-foreground truncate">{title}</h2>
            {subtitle && <p className="text-xs text-muted-foreground truncate">{subtitle}</p>}
          </div>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className={bodyClassName ?? 'max-w-2xl w-full mx-auto p-4 sm:p-6 pb-28 space-y-4'}>
          {children}
        </div>
        {/* Phone bottom bar (round 4, 2026-12-09): without a footer the body scrolls its last item above the bar. */}
        {!footer && <div aria-hidden className="h-[var(--bottom-nav-offset,0px)]" />}
      </div>

      {/* Sticky footer — lifted above the phone bottom bar while it shows (--bottom-nav-offset is 0 in side-menu mode). */}
      {footer && (
        <div className="shrink-0 border-t border-border/80 bg-card px-4 py-3 sm:px-6 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem+var(--bottom-nav-offset,0px))]">
          <div className="max-w-2xl w-full mx-auto flex gap-2 justify-end">{footer}</div>
        </div>
      )}
    </div>,
    document.body
  );
}
