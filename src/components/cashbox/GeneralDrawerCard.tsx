// General store drawer card (D-35): the store's permanent drawer. Shows its balance (from its cloud movements, F-18),
// opens its movement details, lets the owner add cash (starting balance / capital deposit) and count it (optional
// reconciliation: the difference is posted as surplus/shortage, the drawer stays open). Cashier shifts hand their counted
// cash to it when they close and take their opening float from it when they open (server triggers).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FullScreenSheet } from './FullScreenSheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, Landmark } from 'lucide-react';
import { toast } from '@/lib/sonner-bridge';
import { formatMoney, formatDateTime, cn } from '@/lib/utils';
import { round8, getEnabledCurrencies, roundForCurrency } from '@/lib/money-engine';
import { INFLOW_TYPES, OUTFLOW_TYPES } from '@/lib/shift-adopt';
import { addActivityLog } from '@/lib/activity-log';
import { EVENTS } from '@/lib/events';
import { createCoalescedRunner } from '@/lib/coalesced-runner';
import {
  ensureGeneralDrawerCloud, countGeneralDrawerCloud, loadShiftExpectedFromMovements, addShiftTransactionCloud, loadShiftMovements,
  loadGeneralDrawerLastCount, GeneralDrawerLastCount, zeroGeneralDrawerCloud,
} from '@/lib/cloud/cashbox-cloud';
import { ShiftDetailsDialog } from './ShiftDetailsDialog';
import { ShiftFxDialog } from './ShiftFxDialog';
import { GeneralDrawerMatrix } from './GeneralDrawerMatrix';
import type { ShiftMovementRow } from '@/lib/cloud/cashbox-cloud';

const newOpId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2)}`);

// Display cache (stale-while-revalidate): show the last known numbers instantly, then refresh over the network
// in the background — like the other screens. Pure display data; the cloud stays the source of truth (F-18).
type GenDrawerCache = { id: string | null; balance: number | null; byCurrency: Record<string, number>; moves: ShiftMovementRow[]; lastCount: GeneralDrawerLastCount | null };
const genDrawerCacheKey = (uid: string) => `posflow_gendrawer_cache_v1:${uid}`;
const readGenDrawerCache = (uid: string): GenDrawerCache | null => {
  try { const r = localStorage.getItem(genDrawerCacheKey(uid)); return r ? (JSON.parse(r) as GenDrawerCache) : null; } catch { return null; }
};
const writeGenDrawerCache = (uid: string, c: GenDrawerCache) => {
  try { localStorage.setItem(genDrawerCacheKey(uid), JSON.stringify(c)); } catch { /* quota/private mode — ignore, data stays in the cloud */ }
};

export function GeneralDrawerCard({ isOwner, userId, userName, isEn, refreshKey = 0 }: { isOwner: boolean; userId: string; userName: string; isEn: boolean; refreshKey?: number }) {
  // Seed from the display cache once, so the numbers are visible immediately on re-entry.
  const seedRef = useRef<GenDrawerCache | null>(readGenDrawerCache(userId));
  const [id, setId] = useState<string | null>(seedRef.current?.id ?? null);
  const [balance, setBalance] = useState<number | null>(seedRef.current?.balance ?? null);
  // Balance per currency (units of each currency), from the drawer's movements; USD includes the starting balance.
  const [byCurrency, setByCurrency] = useState<Record<string, number>>(seedRef.current?.byCurrency ?? {});
  const [moves, setMoves] = useState<ShiftMovementRow[]>(seedRef.current?.moves ?? []);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [depositCcy, setDepositCcy] = useState('USD');
  const [mode, setMode] = useState<'count' | 'deposit' | null>(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showFx, setShowFx] = useState(false); // D-44: currency exchange inside the general drawer
  const [fullLog, setFullLog] = useState(false); // «السجل الكامل»: every movement incl. periods before the last zero
  const [lastCount, setLastCount] = useState<GeneralDrawerLastCount | null>(seedRef.current?.lastCount ?? null);
  const opRef = useRef(newOpId());
  // Stable object: the details dialog reloads when its shift prop changes.
  // «فترة جديدة»: the balance is real cash and never reset; only the details list starts again from this moment.
  // Stored in the store sync settings so every device of the store shows the same period.
  const readPeriodStart = (): string | null => {
    try {
      const v = (JSON.parse(localStorage.getItem('posflow_settings_v1') || '{}')?.syncSettings || {}).generalDrawerPeriodStart;
      return typeof v === 'string' && v ? v : null;
    } catch { return null; }
  };
  const [periodStart, setPeriodStart] = useState<string | null>(readPeriodStart);
  const [confirmPeriod, setConfirmPeriod] = useState(false);
  const [confirmZero, setConfirmZero] = useState(false);
  const [zeroNote, setZeroNote] = useState('');
  const zeroOpRef = useRef(newOpId());
  // Save the current moment as the start of a new period (the details list starts fresh from here; the balance
  // and older movements are untouched and stay viewable as the previous period's report).
  const markNewPeriod = async (now: string): Promise<boolean> => {
    const { saveUnifiedStoreSettings, loadUnifiedStoreSettings } = await import('@/lib/store-settings-sync');
    const current = loadUnifiedStoreSettings().syncSettings || {};
    const res = await saveUnifiedStoreSettings({ syncSettings: { ...current, generalDrawerPeriodStart: now } });
    if (res && res.success === false) { toast.error(res.message || (isEn ? 'Not saved' : 'لم يُحفظ')); return false; }
    setPeriodStart(now);
    return true;
  };
  const startNewPeriod = async () => {
    const now = new Date().toISOString();
    if (!(await markNewPeriod(now))) return;
    setConfirmPeriod(false);
    addActivityLog('shift_opened', userId, userName, isEn ? 'General drawer: new period started' : 'الصندوق العام: بدء فترة جديدة');
    toast.success(isEn ? 'New period started' : 'بدأت فترة جديدة', { description: isEn ? 'The balance is unchanged' : 'الرصيد لم يتغيّر' });
  };
  // Zero the drawer: push the whole balance out (history kept), then start a fresh period at zero (D-35).
  const doZero = async () => {
    setBusy(true);
    try {
      const res = await zeroGeneralDrawerCloud(zeroNote.trim() || null, zeroOpRef.current);
      void import('@/lib/sync-history').then(m => m.logDirectSync(`direct-zero-${zeroOpRef.current}`, 'general_zero', 'تصفير الصندوق العام', true, undefined, undefined, 'system'));
      addActivityLog('shift_closed', userId, userName, `${isEn ? 'General drawer zeroed' : 'تصفير الصندوق العام'}${res.length ? ': ' + res.map(r => `${r.cleared} ${r.code}`).join('، ') : ''}`);
      await markNewPeriod(new Date().toISOString());
      zeroOpRef.current = newOpId();
      setConfirmZero(false);
      setZeroNote('');
      toast.success(isEn ? 'Drawer zeroed' : 'صُفّر الصندوق', { description: isEn ? 'A new period starts at zero; the old one stays as a report.' : 'بدأت فترة جديدة من الصفر، والقديمة تبقى تقريراً.' });
      await reload();
    } catch (err) {
      console.error('[GeneralDrawerCard] zero failed:', err);
      toast.error(err instanceof Error ? err.message : (isEn ? 'Failed' : 'تعذّرت العملية'));
    } finally {
      setBusy(false);
    }
  };
  const detailsShift = useMemo(() => (showDetails && id
    ? { id, userName: isEn ? 'General drawer' : 'الصندوق العام', openedAt: periodStart || new Date().toISOString(), openingCash: 0, status: 'open' as const, since: fullLog ? null : periodStart }
    : null), [showDetails, id, isEn, periodStart, fullLog]);

  const reload = useCallback(async () => {
    const gid = await ensureGeneralDrawerCloud();
    setId(gid);
    if (!gid) { setBalance(null); return; }
    // The three reads are independent → fetch them in parallel instead of one after another.
    const [bal, rows, lc] = await Promise.all([
      loadShiftExpectedFromMovements(gid, 0),
      loadShiftMovements(gid),
      loadGeneralDrawerLastCount(gid),
    ]);
    const map: Record<string, number> = {};
    rows.forEach(r => {
      const code = (r.currency || 'USD').toUpperCase();
      const units = r.currency_amount ?? r.amount;
      const sign = INFLOW_TYPES.includes(r.type) ? 1 : OUTFLOW_TYPES.includes(r.type) ? -1 : 0;
      map[code] = round8((map[code] || 0) + sign * units);
    });
    setBalance(bal);
    setByCurrency(map);
    setMoves(rows);
    setLastCount(lc);
    writeGenDrawerCache(userId, { id: gid, balance: bal, byCurrency: map, moves: rows, lastCount: lc });
  }, [userId]);
  useEffect(() => { void reload(); }, [reload, refreshKey]);

  // Owner video 2026-12-06: after a sale with no open shift the card kept the old balance until it was opened again,
  // because it loaded only once. It now reloads when a sale or drawer movement reaches the server (the same events the
  // shifts screen listens to) and on the screen's «تحديث» (refreshKey). Close events are merged into one request, and a
  // request never overlaps another: an event during a load runs one more load after it.
  useEffect(() => {
    const runner = createCoalescedRunner(reload, 600);
    const names = [EVENTS.INVOICES_UPDATED, EVENTS.CASH_SHIFTS_UPDATED, EVENTS.EXPENSES_UPDATED];
    names.forEach(n => window.addEventListener(n, runner.trigger));
    return () => { runner.stop(); names.forEach(n => window.removeEventListener(n, runner.trigger)); };
  }, [reload]);

  const submit = async () => {
    if (mode === 'count') {
      const list = countCurrencies
        .filter(c => (counts[c.code] ?? '').trim() !== '')
        .map(c => ({ code: c.code, counted: parseFloat(counts[c.code]), rate: c.code === 'USD' ? 1 : c.rate }));
      if (!id || list.length === 0 || list.some(c => !Number.isFinite(c.counted) || c.counted < 0)) {
        toast.error(isEn ? 'Enter the counted amount' : 'أدخل المبلغ المعدود');
        return;
      }
      setBusy(true);
      try {
        const res = await countGeneralDrawerCloud(list, isEn ? `Counted by ${userName}` : `عدّه ${userName}`, opRef.current);
        void import('@/lib/sync-history').then(m => m.logDirectSync(`direct-count-${opRef.current}`, 'general_count', 'عدّ الصندوق العام', true, undefined, undefined, 'system'));
        const diffs = res.filter(r => r.difference !== 0);
        addActivityLog('shift_closed', userId, userName, `${isEn ? 'General drawer count' : 'عدّ الصندوق العام'}: ${res.map(r => `${r.counted} ${r.code} (${r.difference >= 0 ? '+' : ''}${r.difference})`).join('، ')}`);
        toast.success(diffs.length === 0 ? (isEn ? 'Matched' : 'الصندوق مطابق')
          : diffs.map(r => `${r.difference > 0 ? (isEn ? 'Surplus' : 'فائض') : (isEn ? 'Shortage' : 'عجز')} ${Math.abs(r.difference)} ${r.code}`).join('، '));
        opRef.current = newOpId();
        setMode(null);
        setCounts({});
        await reload();
      } catch (err) {
        console.error('[GeneralDrawerCard] count failed:', err);
        toast.error(err instanceof Error ? err.message : (isEn ? 'Failed' : 'تعذّرت العملية'));
      } finally {
        setBusy(false);
      }
      return;
    }
    const v = parseFloat(amount);
    if (!id || !Number.isFinite(v) || v < 0 || (mode === 'deposit' && v <= 0)) {
      toast.error(isEn ? 'Enter a valid amount' : 'أدخل مبلغاً صحيحاً');
      return;
    }
    setBusy(true);
    try {
      {
        // Deposit in any enabled currency: stored in USD with the original amount and its rate (F-01).
        const rate = depositCcy === 'USD' ? 1 : (getEnabledCurrencies().find(c => c.code.toUpperCase() === depositCcy)?.rate || 0);
        if (!(rate > 0)) throw new Error(isEn ? 'This currency has no exchange rate' : 'لا يوجد سعر صرف لهذه العملة');
        const ok = await addShiftTransactionCloud({
          shiftId: id, type: 'deposit_capital', amount: round8(v / rate), currency: depositCcy, currencyAmount: round8(v), exchangeRate: rate,
          notes: isEn ? 'Cash added to the general drawer' : 'إيداع في الصندوق العام',
        });
        if (!ok) throw new Error(isEn ? 'Could not record the deposit' : 'تعذّر تسجيل الإيداع');
        void import('@/lib/sync-history').then(m => m.logDirectSync(`direct-dep-${opRef.current}`, 'general_deposit', 'إيداع في الصندوق العام', true, undefined, undefined, 'system'));
        addActivityLog('shift_opened', userId, userName, `${isEn ? 'General drawer deposit' : 'إيداع في الصندوق العام'}: ${v} ${depositCcy}`);
        toast.success(isEn ? 'Deposit recorded' : 'تم تسجيل الإيداع');
      }
      opRef.current = newOpId();
      setMode(null);
      setAmount('');
      await reload();
    } catch (err) {
      console.error('[GeneralDrawerCard] action failed:', err);
      toast.error(err instanceof Error ? err.message : (isEn ? 'Failed' : 'تعذّرت العملية'));
    } finally {
      setBusy(false);
    }
  };

  // Currencies to count: USD, the enabled ones, and any currency already in the drawer.
  const enabled = getEnabledCurrencies();
  const countCurrencies = Array.from(new Set(['USD', ...enabled.map(c => c.code.toUpperCase()), ...Object.keys(byCurrency)]))
    .map(code => ({ code, rate: code === 'USD' ? 1 : (enabled.find(c => c.code.toUpperCase() === code)?.rate || 0) }));

  const lastCountLine = lastCount ? (
    <div dir={isEn ? 'ltr' : 'rtl'} className={cn(
      'text-[11.5px] leading-snug rounded-lg px-2.5 py-1.5 border',
      lastCount.matched ? 'bg-success/10 border-success/30 text-success' : 'bg-warning/10 border-warning/40 text-warning-foreground',
    )}>
      <span className="font-semibold">{isEn ? 'Last count' : 'آخر مطابقة'}:</span>{' '}
      <span dir="ltr" className="tabular-nums">{formatDateTime(lastCount.at)}</span>{' — '}
      {lastCount.matched
        ? <span className="font-semibold">{isEn ? 'Perfect match ✓' : 'مطابقة تامّة ✓'}</span>
        : <span className="font-semibold">{lastCount.diffs.map(d =>
            `${d.difference > 0 ? (isEn ? 'Surplus' : 'فائض') : (isEn ? 'Shortage' : 'عجز')} ${Math.abs(Number(d.difference))} ${d.code}`
          ).join(' · ')}</span>}
    </div>
  ) : null;

  if (!id) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-base">
            <Landmark className="h-4 w-4 text-primary" />
            {isEn ? 'General store drawer' : 'الصندوق العام'}
          </CardTitle>
          <CardDescription>
            {isEn ? 'Cash outside shifts, plus the cash of every closed shift.' : 'النقد خارج الورديات، ونقد كل وردية عند إغلاقها.'}
          </CardDescription>
        </div>
        <div className="shrink-0 rounded-xl border border-border bg-muted/50 px-2.5 py-1 text-end">
          <div className="text-[10px] text-muted-foreground leading-tight">{isEn ? 'USD equivalent' : 'المعادل بالدولار'}</div>
          <div dir="ltr" className={balance !== null && balance < 0 ? 'text-sm font-black tabular-nums text-destructive' : 'text-sm font-black tabular-nums'}>
            {balance === null ? '—' : formatMoney(balance, 'USD')}
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0 pb-0">
        <GeneralDrawerMatrix byCurrency={byCurrency} moves={moves} since={periodStart} isEn={isEn} />
      </CardContent>
      <CardContent className="flex flex-wrap gap-2 pt-4">
        <Button size="sm" variant="outline" onClick={() => { setFullLog(false); setShowDetails(true); }}>{isEn ? 'Details' : 'التفاصيل'}</Button>
        {periodStart && <Button size="sm" variant="outline" onClick={() => { setFullLog(true); setShowDetails(true); }}>{isEn ? 'Full log' : 'السجل الكامل'}</Button>}
        {isOwner && <Button size="sm" variant="outline" onClick={() => { setMode('deposit'); setAmount(''); }}>{isEn ? 'Add cash' : 'إيداع'}</Button>}
        {isOwner && id && <Button size="sm" variant="outline" onClick={() => setShowFx(true)}>{isEn ? 'Exchange currency' : 'تحويل عملة'}</Button>}
        {isOwner && <Button size="sm" onClick={() => { setMode('count'); setCounts({}); opRef.current = newOpId(); }}>{isEn ? 'Count the drawer' : 'عدّ الصندوق'}</Button>}
        {isOwner && <Button size="sm" variant="outline" onClick={() => setConfirmPeriod(true)}>{isEn ? 'New period' : 'فترة جديدة'}</Button>}
        {isOwner && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => { setConfirmZero(true); setZeroNote(''); zeroOpRef.current = newOpId(); }}>{isEn ? 'Zero the drawer' : 'تصفير الصندوق'}</Button>}
        {lastCountLine && <div className="w-full">{lastCountLine}</div>}
      </CardContent>

      <FullScreenSheet
        open={mode !== null}
        onClose={() => setMode(null)}
        isEn={isEn}
        icon={<Landmark className="h-5 w-5 text-primary" />}
        title={mode === 'count' ? (isEn ? 'Count the general drawer' : 'عدّ الصندوق العام') : (isEn ? 'Add cash to the general drawer' : 'إيداع في الصندوق العام')}
        bodyClassName="max-w-2xl w-full mx-auto p-4 sm:p-6 pb-28 space-y-3"
        footer={<>
          <Button variant="outline" onClick={() => setMode(null)}>{isEn ? 'Cancel' : 'إلغاء'}</Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {isEn ? 'Save' : 'حفظ'}
          </Button>
        </>}
      >
            {mode === 'count' && lastCountLine}
            {mode === 'count' && (
              <div className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground space-y-1">
                <p>{isEn
                  ? 'Count what is physically in the general drawer, each currency in its own units. The app compares it with the expected amount and records any difference as surplus or shortage.'
                  : 'عدّ ما هو موجود فعلاً في الصندوق العام، كل عملة بوحداتها هي (الليرة بالليرة والدولار بالدولار). يقارنه التطبيق بالمتوقع ويسجّل أي فرق كفائض أو عجز.'}</p>
                <p>{isEn ? 'A negative expected amount means more went out in that currency than came in.' : 'المتوقع السالب يعني أن ما خرج بهذه العملة أكثر مما دخل بها.'}</p>
                <Button type="button" size="sm" variant="ghost" className="h-7 px-2"
                  onClick={() => setCounts(Object.fromEntries(countCurrencies.map(c => [c.code, String(Math.max(0, byCurrency[c.code] ?? 0))])))}>
                  {isEn ? 'Fill with the expected amounts' : 'تعبئة بالمبالغ المتوقعة'}
                </Button>
              </div>
            )}
            {mode === 'count' ? countCurrencies.map(c => (
              <div key={c.code} className="space-y-1">
                <Label className="flex justify-between gap-2">
                  <span>{isEn ? 'Counted' : 'المعدود'} {c.code}</span>
                  <span className="text-xs text-muted-foreground">
                    {isEn ? 'Expected' : 'المتوقع'}:{' '}
                    <b dir="ltr" className={(byCurrency[c.code] ?? 0) < 0 ? 'tabular-nums text-destructive' : 'tabular-nums text-foreground'}>{roundForCurrency(byCurrency[c.code] ?? 0, c.code)} {c.code}</b>
                  </span>
                </Label>
                <Input type="number" inputMode="decimal" min="0" value={counts[c.code] ?? ''} disabled={c.code !== 'USD' && !c.rate}
                  onChange={e => setCounts(prev => ({ ...prev, [c.code]: e.target.value }))} />
              </div>
            )) : (
              <div className="space-y-2">
                <Label>{isEn ? 'Currency' : 'العملة'}</Label>
                <div className="flex flex-wrap gap-2">
                  {countCurrencies.filter(c => c.code === 'USD' || c.rate > 0).map(c => (
                    <button key={c.code} type="button" onClick={() => setDepositCcy(c.code)}
                      className={cn('rounded-full h-9 px-4 text-sm font-bold transition-all select-none',
                        depositCcy === c.code ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-muted text-muted-foreground hover:text-foreground')}>
                      {c.code}
                    </button>
                  ))}
                </div>
                <Label>{isEn ? `Amount (${depositCcy})` : `المبلغ (${depositCcy})`}</Label>
                <Input type="number" inputMode="decimal" min="0" value={amount} onChange={e => setAmount(e.target.value)} />
                <p className="text-xs text-muted-foreground">{isEn ? 'This ADDS cash to the drawer. To empty it use «Zero the drawer».' : 'هذه الشاشة تضيف نقداً إلى الصندوق. لتفريغه استخدم «تصفير الصندوق».'}</p>
              </div>
            )}
            {mode === 'count' && (
              <p className="text-xs text-muted-foreground">{isEn ? 'Optional. Leave a currency empty to skip it. Each difference is recorded as surplus or shortage in its currency; the drawer stays open.' : 'اختياري. اترك العملة فارغة لتخطّيها. كل فرق يُسجَّل فائضاً أو عجزاً بعملته، والصندوق يبقى مفتوحاً.'}</p>
            )}
      </FullScreenSheet>

      <FullScreenSheet
        open={confirmPeriod}
        onClose={() => setConfirmPeriod(false)}
        isEn={isEn}
        title={isEn ? 'Start a new period?' : 'بدء فترة جديدة؟'}
        icon={<Landmark className="h-5 w-5 text-primary" />}
        footer={<>
          <Button variant="outline" onClick={() => setConfirmPeriod(false)}>{isEn ? 'Cancel' : 'إلغاء'}</Button>
          <Button onClick={() => void startNewPeriod()}>{isEn ? 'Start new period' : 'بدء فترة جديدة'}</Button>
        </>}
      >
        <div className="space-y-2 text-sm">
          <p>{isEn
            ? 'The details list will start empty from now. Older movements stay saved («Show all movements» and reports).'
            : 'قائمة التفاصيل تبدأ فارغة من الآن. الحركات القديمة تبقى محفوظة («عرض كل الحركات» والتقارير).'}</p>
          <p className="font-bold">{isEn
            ? 'The balance does NOT change: it is the real cash in the drawer.'
            : 'الرصيد لا يتغيّر: هو النقد الموجود فعلاً في الصندوق.'}</p>
          <p className="text-muted-foreground">{isEn ? 'Tip: count the drawer first so the new period starts matched.' : 'نصيحة: اعمل «عدّ الصندوق» قبلها حتى تبدأ الفترة مطابقة.'}</p>
        </div>
      </FullScreenSheet>

      <FullScreenSheet
        open={confirmZero}
        onClose={() => setConfirmZero(false)}
        isEn={isEn}
        tone="destructive"
        disableBack={busy}
        icon={<Landmark className="h-5 w-5 text-destructive" />}
        title={isEn ? 'Zero the general drawer?' : 'تصفير الصندوق العام؟'}
        subtitle={isEn ? 'The balance becomes zero; nothing is deleted.' : 'يصبح الرصيد صفراً، ولا يُحذف شيء.'}
        footer={<>
          <Button variant="outline" disabled={busy} onClick={() => setConfirmZero(false)}>{isEn ? 'Cancel' : 'إلغاء'}</Button>
          <Button variant="destructive" disabled={busy} onClick={() => void doZero()}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {isEn ? 'Zero now' : 'تصفير الآن'}
          </Button>
        </>}
      >
        <div className="space-y-3 text-sm">
          <p>{isEn
            ? 'The whole balance is pushed out of the drawer so it reads zero. Every past movement stays saved and viewable as the previous period (reports / «Show all movements»). A new period then starts at zero and you build on it.'
            : 'يُسحب كامل الرصيد من الصندوق ليصبح صفراً. كل الحركات القديمة تبقى محفوظة وتُشاهَد كفترة سابقة (التقارير / «عرض كل الحركات»). ثم تبدأ فترة جديدة من الصفر تبني عليها.'}</p>
          {(() => {
            const nonZero = Object.entries(byCurrency).filter(([, v]) => Math.abs(v) > 0);
            if (nonZero.length === 0) return <p className="font-bold text-muted-foreground">{isEn ? 'The drawer is already empty.' : 'الصندوق فارغ أصلاً.'}</p>;
            return (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 space-y-1">
                <p className="text-xs font-semibold text-destructive">{isEn ? 'Will be cleared:' : 'سيُصفَّر:'}</p>
                {nonZero.map(([code, v]) => (
                  <div key={code} className="flex items-center justify-between text-sm">
                    <span>{code}</span>
                    <span dir="ltr" className={v < 0 ? 'tabular-nums font-bold text-info' : 'tabular-nums font-bold text-destructive'}>
                      {v > 0 ? '−' : '+'}{roundForCurrency(Math.abs(v), code)} {code}
                    </span>
                  </div>
                ))}
              </div>
            );
          })()}
          <div className="space-y-1">
            <Label>{isEn ? 'Reason (optional)' : 'السبب (اختياري)'}</Label>
            <Input value={zeroNote} onChange={e => setZeroNote(e.target.value)} placeholder={isEn ? 'e.g. cash taken out' : 'مثال: سحب النقد'} />
          </div>
        </div>
      </FullScreenSheet>

      <ShiftDetailsDialog
        shift={detailsShift}
        isEn={isEn}
        onClose={() => setShowDetails(false)}
      />
      {id && showFx && <ShiftFxDialog open={showFx} onOpenChange={setShowFx} shiftId={id} onDone={() => void reload()} />}
    </Card>
  );
}
