// Restaurant tables screen (owner 2026-12-10, docs/HANDOFF.md R-4..R-8, phase 1.3). Tables busy/free + a side panel of
// open orders; a table opens its order: add items (never ingredients), cancel an item (anyone, R-7), move or cancel the
// order. The owner adds, renames and removes tables. No money here: paying a table is the POS checkout (phase 1.4).
// Works offline: every action is queued and shown at once (restaurant-cloud).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Armchair, ArrowLeftRight, Ban, Bike, CreditCard, HandCoins, Loader2, ShoppingBag, Minus, MonitorSmartphone, MoreVertical, Pencil, Percent, Plus, Search, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { RestaurantLanSettings } from '@/components/RestaurantLan';
import { lockLanOrder, lanStatus } from '@/lib/restaurant-lan';
import { RestaurantDrivers } from '@/components/RestaurantDrivers';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn, formatCurrency } from '@/lib/utils';
import { useLanguage } from '@/hooks/language-context';
import { useUserRole } from '@/hooks/user-role-context';
import { useAuth } from '@/hooks/auth-context';
import { showSmartToast } from '@/hooks/use-smart-toast';
import { EVENTS, subscribeToEvent } from '@/lib/events';
import { deviceNowMs } from '@/lib/device-clock';
import { isItemSellable } from '@/lib/restaurant-items';
import { loadProductsCloud, type Product } from '@/lib/cloud/products-cloud';
import { ensureRestaurantSystemItems, findRestaurantSystemItems, loadRestaurantState, loadTipReport, requestRestaurantPay, restaurantView, runRestaurantOp, RESTAURANT_UPDATED } from '@/lib/cloud/restaurant-cloud';
import { externalOrders, orderCartLines, orderTotal, payExtraCartLines, payExtras, RESTAURANT_SYSTEM_BARCODES, tableBoard, type PayExtraKind, type WaiterTips, type RestaurantOrder, type RestaurantState, type RestaurantSubmitResult } from '@/lib/restaurant-orders';
import { round8, toUsd } from '@/lib/money-engine';
import { getActiveStoreCurrency } from '@/lib/currencies';

const EMPTY: RestaurantState = { tables: [], orders: [], items: [] };
// R-5: only the main device takes the money. Set once on that device by the owner (this device only; never synced).
const MAIN_DEVICE_KEY = 'posflow_restaurant_main_device';
const readMainDevice = () => { try { return localStorage.getItem(MAIN_DEVICE_KEY) === '1'; } catch { return false; } };
// Phase 2 (owner 2026-12-10): one service-charge percentage for every table (0 = off), set by the owner on the main device
// (the only device that takes payment, R-5). Kept on that device only; never synced.
const SERVICE_PCT_KEY = 'posflow_restaurant_service_pct';
const readServicePct = () => { try { const v = Number(localStorage.getItem(SERVICE_PCT_KEY)); return Number.isFinite(v) && v > 0 && v <= 100 ? v : 0; } catch { return 0; } };
const SYSTEM_BARCODES = new Set(Object.values(RESTAURANT_SYSTEM_BARCODES));
/** A typed amount: empty = 0; anything else must be a finite number ≥ 0 (null = invalid). */
const parseAmount = (v: string): number | null => { const t = v.trim().replace(',', '.'); if (!t) return 0; const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : null; };

function minutesSince(iso: string | null | undefined): number | null {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((deviceNowMs() - t) / 60000)) : null;
}

export default function RestaurantTables() {
  const { language, isRTL } = useLanguage();
  const isEn = language === 'en';
  const tx = useCallback((ar: string, en: string) => (isEn ? en : ar), [isEn]);
  const { isCashier } = useUserRole();
  const { profile } = useAuth();
  const myName = (profile as { full_name?: string | null } | null)?.full_name || null;
  const canManageTables = !isCashier; // server: only the owner adds/renames/removes tables (RLS)
  const navigate = useNavigate();
  const [mainDeviceFlag, setIsMainDevice] = useState(readMainDevice);
  const isMainDevice = lanStatus().mode === 'host' || mainDeviceFlag;
  const toggleMainDevice = () => {
    if (lanStatus().mode !== 'off') { showSmartToast({type: 'warning', title: tx('أوقف ربط الشبكة أولاً بعد إقفال الطلبات', 'Stop the LAN link after closing orders first')} as never); return; }
    const next = !isMainDevice;
    try { if (next) localStorage.setItem(MAIN_DEVICE_KEY, '1'); else localStorage.removeItem(MAIN_DEVICE_KEY); } catch { /* not saved */ }
    setIsMainDevice(next);
  };
  const [servicePct, setServicePct] = useState(readServicePct);
  const [serviceDialog, setServiceDialog] = useState<string | null>(null);
  const saveServicePct = () => {
    const n = parseAmount(serviceDialog ?? '');
    if (n === null || n > 100) { showSmartToast({ type: 'error', title: tx('نسبة غير صحيحة', 'Invalid percentage'), description: tx('من 0 إلى 100. صفر = إيقاف.', 'From 0 to 100. Zero = off.') } as never); return; }
    try { if (n > 0) localStorage.setItem(SERVICE_PCT_KEY, String(n)); else localStorage.removeItem(SERVICE_PCT_KEY); } catch { /* not saved */ }
    setServicePct(n > 0 ? n : 0);
    setServiceDialog(null);
  };
  // 2.1b tips per waiter (owner): today / last 7 days / this month, by the device's local day.
  const [driversOpen, setDriversOpen] = useState(false);
  const [tipPeriod, setTipPeriod] = useState<'today' | 'week' | 'month' | null>(null);
  const [tipRows, setTipRows] = useState<WaiterTips[] | null | 'loading'>(null);
  useEffect(() => {
    if (!tipPeriod) return;
    const now = new Date(deviceNowMs());
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const from = tipPeriod === 'today' ? startOfDay
      : tipPeriod === 'week' ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime()
        : new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let alive = true;
    setTipRows('loading');
    void loadTipReport(from, now.getTime() + 60000).then(r => { if (alive) setTipRows(r); });
    return () => { alive = false; };
  }, [tipPeriod]);
  // Pay dialog (phase 2): tip and delivery fee typed in the store's active currency, converted to USD (the accounting base).
  const [payDialog, setPayDialog] = useState<{ orderId: string; label: string; tip: string; deliveryFee: string } | null>(null);

  const [base, setBase] = useState<RestaurantState>(EMPTY);
  const [fromServer, setFromServer] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const [products, setProducts] = useState<Product[]>([]);
  const [openTableId, setOpenTableId] = useState<string | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [qty, setQty] = useState(1);
  const [tableDialog, setTableDialog] = useState<{ mode: 'add' | 'rename'; id?: string; name: string } | null>(null);
  const [confirmCancelOrder, setConfirmCancelOrder] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [moveOrderId, setMoveOrderId] = useState<string | null>(null);
  // 1.5 external orders (R-9): takeaway and delivery
  const [openExternalId, setOpenExternalId] = useState<string | null>(null);
  const [extDialog, setExtDialog] = useState<{ orderType: 'takeaway' | 'delivery'; customerName: string; customerPhone: string; deliveryAddress: string; notes: string } | null>(null);
  const [sendDialog, setSendDialog] = useState<{ orderId: string; driver: string } | null>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(async () => {
    const r = await loadRestaurantState();
    setBase(r.state);
    setFromServer(r.fromServer);
    setLoading(false);
  }, []);
  const reloadSoon = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => { void reload(); }, 300);
  }, [reload]);

  useEffect(() => {
    void reload();
    loadProductsCloud().then(setProducts).catch((e) => console.error('[Restaurant] products load failed:', e));
    const offs = [
      subscribeToEvent(RESTAURANT_UPDATED, reloadSoon),          // this device's actions and queue replays
      subscribeToEvent(EVENTS.SYNC_QUEUE_UPDATED, reloadSoon),   // a queued action reached the server
      subscribeToEvent(EVENTS.PRODUCTS_UPDATED, () => { loadProductsCloud().then(setProducts).catch(() => {}); }),
    ];
    // Other devices: realtime (use-realtime-sync) emits RESTAURANT_UPDATED; this poll is the fallback. The tick refreshes "minutes ago".
    const poll = setInterval(() => { void reload(); setTick(n => n + 1); }, 30000);
    return () => { offs.forEach(off => off()); clearInterval(poll); if (reloadTimer.current) clearTimeout(reloadTimer.current); };
  }, [reload, reloadSoon]);

  const view = useMemo(() => restaurantView(base), [base]);
  const board = useMemo(() => tableBoard(view), [view]);
  const external = useMemo(() => externalOrders(view), [view]);
  const sellable = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(p => isItemSellable(p, 'restaurant') && !SYSTEM_BARCODES.has(p.barcode))
      .filter(p => !q || p.name.toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q))
      .slice(0, 60);
  }, [products, search]);

  const openCard = board.find(c => c.table.id === openTableId) || null;
  const externalOpen = openCard ? null : external.find(o => o.id === openExternalId) || null;
  const externalLabel = useCallback((o: RestaurantOrder) =>
    `${o.orderType === 'delivery' ? tx('توصيل', 'Delivery') : tx('سفري', 'Takeaway')}${o.customerName ? ` · ${o.customerName}` : ''}`, [tx]);
  // The order dialog shows a table's open orders, or one external order (it closes by itself once that order is paid or cancelled).
  const tableOrders = openCard ? openCard.openOrders : externalOpen ? [externalOpen] : [];
  const dialogTitle = openCard ? openCard.table.name : externalOpen ? externalLabel(externalOpen) : '';
  const closeOrderDialog = () => { setOpenTableId(null); setOpenExternalId(null); setActiveOrderId(null); };
  const activeOrder = tableOrders.find(o => o.id === activeOrderId) || tableOrders[0] || null;
  const activeItems = activeOrder ? view.items.filter(i => i.orderId === activeOrder.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];

  const act = useCallback(async (run: () => Promise<RestaurantSubmitResult>, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await run();
      if (r === 'unchanged') {
        showSmartToast({ type: 'warning', title: tx('تغيّر من جهاز آخر', 'Changed on another device'), description: tx('تم تحديث الشاشة.', 'The screen was refreshed.') } as never);
      } else if (r === 'queued') {
        showSmartToast({ type: 'info', title: tx('حُفظ على الجهاز', 'Saved on this device'), description: tx('سيُرفع عند عودة الاتصال.', 'It will upload when the connection is back.') } as never);
      } else if (done) {
        showSmartToast({ type: 'success', title: done } as never);
      }
      return true;
    } catch (e) {
      console.error('[Restaurant] action refused:', e);
      showSmartToast({ type: 'error', title: tx('لم يتم', 'Not done'), description: String((e as { message?: string })?.message || e) } as never);
      return false;
    } finally {
      setBusy(false);
      reloadSoon();
    }
  }, [tx, reloadSoon]);

  const addItem = async (p: Product) => {
    if (!openCard && !externalOpen) return;
    if (activeOrder && activeOrder.status !== 'open') return; // out with the driver: nothing is added (server guard too)
    let orderId = activeOrder?.id;
    if (!orderId && openCard) {
      // First item on a free table opens its order (R-4: any device, any waiter).
      const newId = crypto.randomUUID();
      const ok = await act(() => runRestaurantOp({ kind: 'order_open', id: newId, orderType: 'table', tableId: openCard.table.id, openedByName: myName }));
      if (!ok) return;
      orderId = newId;
      setActiveOrderId(newId);
    }
    if (!orderId) return;
    const id = crypto.randomUUID();
    const oid = orderId;
    await act(() => runRestaurantOp({ kind: 'item_add', id, orderId: oid, productId: p.id, productName: p.name, unitPrice: Number(p.salePrice) || 0, quantity: qty, addedByName: myName }));
    setQty(1);
  };

  const saveTable = async () => {
    if (!tableDialog) return;
    const name = tableDialog.name.trim();
    const ok = tableDialog.mode === 'add'
      ? await act(() => runRestaurantOp({ kind: 'table_add', id: crypto.randomUUID(), name, sortOrder: (board.at(-1)?.table.sortOrder ?? 0) + 1 }), tx('أضيفت الطاولة', 'Table added'))
      : await act(() => runRestaurantOp({ kind: 'table_rename', id: tableDialog.id as string, name }), tx('تم تغيير الاسم', 'Renamed'));
    if (ok) setTableDialog(null);
  };

  const money = (usd: number) => formatCurrency(usd);

  // Phase 2 pay step: the extras (service %, delivery fee, tip) become lines of the SAME sale on the 3 system items (D-59).
  const payOrder = payDialog ? view.orders.find(o => o.id === payDialog.orderId) || null : null;
  const paySubtotal = payDialog ? orderTotal(view, payDialog.orderId) : 0;
  const payCurrency = getActiveStoreCurrency();
  const payCalc = (() => {
    if (!payDialog || !payOrder) return null;
    const tip = parseAmount(payDialog.tip), fee = parseAmount(payDialog.deliveryFee);
    if (tip === null || fee === null) return null;
    try {
      const extras = payExtras({ orderType: payOrder.orderType, subtotalUsd: paySubtotal, servicePct,
        deliveryFeeUsd: toUsd(fee, payCurrency.code), tipUsd: toUsd(tip, payCurrency.code) });
      return { extras, totalUsd: round8(extras.reduce((t, e) => t + e.amountUsd, paySubtotal)) };
    } catch { return null; }
  })();
  const extraName = (k: PayExtraKind) => k === 'service' ? tx('رسوم خدمة', 'Service charge') : k === 'delivery' ? tx('أجرة توصيل', 'Delivery fee') : tx('بقشيش', 'Tip');

  const confirmPay = async () => {
    const d = payDialog;
    if (!d || !payOrder || !payCalc) return;
    if (products.length === 0) {
      showSmartToast({ type: 'error', title: tx('الأصناف لم تُحمّل بعد', 'Items are not loaded yet'), description: tx('انتظر لحظة ثم أعد المحاولة.', 'Wait a moment and try again.') } as never);
      return;
    }
    let current = products;
    let systemItems = findRestaurantSystemItems(current);
    if (canManageTables && payCalc.extras.some(e => !systemItems[e.kind])) {
      // The owner's device creates the missing system items once (a cashier cannot add items; the server would refuse it).
      setBusy(true);
      try {
        await ensureRestaurantSystemItems(current);
        current = await loadProductsCloud();
        setProducts(current);
        systemItems = findRestaurantSystemItems(current);
      } catch (e) {
        console.error('[Restaurant] system items create failed:', e);
      } finally { setBusy(false); }
    }
    const extra = payExtraCartLines(payCalc.extras, systemItems);
    if (extra.missing.length > 0) {
      // Never send the order without an amount the customer is paying (it would be lost from the drawer and the reports).
      showSmartToast({ type: 'error', title: tx('بنود غير جاهزة', 'Items not ready'),
        description: `${extra.missing.map(extraName).join('، ')} — ${tx('افتح شاشة الطاولات من حساب المالك مرة واحدة لإنشائها.', 'Open the tables screen once from the owner account to create them.')}` } as never);
      return;
    }
    const out = orderCartLines(view, d.orderId, new Set(current.map(p => p.id)));
    try { await lockLanOrder(d.orderId, true, view); } catch(e) {
      showSmartToast({type: 'warning', title: String((e as Error).message)} as never); reloadSoon(); return;
    }
    requestRestaurantPay({ orderId: d.orderId, label: d.label, lines: [...out.lines, ...extra.lines], missing: out.missing });
    setPayDialog(null);
    closeOrderDialog();
    navigate('/');
  };

  const saveExternal = async () => {
    if (!extDialog) return;
    const id = crypto.randomUUID();
    const d = extDialog;
    if (await act(() => runRestaurantOp({ kind: 'order_open', id, orderType: d.orderType, tableId: null, customerName: d.customerName,
      customerPhone: d.customerPhone, deliveryAddress: d.orderType === 'delivery' ? d.deliveryAddress : null, notes: d.notes, openedByName: myName }))) {
      setExtDialog(null); setOpenTableId(null); setOpenExternalId(id); setActiveOrderId(id); setSearch(''); setQty(1);
    }
  };

  return (
    <div className="p-3 md:p-6 space-y-4" dir={isRTL ? 'rtl' : 'ltr'}>
      <PageHeader
        title={tx('الطاولات', 'Tables')}
        subtitle={fromServer ? tx('مشغولة ومتاحة، تتحدث من كل الأجهزة', 'Busy and free, updated from every device') : tx('بدون اتصال: آخر نسخة على الجهاز', 'Offline: last copy on this device')}
        icon={<Armchair className="w-6 h-6" />}
        actions={canManageTables ? (
          <div className="flex flex-wrap gap-2">
            <Button variant={isMainDevice ? 'default' : 'outline'} onClick={toggleMainDevice}
              title={tx('الجهاز الرئيسي فقط يقبض ثمن الطاولات', 'Only the main device takes payment for tables')}>
              <MonitorSmartphone className="w-4 h-4 me-1" />{isMainDevice ? tx('هذا الجهاز رئيسي', 'Main device') : tx('اجعل هذا الجهاز رئيسياً', 'Make this the main device')}
            </Button>
            <Button variant="outline" onClick={() => setDriversOpen(true)}>{tx('حسابات السائقين', 'Driver accounts')}</Button>
            <Button variant="outline" onClick={() => setTipPeriod('today')}>
              <HandCoins className="w-4 h-4 me-1" />{tx('البقشيش', 'Tips')}
            </Button>
            <Button variant="outline" onClick={() => setServiceDialog(servicePct > 0 ? String(servicePct) : '')}
              title={tx('نسبة رسوم الخدمة لكل الطاولات (هذا الجهاز)', 'Service charge for every table (this device)')}>
              <Percent className="w-4 h-4 me-1" />{servicePct > 0 ? tx(`رسوم الخدمة ${servicePct}%`, `Service ${servicePct}%`) : tx('رسوم الخدمة: متوقفة', 'Service charge: off')}
            </Button>
            <Button onClick={() => setTableDialog({ mode: 'add', name: '' })} disabled={busy}>
              <Plus className="w-4 h-4 me-1" />{tx('إضافة طاولة', 'Add table')}
            </Button>
          </div>
        ) : undefined}
      />

      <RestaurantLanSettings isOwner={canManageTables} />
      {lanStatus().cloudRefused > 0 && <p role="alert" className="border border-destructive rounded p-3 text-destructive">{tx('توجد طلبات شبكة رفضها الخادم. راجع العمليات المرفوضة في المزامنة وطابقها قبل المتابعة؛ استلام الرئيسي لا يعني نجاح السحابة.', 'Some LAN events were refused by the server. Review refused sync operations and reconcile before continuing; main-device receipt is not cloud confirmation.')}</p>}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div>
          {loading ? (
            <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin" /></div>
          ) : board.length === 0 ? (
            <div className="text-center text-muted-foreground py-16 border rounded-xl">
              {canManageTables ? tx('لا توجد طاولات بعد. أضف أول طاولة.', 'No tables yet. Add the first one.') : tx('لا توجد طاولات بعد. يضيفها صاحب المتجر.', 'No tables yet. The store owner adds them.')}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
              {board.map(card => {
                const mins = minutesSince(card.since);
                const lines = card.openOrders.reduce((n, o) => n + view.items.filter(i => i.orderId === o.id && i.status === 'active').length, 0);
                return (
                  <div key={card.table.id}
                    className={cn('relative rounded-xl border-2 p-3 min-h-[112px] cursor-pointer transition-colors',
                      card.busy ? 'border-orange-500 bg-orange-50 dark:bg-orange-950/30' : 'border-emerald-500/60 bg-emerald-50/60 dark:bg-emerald-950/20')}
                    onClick={() => { setOpenTableId(card.table.id); setActiveOrderId(card.openOrders[0]?.id ?? null); setSearch(''); setQty(1); }}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-lg break-words">{card.table.name}</span>
                      {canManageTables && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild onClick={e => e.stopPropagation()}>
                            <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0"><MoreVertical className="w-4 h-4" /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent onClick={e => e.stopPropagation()}>
                            <DropdownMenuItem onClick={() => setTableDialog({ mode: 'rename', id: card.table.id, name: card.table.name })}>
                              <Pencil className="w-4 h-4 me-2" />{tx('تغيير الاسم', 'Rename')}
                            </DropdownMenuItem>
                            <DropdownMenuItem disabled={card.busy} className="text-destructive"
                              onClick={() => act(() => runRestaurantOp({ kind: 'table_archive', id: card.table.id }), tx('حُذفت الطاولة', 'Table removed'))}>
                              <Trash2 className="w-4 h-4 me-2" />{card.busy ? tx('مشغولة: لا تُحذف', 'Busy: cannot remove') : tx('حذف الطاولة', 'Remove table')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                    <Badge variant={card.busy ? 'default' : 'secondary'} className={cn('mt-1', card.busy && 'bg-orange-500')}>
                      {card.busy ? tx('مشغولة', 'Busy') : tx('متاحة', 'Free')}
                    </Badge>
                    {card.busy && (
                      <div className="mt-2 text-sm space-y-0.5">
                        <div className="font-semibold">{money(card.total)}</div>
                        <div className="text-muted-foreground">
                          {tx(`${lines} صنف`, `${lines} items`)}{mins !== null ? ` · ${tx(`منذ ${mins} د`, `${mins} min`)}` : ''}
                          {card.openOrders.length > 1 ? ` · ${tx(`${card.openOrders.length} طلبات`, `${card.openOrders.length} orders`)}` : ''}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Side panel (R-8): what is open right now */}
        <aside className="rounded-xl border p-3 space-y-3 h-fit">
          <div className="font-bold">{tx('الطلبات المفتوحة', 'Open orders')}</div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setExtDialog({ orderType: 'takeaway', customerName: '', customerPhone: '', deliveryAddress: '', notes: '' })}>
              <ShoppingBag className="w-4 h-4 me-1" />{tx('سفري', 'Takeaway')}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setExtDialog({ orderType: 'delivery', customerName: '', customerPhone: '', deliveryAddress: '', notes: '' })}>
              <Bike className="w-4 h-4 me-1" />{tx('توصيل', 'Delivery')}
            </Button>
          </div>
          {board.filter(c => c.busy).length === 0 && external.length === 0 && (
            <div className="text-sm text-muted-foreground">{tx('لا يوجد طلب مفتوح.', 'No open order.')}</div>
          )}
          {board.filter(c => c.busy).map(c => (
            <button key={c.table.id} className="w-full flex items-center justify-between rounded-lg border px-3 py-2 text-start hover:bg-muted"
              onClick={() => { setOpenTableId(c.table.id); setActiveOrderId(c.openOrders[0]?.id ?? null); setSearch(''); setQty(1); }}>
              <span className="font-medium">{c.table.name}</span>
              <span className="text-sm">{money(c.total)}</span>
            </button>
          ))}
          {external.map(o => (
            <button key={o.id} className="w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-start hover:bg-muted"
              onClick={() => { setOpenTableId(null); setOpenExternalId(o.id); setActiveOrderId(o.id); setSearch(''); setQty(1); }}>
              <span className="min-w-0">
                <span className="font-medium break-words">{externalLabel(o)}</span>
                {o.status === 'sent' && (
                  <Badge variant="secondary" className="ms-2">{tx('مع السائق', 'With the driver')}{o.driverName ? ` · ${o.driverName}` : ''}</Badge>
                )}
              </span>
              <span className="text-sm shrink-0">{money(orderTotal(view, o.id))}</span>
            </button>
          ))}
        </aside>
      </div>

      {/* The table's order */}
      <Dialog open={!!openCard || !!externalOpen} onOpenChange={(v) => { if (!v) closeOrderDialog(); }}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UtensilsCrossed className="w-5 h-5" />{dialogTitle}
              {activeOrder?.openedByName ? <span className="text-sm font-normal text-muted-foreground">· {activeOrder.openedByName}</span> : null}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            {tableOrders.length > 1 && (
              <div className="flex flex-wrap gap-2 mb-3">
                {tableOrders.map((o, i) => (
                  <Button key={o.id} size="sm" variant={o.id === activeOrder?.id ? 'default' : 'outline'} onClick={() => setActiveOrderId(o.id)}>
                    {tx(`طلب ${i + 1}`, `Order ${i + 1}`)} · {money(orderTotal(view, o.id))}
                  </Button>
                ))}
              </div>
            )}
            {externalOpen && (externalOpen.customerPhone || externalOpen.deliveryAddress || externalOpen.notes || externalOpen.status === 'sent') && (
              <div className="mb-3 rounded-lg border p-2 text-sm space-y-0.5">
                {externalOpen.customerPhone && <div>{tx('الهاتف', 'Phone')}: <span dir="ltr">{externalOpen.customerPhone}</span></div>}
                {externalOpen.deliveryAddress && <div>{tx('العنوان', 'Address')}: {externalOpen.deliveryAddress}</div>}
                {externalOpen.notes && <div>{tx('ملاحظات', 'Notes')}: {externalOpen.notes}</div>}
                {externalOpen.status === 'sent' && (
                  <div className="font-semibold">{tx('خرج مع السائق', 'Out with the driver')}{externalOpen.driverName ? `: ${externalOpen.driverName}` : ''}</div>
                )}
              </div>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <div className="font-semibold">{tx('الأصناف', 'Items')}</div>
                {activeItems.length === 0 && <div className="text-sm text-muted-foreground">{tx('لا أصناف بعد. اختر من القائمة.', 'No items yet. Pick from the list.')}</div>}
                <div className="space-y-1 max-h-[50vh] overflow-y-auto">
                  {activeItems.map(it => (
                    <div key={it.id} className={cn('flex items-center justify-between gap-2 rounded-lg border px-3 py-2', it.status === 'cancelled' && 'opacity-50 line-through')}>
                      <div className="min-w-0">
                        <div className="font-medium break-words">{it.productName} × {it.quantity}</div>
                        <div className="text-xs text-muted-foreground">{money(it.unitPrice)}{it.addedByName ? ` · ${it.addedByName}` : ''}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-semibold">{money(it.status === 'active' ? it.unitPrice * it.quantity : 0)}</span>
                        {it.status === 'active' && (
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" disabled={busy} title={tx('إلغاء الصنف', 'Cancel item')}
                            onClick={() => act(() => runRestaurantOp({ kind: 'item_cancel', id: it.id, orderId: it.orderId }))}>
                            <X className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between border-t pt-2 text-lg font-bold">
                  <span>{tx('المجموع', 'Total')}</span>
                  <span>{money(activeOrder ? orderTotal(view, activeOrder.id) : 0)}</span>
                </div>
                {activeOrder && lanStatus().hub?.lockedOrders.includes(activeOrder.id) && <Button variant="outline" disabled={busy} onClick={()=>void lockLanOrder(activeOrder.id,false).catch(e=>showSmartToast({type:'error',title:String((e as Error).message)} as never))}>{tx('فك الحجز بعد حذف سلة الدفع', 'Unlock after removing POS cart')}</Button>}
                {!isMainDevice && <div className="text-xs text-muted-foreground">{tx('الدفع على الجهاز الرئيسي فقط.', 'Payment is taken on the main device only.')}</div>}
              </div>

              {(!activeOrder || activeOrder.status === 'open') ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 absolute top-3 start-3 text-muted-foreground" />
                    <Input className="ps-9" value={search} onChange={e => setSearch(e.target.value)} placeholder={tx('ابحث عن صنف', 'Search an item')} />
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => setQty(q => Math.max(1, q - 1))}><Minus className="w-4 h-4" /></Button>
                    <span className="w-8 text-center font-bold">{qty}</span>
                    <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => setQty(q => q + 1)}><Plus className="w-4 h-4" /></Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 max-h-[50vh] overflow-y-auto">
                  {sellable.map(p => (
                    <button key={p.id} disabled={busy}
                      className="rounded-lg border p-2 text-start hover:bg-muted disabled:opacity-50"
                      onClick={() => addItem(p)}>
                      <div className="font-medium text-sm break-words">{p.name}</div>
                      <div className="text-xs text-muted-foreground">{money(Number(p.salePrice) || 0)}</div>
                    </button>
                  ))}
                  {sellable.length === 0 && <div className="text-sm text-muted-foreground col-span-full">{tx('لا أصناف للبيع.', 'No items to sell.')}</div>}
                </div>
              </div>
              ) : (
                <div className="text-sm text-muted-foreground">{tx('الطلب مع السائق: لا يُضاف إليه شيء. يُدفع عند عودة السائق.', 'The order is out with the driver: nothing can be added. It is paid when the driver returns.')}</div>
              )}
            </div>
          </DialogBody>
          <DialogFooter className="flex-wrap gap-2">
            {activeOrder && (
              <>
                {isMainDevice && (
                  <Button disabled={busy || orderTotal(view, activeOrder.id) <= 0} onClick={() => {
                    const idx = tableOrders.findIndex(o => o.id === activeOrder.id);
                    const label = `${dialogTitle}${tableOrders.length > 1 ? ` (${idx + 1})` : ''}`;
                    setPayDialog({ orderId: activeOrder.id, label, tip: '', deliveryFee: '' });
                  }}>
                    <CreditCard className="w-4 h-4 me-1" />{tx('دفع على نقطة البيع', 'Pay at the POS')}
                  </Button>
                )}
                {activeOrder.orderType === 'table' && (
                  <Button variant="outline" disabled={busy || board.length < 2} onClick={() => setMoveOrderId(activeOrder.id)}>
                    <ArrowLeftRight className="w-4 h-4 me-1" />{tx('نقل لطاولة أخرى', 'Move to another table')}
                  </Button>
                )}
                {activeOrder.orderType === 'delivery' && activeOrder.status === 'open' && (
                  <Button variant="outline" disabled={busy || orderTotal(view, activeOrder.id) <= 0} onClick={() => setSendDialog({ orderId: activeOrder.id, driver: '' })}>
                    <Bike className="w-4 h-4 me-1" />{tx('خرج مع السائق', 'Out with the driver')}
                  </Button>
                )}
                <Button variant="destructive" disabled={busy} onClick={() => { setCancelReason(''); setConfirmCancelOrder(activeOrder.id); }}>
                  <Ban className="w-4 h-4 me-1" />{tx('إلغاء الطلب', 'Cancel order')}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canManageTables && <RestaurantDrivers open={driversOpen} onOpenChange={setDriversOpen} />}
      {/* Move an order */}
      <Dialog open={!!moveOrderId} onOpenChange={(v) => { if (!v) setMoveOrderId(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{tx('نقل الطلب إلى', 'Move the order to')}</DialogTitle></DialogHeader>
          <DialogBody>
            <div className="grid grid-cols-2 gap-2">
              {board.filter(c => c.table.id !== openTableId).map(c => (
                <Button key={c.table.id} variant="outline" disabled={busy}
                  onClick={async () => {
                    const id = moveOrderId as string;
                    if (await act(() => runRestaurantOp({ kind: 'order_move', id, tableId: c.table.id }), tx('نُقل الطلب', 'Order moved'))) {
                      setMoveOrderId(null); setOpenTableId(c.table.id); setActiveOrderId(id);
                    }
                  }}>
                  {c.table.name}{c.busy ? ` (${tx('مشغولة', 'busy')})` : ''}
                </Button>
              ))}
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>

      {/* Cancel an order */}
      <Dialog open={!!confirmCancelOrder} onOpenChange={(v) => { if (!v) setConfirmCancelOrder(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{tx('إلغاء الطلب كله؟', 'Cancel the whole order?')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-2">
            <div className="text-sm text-muted-foreground">{tx('الطلب لا يُفتح بعد إلغائه، والطاولة تصبح متاحة.', 'A cancelled order cannot be reopened; the table becomes free.')}</div>
            <Input value={cancelReason} onChange={e => setCancelReason(e.target.value)} placeholder={tx('السبب (اختياري)', 'Reason (optional)')} />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmCancelOrder(null)}>{tx('رجوع', 'Back')}</Button>
            <Button variant="destructive" disabled={busy} onClick={async () => {
              const id = confirmCancelOrder as string;
              if (await act(() => runRestaurantOp({ kind: 'order_cancel', id, reason: cancelReason }), tx('أُلغي الطلب', 'Order cancelled'))) {
                setConfirmCancelOrder(null); setActiveOrderId(null);
              }
            }}>{tx('إلغاء الطلب', 'Cancel order')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New takeaway / delivery order (R-9) */}
      <Dialog open={!!extDialog} onOpenChange={(v) => { if (!v) setExtDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{extDialog?.orderType === 'delivery' ? tx('طلب توصيل جديد', 'New delivery order') : tx('طلب سفري جديد', 'New takeaway order')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-2">
            <Input value={extDialog?.customerName ?? ''} placeholder={tx('اسم الزبون', 'Customer name')} onChange={e => setExtDialog(d => d ? { ...d, customerName: e.target.value } : d)} />
            <Input dir="ltr" inputMode="tel" value={extDialog?.customerPhone ?? ''} placeholder={tx('الهاتف', 'Phone')} onChange={e => setExtDialog(d => d ? { ...d, customerPhone: e.target.value } : d)} />
            {extDialog?.orderType === 'delivery' && (
              <Input value={extDialog.deliveryAddress} placeholder={tx('العنوان', 'Address')} onChange={e => setExtDialog(d => d ? { ...d, deliveryAddress: e.target.value } : d)} />
            )}
            <Input value={extDialog?.notes ?? ''} placeholder={tx('ملاحظات (اختياري)', 'Notes (optional)')} onChange={e => setExtDialog(d => d ? { ...d, notes: e.target.value } : d)} />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExtDialog(null)}>{tx('رجوع', 'Back')}</Button>
            <Button disabled={busy} onClick={() => void saveExternal()}>{tx('فتح الطلب', 'Open the order')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delivery leaves with the driver */}
      <Dialog open={!!sendDialog} onOpenChange={(v) => { if (!v) setSendDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{tx('خرج مع السائق', 'Out with the driver')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-2">
            <div className="text-sm text-muted-foreground">{tx('بعد الخروج لا يُضاف للطلب شيء، ويُدفع عند عودة السائق.', 'After it leaves nothing can be added; it is paid when the driver returns.')}</div>
            <Input value={sendDialog?.driver ?? ''} placeholder={tx('اسم السائق (اختياري)', 'Driver name (optional)')} onChange={e => setSendDialog(d => d ? { ...d, driver: e.target.value } : d)} />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSendDialog(null)}>{tx('رجوع', 'Back')}</Button>
            <Button disabled={busy} onClick={async () => {
              const d = sendDialog;
              if (d && await act(() => runRestaurantOp({ kind: 'order_send', id: d.orderId, driverName: d.driver }), tx('خرج الطلب مع السائق', 'Order sent with the driver'))) setSendDialog(null);
            }}>{tx('تأكيد', 'Confirm')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pay step (phase 2): service charge, delivery fee, tip → lines of the same sale */}
      <Dialog open={!!payDialog} onOpenChange={(v) => { if (!v) setPayDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{tx('دفع', 'Pay')}: {payDialog?.label}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-3">
            <div className="flex justify-between text-sm"><span>{tx('مجموع الطلب', 'Order total')}</span><span className="font-semibold">{money(paySubtotal)}</span></div>
            {payOrder?.orderType === 'table' && (
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>{servicePct > 0 ? tx(`رسوم خدمة ${servicePct}%`, `Service charge ${servicePct}%`) : tx('رسوم الخدمة متوقفة', 'Service charge is off')}</span>
                {servicePct > 0 && <span>{money(payCalc?.extras.find(e => e.kind === 'service')?.amountUsd ?? 0)}</span>}
              </div>
            )}
            {payOrder?.orderType === 'delivery' && (
              <div className="space-y-1">
                <div className="text-sm">{tx('أجرة التوصيل', 'Delivery fee')} ({payCurrency.code}) <span className="text-xs text-muted-foreground">{tx('اتركها فارغة = مجاني', 'empty = free')}</span></div>
                <Input inputMode="decimal" value={payDialog?.deliveryFee ?? ''} onChange={e => setPayDialog(d => d ? { ...d, deliveryFee: e.target.value } : d)} />
              </div>
            )}
            <div className="space-y-1">
              <div className="text-sm">{tx('بقشيش', 'Tip')} ({payCurrency.code}){payOrder?.openedByName ? <span className="text-xs text-muted-foreground"> · {tx('للنادل', 'for')} {payOrder.openedByName}</span> : null}</div>
              <Input inputMode="decimal" value={payDialog?.tip ?? ''} onChange={e => setPayDialog(d => d ? { ...d, tip: e.target.value } : d)} />
            </div>
            {!payCalc && payOrder && <div className="text-sm text-destructive">{tx('مبلغ غير صحيح.', 'Invalid amount.')}</div>}
            <div className="flex justify-between border-t pt-2"><span>{tx('المطلوب', 'To pay')}</span><span className="font-bold">{money(payCalc?.totalUsd ?? paySubtotal)}</span></div>
            <div className="text-xs text-muted-foreground">{tx('أي خصم أو ضريبة في نقطة البيع يُطبّق على الفاتورة كلها، ومنها هذه البنود.', 'A discount or tax at the POS applies to the whole invoice, these lines included.')}</div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialog(null)}>{tx('رجوع', 'Back')}</Button>
            <Button disabled={busy || !payCalc} onClick={() => void confirmPay()}>
              {busy ? <Loader2 className="w-4 h-4 me-1 animate-spin" /> : <CreditCard className="w-4 h-4 me-1" />}{tx('إلى نقطة البيع', 'To the POS')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 2.1b Tips per waiter (owner) */}
      <Dialog open={tipPeriod !== null} onOpenChange={(v) => { if (!v) { setTipPeriod(null); setTipRows(null); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{tx('البقشيش لكل نادل', 'Tips per waiter')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-3">
            <div className="flex gap-2">
              {([['today', tx('اليوم', 'Today')], ['week', tx('آخر 7 أيام', 'Last 7 days')], ['month', tx('هذا الشهر', 'This month')]] as const).map(([k, label]) => (
                <Button key={k} size="sm" variant={tipPeriod === k ? 'default' : 'outline'} onClick={() => setTipPeriod(k)}>{label}</Button>
              ))}
            </div>
            {tipRows === 'loading' ? (
              <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin" /></div>
            ) : tipRows === null ? (
              <div className="text-sm text-destructive">{tx('يحتاج اتصالاً بالإنترنت، أو تعذّرت القراءة. أعد المحاولة.', 'Needs an internet connection, or the read failed. Try again.')}</div>
            ) : tipRows.length === 0 ? (
              <div className="text-sm text-muted-foreground">{tx('لا بقشيش في هذه الفترة.', 'No tips in this period.')}</div>
            ) : (
              <div className="divide-y rounded-md border">
                {tipRows.map(r => (
                  <div key={r.waiter || '-'} className="flex items-center justify-between px-3 py-2 text-sm">
                    <span>{r.waiter || tx('غير معروف', 'Unknown')} <span className="text-xs text-muted-foreground">({r.count})</span></span>
                    <span className="font-semibold">{money(r.amountUsd)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between px-3 py-2 text-sm font-bold">
                  <span>{tx('المجموع', 'Total')}</span><span>{money(round8(tipRows.reduce((t, r) => t + r.amountUsd, 0)))}</span>
                </div>
              </div>
            )}
            <div className="text-xs text-muted-foreground">{tx('النادل = من فتح الطلب. الفاتورة المرتجعة كلياً لا تُحسب؛ إرجاع جزئي لسطر البقشيش لا يُطرح هنا. تسليم البقشيش للنادل يُسجَّل مصروفاً.', 'Waiter = who opened the order. A fully refunded invoice is not counted; a partial refund of the tip line is not taken off here. Handing a tip to the waiter is recorded as an expense.')}</div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setTipPeriod(null); setTipRows(null); }}>{tx('إغلاق', 'Close')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Service charge percentage (owner, this device) */}
      <Dialog open={serviceDialog !== null} onOpenChange={(v) => { if (!v) setServiceDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{tx('رسوم الخدمة', 'Service charge')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-2">
            <div className="text-sm text-muted-foreground">{tx('نسبة تُضاف على كل طلبات الطاولات (لا السفري ولا التوصيل). صفر أو فارغ = إيقاف. تُحفظ على هذا الجهاز: اضبطها على الجهاز الرئيسي.', 'A percentage added to every table order (not takeaway or delivery). Zero or empty = off. Saved on this device: set it on the main device.')}</div>
            <Input autoFocus inputMode="decimal" value={serviceDialog ?? ''} placeholder="10" onChange={e => setServiceDialog(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') saveServicePct(); }} />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setServiceDialog(null)}>{tx('رجوع', 'Back')}</Button>
            <Button onClick={saveServicePct}>{tx('حفظ', 'Save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / rename a table (owner) */}
      <Dialog open={!!tableDialog} onOpenChange={(v) => { if (!v) setTableDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{tableDialog?.mode === 'rename' ? tx('تغيير اسم الطاولة', 'Rename table') : tx('طاولة جديدة', 'New table')}</DialogTitle></DialogHeader>
          <DialogBody>
            <Input autoFocus maxLength={60} value={tableDialog?.name ?? ''} placeholder={tx('مثال: طاولة 1', 'e.g. Table 1')}
              onChange={e => setTableDialog(d => d ? { ...d, name: e.target.value } : d)}
              onKeyDown={e => { if (e.key === 'Enter') void saveTable(); }} />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTableDialog(null)}>{tx('رجوع', 'Back')}</Button>
            <Button disabled={busy || !tableDialog?.name.trim()} onClick={() => void saveTable()}>{tx('حفظ', 'Save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
