import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { addToQueue } from '@/lib/sync-queue';
import { useCloudSyncContext } from '@/providers/CloudSyncProvider';
import { getOwnerIdForInsert } from '@/lib/supabase-store';
import { processExpense } from '@/lib/unified-transactions';
import { markExpensePaidFromDrawer } from '@/lib/drawer-expense-marks';
import { activeShiftCurrencyRefusal, getActiveShift, getCashDrawerId } from '@/lib/cashbox-store';
import { assertCurrencyUsable, round8 } from '@/lib/money-engine';
import { useMoney } from '@/hooks/use-money';
import { useLanguage } from '@/hooks/language-context';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toLocalDateString } from '@/lib/date-utils';
import { deviceNowMs } from '@/lib/device-clock';
import { getExpenseCategory, getExpenseTypeLabel, rememberPendingExpense, invalidateExpensesCache } from '@/lib/cloud/expenses-cloud';
import { invalidatePartnersCache } from '@/lib/cloud/partners-cloud';
import { emitEvent, EVENTS } from '@/lib/events';

// Restaurant tables are added ahead of generated database types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
type Driver = { id: string; name: string };
type Delivery = { id: string; invoice_number: string; customer_name: string | null };
type Claim = { driver_id: string; order_id: string; currency: string; amount: number };

export function RestaurantDrivers({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { language } = useLanguage();
  const tx = (ar: string, en: string) => language === 'en' ? en : ar;
  const money = useMoney();
  const [pendingNotice, setPendingNotice] = useState(false);
  const { isOnline, syncNow } = useCloudSyncContext();
  const submit = async (fn: string, args: Record<string, unknown>) => {
    const queued = addToQueue('restaurant_driver', { fn, args }, 10);
    if (queued.status === 'failed') throw new Error(queued.error);
    if (fn === 'restaurant_driver_settle_atomic') {
      const key = 'posflow_driver_local_' + String(args._id);
      if (!localStorage.getItem(key)) {
        const localDrawer = getActiveShift()?.id === args._shift;
        const local = processExpense(round8(Number(args._units) / Number(args._rate)), 'transport', undefined, undefined,
          String(args._id), String(args._currency), Number(args._units), Number(args._rate), false, localDrawer);
        if (local.success) {
          const at = queued.occurredAt || queued.createdAt;
          rememberPendingExpense({
            id: String(args._id), type: 'transport', typeLabel: getExpenseTypeLabel('transport'), category: getExpenseCategory('transport'),
            amount: round8(Number(args._units) / Number(args._rate)), date: String(args._date), month: String(args._date).slice(0,7),
            createdAt: at, distributions: [], originalCurrency: String(args._currency),
            originalAmount: Number(args._units), exchangeRate: Number(args._rate),
          });
          localStorage.setItem(key, '1');
          if (localDrawer) markExpensePaidFromDrawer(String(args._shift), String(args._id));
        }
      }
    }
    const confirmed = isOnline && (await syncNow(true, queued.id)).targetSuccess;
    setPendingNotice(!confirmed);
    return { error: null };
  };
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [orders, setOrders] = useState<Delivery[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [mode, setMode] = useState('weekly');
  const [driver, setDriver] = useState('');
  const [name, setName] = useState('');
  const [order, setOrder] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState(() => crypto.randomUUID());

  const reload = async () => {
    const owner = await getOwnerIdForInsert();
    if (!owner) throw new Error(tx('تعذر تحديد المتجر', 'Store unavailable'));
    const read = async (table: string, columns: string, delivery = false) => {
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        let query = db.from(table).select(columns).eq('user_id', owner).order('id').range(offset, offset + 999);
        if (delivery) query = query.eq('order_type', 'delivery').in('status', ['open', 'sent']);
        const result = await query;
        if (result.error) throw new Error(result.error.message);
        rows.push(...(result.data || []));
        if (!result.data || result.data.length < 1000) return { data: rows };
      }
    };
    const results = await Promise.all([
      read('restaurant_drivers', 'id,name'),
      read('restaurant_orders', 'id,invoice_number,customer_name', true),

    ]);
    setDrivers(results[0].data || []); setOrders(results[1].data || []);
    if (driver) {
      const balance = await db.rpc('restaurant_driver_balance', { _driver: driver });
      if (balance.error) throw new Error(balance.error.message);
      setClaims((balance.data || []).map((r: {currency: string; amount: number}) => ({...r,driver_id: driver,order_id: ''})));
    } else setClaims([]);
  };
  useEffect(() => {
    if (open) void reload().catch(e => setError(String(e.message || e)));
    // Dialog reads a fresh server balance each time it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, driver]);

  const run = async (action: 'save' | 'accrue' | 'settle') => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      let result;
      if (action === 'save') {
        if (!name.trim()) throw new Error(tx('أدخل اسم السائق', 'Enter a driver name'));
        result = await submit('restaurant_driver_save_atomic', { _id: operation, _name: name.trim() });
      } else {
        const units = Number(amount);
        if (!driver || !Number.isFinite(units) || (units <= 0 && !(action === 'accrue' && mode === 'store'))) throw new Error(tx('اختر السائق وأدخل مبلغاً موجباً', 'Choose a driver and a positive amount'));
        assertCurrencyUsable(currency);
        const rate = money.getCurrencyDef(currency).rate;
        if (action === 'accrue') {
          if (!order) throw new Error(tx('اختر طلب التوصيل', 'Choose a delivery order'));
          result = await submit('restaurant_delivery_terms_atomic', { _order: order, _driver: driver, _mode: mode, _units: mode === 'store' ? 0 : units, _currency: currency, _rate: rate });
        } else {
          const shift = getCashDrawerId();
          if (!shift) throw new Error(tx('افتح درجاً أولاً', 'Open a drawer first'));
          const refusal = activeShiftCurrencyRefusal(shift, currency, units);
          if (refusal) throw new Error(refusal);
          result = await submit('restaurant_driver_settle_atomic', { _id: operation, _driver: driver, _units: units, _currency: currency, _shift: shift, _rate: rate, _date: toLocalDateString(new Date(deviceNowMs())) });
        }
      }
      if (result.error) throw new Error(result.error.message);
      // A transport retry keeps this id. A confirmed result starts a new action.
      setOperation(crypto.randomUUID());
      setAmount(''); setName(''); setOrder('');
      invalidateExpensesCache(); invalidatePartnersCache();
      emitEvent(EVENTS.EXPENSES_UPDATED); emitEvent(EVENTS.PARTNERS_UPDATED);
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const balances = new Map<string, number>();
  for (const row of claims.filter(c => c.driver_id === driver)) balances.set(row.currency, round8((balances.get(row.currency) || 0) + Number(row.amount)));
  const change = () => setOperation(crypto.randomUUID());
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>{tx('حسابات السائقين', 'Driver accounts')}</DialogTitle></DialogHeader>
      <DialogBody className="space-y-4">
        <div className="flex gap-2"><Input disabled={busy} aria-label={tx('سائق جديد', 'New driver')} placeholder={tx('اسم سائق جديد', 'New driver name')} value={name} onChange={e => { change(); setName(e.target.value); }} /><Button disabled={busy} onClick={() => void run('save')}>{tx('إضافة', 'Add')}</Button></div>
        <select className="w-full rounded border bg-background p-2" disabled={busy} value={driver} onChange={e => { change(); setDriver(e.target.value); }} aria-label={tx('السائق', 'Driver')}>
          <option value="">{tx('اختر السائق', 'Choose driver')}</option>{drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <div>{[...balances].map(([ccy, value]) => <div key={ccy} className="flex justify-between"><span>{ccy}</span><span dir="ltr">{value}</span></div>)}</div>
        <select className="w-full rounded border bg-background p-2" disabled={busy} value={currency} onChange={e => { change(); setCurrency(e.target.value); }} aria-label={tx('العملة', 'Currency')}>
          {money.enabledCurrencies.map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
        </select>
        <Input disabled={busy} inputMode="decimal" value={amount} onChange={e => { change(); setAmount(e.target.value); }} placeholder={tx('مبلغ الأجرة أو التسوية', 'Wage or settlement amount')} />
        <select className="w-full rounded border bg-background p-2" disabled={busy} value={order} onChange={e => { change(); setOrder(e.target.value); }} aria-label={tx('طلب التوصيل', 'Delivery order')}>
          <option value="">{tx('طلب توصيل مفتوح لتحديد أجرته', 'Open delivery to set its wage')}</option>
          {orders.filter(o => !claims.some(c => c.order_id === o.id)).map(o => <option key={o.id} value={o.id}>{o.invoice_number || o.id.slice(0, 8)} {o.customer_name}</option>)}
        </select>
        <select aria-label={tx('طريقة أجرة السائق', 'Driver wage mode')} value={mode} onChange={e => { change(); setMode(e.target.value); }} className="w-full rounded border bg-background p-2">
          <option value="weekly">{tx('على حساب السائق', 'Driver account')}</option>
          <option value="now">{tx('دفع عند العودة', 'Pay on return')}</option>
          <option value="store">{tx('إيراد المتجر دون أجرة', 'Store revenue without wage')}</option>
        </select>
        <p className="text-sm text-muted-foreground">{tx('حدد أجرة الطلب قبل سداد الفاتورة. تصبح مستحقة بعد السداد. عند عودة السائق استخدم زر التسوية لدفع الأجرة أو جزء من الرصيد. المصروف بسعر صرف يوم الدفع.', 'Set the wage before checkout. It becomes owed when paid. On return, use settlement to pay the wage or part of the balance. The expense uses the payment-day rate.')}</p>
        {pendingNotice && <p role="status" className="text-sm">{tx('العملية محفوظة بانتظار المزامنة. الأرصدة المعروضة من آخر قراءة للخادم.', 'Operation saved for sync. Balances show the last server read.')}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !order} onClick={() => void run('accrue')}>{tx('حفظ أجرة الطلب', 'Save delivery wage')}</Button>
          <Button disabled={busy || !driver} variant="outline" onClick={() => void run('settle')}>{tx('تسوية من الدرج', 'Settle from drawer')}</Button>
        </div>
      </DialogBody>
    </DialogContent>
  </Dialog>;
}
