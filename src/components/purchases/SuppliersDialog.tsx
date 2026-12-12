import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Loader2, ArrowLeft, Truck, Plus } from 'lucide-react';
import { toast } from '@/lib/sonner-bridge';
import { getActiveShift, addWithdrawalFromShift, addDepositToShift, getCashDrawerId } from '@/lib/cashbox-store';
import { extractErrorMessage } from '@/lib/sync-queue';
import { formatMoney } from '@/lib/utils';
import { getEnabledCurrencies, toUsd, round8 } from '@/lib/money-engine';
import {
  loadSuppliersCloud, createSupplierCloud, loadSupplierLedgerCloud, paySupplierCloud, refundFromSupplierCloud, isPendingSupplierId,
  SupplierBalance, SupplierLedgerRow, SupplierMoneySource,
} from '@/lib/cloud/suppliers-cloud';

const TYPE_LABEL: Record<string, string> = {
  purchase: 'فاتورة شراء', payment: 'دفعة للمورد', purchase_return: 'مرتجع مشتريات', adjustment: 'تسوية', refund: 'استرداد من المورد',
};

/** embedded = shown inside a page (Debts → «الموردون», owner request 2026-12-01) instead of a dialog. */
export function SuppliersDialog({ open, onOpenChange, embedded = false }: { open: boolean; onOpenChange: (o: boolean) => void; embedded?: boolean }) {
  const [suppliers, setSuppliers] = useState<SupplierBalance[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<SupplierBalance | null>(null);
  const [ledger, setLedger] = useState<SupplierLedgerRow[]>([]);
  const [mode, setMode] = useState<'pay' | 'refund' | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [source, setSource] = useState<SupplierMoneySource>('external');
  const [busy, setBusy] = useState(false);
  const [ccy, setCcy] = useState('USD');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const currencies = getEnabledCurrencies();

  const [ledgerFailed, setLedgerFailed] = useState(false);
  const requestId = useRef(0);
  const readLedger = useCallback(async (cur: SupplierBalance | null, request: number) => {
    setSelected(cur);
    setLedger([]);
    setLedgerFailed(false);
    if (!cur) return;
    try {
      const rows = await loadSupplierLedgerCloud(cur.id);
      if (request === requestId.current) setLedger(rows);
    } catch (error) {
      console.error('loadSupplierLedgerCloud', error);
      if (request === requestId.current) setLedgerFailed(true);
    }
  }, []);

  const refresh = useCallback(async (keepId?: string) => {
    const request = ++requestId.current;
    setLoading(true);
    try {
      const list = await loadSuppliersCloud();
      if (request !== requestId.current) return;
      setSuppliers(list);
      await readLedger(list.find(s => s.id === (keepId ?? selected?.id)) || null, request);
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [selected?.id, readLedger]);

  // Refresh only when the dialog opens (not whenever the selected supplier changes)
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => { if (open) { setMode(null); void refreshRef.current(); } }, [open]);

  const addSupplier = async () => {
    const name = newName.trim();
    if (!name) { toast.error('أدخل اسم المورد'); return; }
    if (suppliers.some(x => x.name.trim().toLowerCase() === name.toLowerCase())) {
      toast.error('يوجد مورد بهذا الاسم بالفعل');
      return;
    }
    setBusy(true);
    try {
      const createdId = await createSupplierCloud({ name, company: newCompany, phone: newPhone });
      toast.success(isPendingSupplierId(createdId) ? 'حُفظ المورد على الجهاز، يُرفع تلقائياً عند الاتصال' : 'تمت إضافة المورد');
      setAdding(false); setNewName(''); setNewCompany(''); setNewPhone('');
      await refresh();
    } catch (err) {
      console.error('[SuppliersDialog] create supplier failed:', err);
      toast.error(extractErrorMessage(err) || 'تعذّرت إضافة المورد (يتطلب اتصالاً بالإنترنت)');
    } finally {
      setBusy(false);
    }
  };

  const pick = async (s: SupplierBalance) => {
    const request = ++requestId.current;
    setMode(null);
    setLoading(true);
    try { await readLedger(s, request); }
    finally { if (request === requestId.current) setLoading(false); }
  };

  // One operation id per payment/refund, reused if the user retries after an error (F-20); renewed per new action.
  const opIdRef = useRef<string>((typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2)}`));

  const startMode = (m: 'pay' | 'refund') => {
    opIdRef.current = (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    setMode(m); setAmount(''); setNote('');
    setSource(getCashDrawerId() ? 'drawer' : 'external');
  };

  const submit = async () => {
    if (!selected || !mode) return;
    if (isPendingSupplierId(selected.id)) { toast.error('المورد بانتظار المزامنة؛ الدفع والاسترداد بعد رفعه للخادم'); return; }
    const val = Number(amount);
    if (!(val > 0)) { toast.error('أدخل مبلغاً صحيحاً'); return; }
    const drawerId = getCashDrawerId();
    if (source === 'drawer' && !drawerId) { toast.error('لا توجد وردية مفتوحة'); return; }
    setBusy(true);
    try {
      const usd = ccy === 'USD' ? val : round8(toUsd(val, ccy));
      const args = { supplierId: selected.id, amount: usd, note, source, shiftId: drawerId ?? undefined, currency: ccy, currencyAmount: val, rate: usd > 0 ? round8(val / usd) : undefined, operationId: opIdRef.current };
      if (mode === 'pay') await paySupplierCloud(args); else await refundFromSupplierCloud(args);
      if (source === 'drawer') { if (mode === 'pay') addWithdrawalFromShift(usd, ccy, val); else addDepositToShift(usd, ccy, val); }
      opIdRef.current = (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      toast.success(mode === 'pay' ? 'تم تسجيل الدفعة' : 'تم تسجيل الاسترداد');
      setMode(null);
      await refresh(selected.id);
    } catch (e) {
      toast.error(extractErrorMessage(e) || 'حدث خطأ');
    } finally { setBusy(false); }
  };

  const due = selected?.balance_due ?? 0;
  const shift = getCashDrawerId();

  const body = (
        <>
          {loading && <div className="flex justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>}

          {!selected && !loading && (
            <div className="space-y-2">
              {adding ? (
                <div className="space-y-2 rounded-xl border border-border p-3">
                  <div className="space-y-1"><Label>اسم المورد *</Label><Input value={newName} onChange={e => setNewName(e.target.value)} /></div>
                  <div className="space-y-1"><Label>الشركة</Label><Input value={newCompany} onChange={e => setNewCompany(e.target.value)} /></div>
                  <div className="space-y-1"><Label>الهاتف</Label><Input dir="ltr" inputMode="tel" value={newPhone} onChange={e => setNewPhone(e.target.value)} /></div>
                  <div className="flex gap-2">
                    <Button variant="outline" className="flex-1" disabled={busy} onClick={() => setAdding(false)}>إلغاء</Button>
                    <Button className="flex-1" disabled={busy} onClick={addSupplier}>
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}حفظ المورد
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" className="w-full" onClick={() => setAdding(true)}>
                  <Plus className="w-4 h-4 shrink-0" />إضافة مورد
                </Button>
              )}
              {suppliers.length === 0 && (
                <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20">
                  <Truck className="w-12 h-12 text-muted-foreground/50 mb-3" />
                  <p className="text-xs sm:text-sm text-muted-foreground">لا يوجد موردون بعد — أضف مورداً بالزر أعلاه أو من نافذة فاتورة الشراء.</p>
                </div>
              )}
              {suppliers.map(s => (
                <button key={s.id} type="button" onClick={() => pick(s)}
                  className="w-full flex items-center justify-between gap-2 rounded-xl border border-border p-3 text-start hover:bg-muted/40 transition-colors">
                  <span className="font-medium">{s.name}{s.company ? ` (${s.company})` : ''}</span>
                  <span className={s.balance_due > 0 ? 'text-destructive font-mono' : s.balance_due < 0 ? 'text-success font-mono' : 'text-muted-foreground font-mono'}>
                    {s.balance_due > 0 ? <>دين للمورد: <span dir="ltr" className="inline-block tabular-nums">{formatMoney(s.balance_due)}</span></> : s.balance_due < 0 ? <>رصيد لنا عنده: <span dir="ltr" className="inline-block tabular-nums">{formatMoney(-s.balance_due)}</span></> : 'مسدّد'}
                  </span>
                </button>
              ))}
            </div>
          )}

          {selected && (
            <div className="space-y-3">
              <Button variant="ghost" size="sm" onClick={() => { ++requestId.current; setLoading(false); setSelected(null); setMode(null); }}>
                <ArrowLeft className="w-4 h-4 rtl:rotate-180" /> كل الموردين
              </Button>
              <div className="rounded-xl border border-border p-3 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">{due >= 0 ? 'المستحق للمورد' : 'رصيد دائن لنا عند المورد'}</span>
                <span dir="ltr" className="inline-block font-mono font-bold tabular-nums">{formatMoney(Math.abs(due))}</span>
              </div>

              {!mode && (
                <div className="flex gap-2">
                  <Button className="flex-1" disabled={due <= 0} onClick={() => startMode('pay')}>دفع للمورد</Button>
                  <Button className="flex-1" variant="outline" disabled={due >= 0} onClick={() => startMode('refund')}>استرداد من المورد</Button>
                </div>
              )}
              {!mode && due <= 0 && <p className="text-xs text-muted-foreground">لا يوجد دين لهذا المورد الآن، لذلك زر الدفع غير متاح.</p>}

              {mode && (
                <div className="rounded-xl border border-border p-3 space-y-3">
                  <div className="space-y-1.5">
                    <Label>{mode === 'pay' ? 'مبلغ الدفعة' : 'المبلغ المسترد'} ({ccy})</Label>
                    <Input dir="ltr" className="tabular-nums" type="number" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
                  </div>
                  {currencies.length > 1 && (<>
                    <p className="text-xs text-muted-foreground">العملة</p>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="عملة الدفعة">
                      {currencies.map(c => (
                        <Button key={c.code} type="button" size="sm" role="radio" aria-checked={ccy === c.code}
                          variant={ccy === c.code ? 'default' : 'outline'} onClick={() => setCcy(c.code)}>{c.code}</Button>
                      ))}
                    </div>
                 </>)}
                  <Input placeholder="ملاحظة (اختياري)" value={note} onChange={e => setNote(e.target.value)} />
                  <p className="text-xs text-muted-foreground">{mode === 'pay' ? 'من أين تُدفع؟' : 'أين يدخل المبلغ؟'}</p>
                  <div className="grid grid-cols-2 gap-2" role="radiogroup">
                    <Button type="button" role="radio" aria-checked={source === 'drawer'} disabled={!shift}
                      variant={source === 'drawer' ? 'default' : 'outline'} onClick={() => setSource('drawer')} className="h-auto py-2 whitespace-normal">
                      {!shift ? 'الصندوق (لا توجد وردية)' : getActiveShift() ? 'الوردية المفتوحة' : 'الصندوق العام'}
                    </Button>
                    <Button type="button" role="radio" aria-checked={source === 'external'}
                      variant={source === 'external' ? 'default' : 'outline'} onClick={() => setSource('external')} className="h-auto py-2 whitespace-normal">
                      {mode === 'pay' ? 'من خارج الصندوق' : 'خارج الصندوق'}
                    </Button>
                  </div>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button variant="outline" size="default" disabled={busy} onClick={() => setMode(null)}>إلغاء</Button>
                    <Button variant="default" size="default" disabled={busy} onClick={submit}>
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      تأكيد
                    </Button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                {ledgerFailed && (
                  <Button variant="outline" size="sm" disabled={loading} onClick={() => pick(selected)}>
                    تعذّر تحميل كشف المورد بالكامل. إعادة المحاولة
                  </Button>
                )}
                {ledger.map(r => (
                  <div key={r.id} className="flex items-center justify-between text-xs rounded-lg border border-border px-3 py-2">
                    <div>
                      <div className="font-medium">{TYPE_LABEL[r.entry_type] || r.entry_type}
                        {r.payment_source ? ` · ${r.payment_source === 'drawer' ? 'من الصندوق' : 'خارجي'}` : ''}</div>
                      <div className="text-muted-foreground">{new Date(r.created_at).toLocaleString('ar')}{r.note ? ` — ${r.note}` : ''}</div>
                    </div>
                    <span dir="ltr" className={'inline-block font-mono tabular-nums ' + (r.amount > 0 ? 'text-destructive' : 'text-success')}>{r.amount > 0 ? '+' : ''}{formatMoney(r.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
  );
  if (embedded) return <div className="space-y-4">{body}</div>;

  const isDirty = busy || (mode !== null && Boolean(amount.trim() || note.trim()));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[min(calc(100vw-1.5rem),32rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px]"
        onPointerDownOutside={(e) => { if (isDirty) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if (isDirty) e.preventDefault(); }}
      >
        <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12">
          <DialogTitle>{selected ? selected.name : 'الموردون'}</DialogTitle>
        </DialogHeader>

        <DialogBody className="space-y-4">
          {body}
        </DialogBody>

        <DialogFooter className="shrink-0 px-4 py-3 sm:px-6 border-t border-border/60">
          <Button variant="outline" size="default" onClick={() => onOpenChange(false)}>إغلاق</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
