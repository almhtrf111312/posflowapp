// Embedded Restaurant Tables panel rendered directly inside POS when activePosTab === 'tables'.
// Includes:
//  - Sequential incoming cashier orders queue for the Owner (Approve & Print / Approve).
//  - Owner toolbar: Add Table, Service Charge %, Waiter Tips, Driver Accounts.
//  - Live table board opens the main POS grid; secondary order actions remain in the table menu.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair, ArrowLeftRight, Ban, BellRing, Check, CreditCard, HandCoins, Loader2,
  MoreVertical, Pencil, Percent, Plus, Printer, Trash2, Unlock, UtensilsCrossed, X,
} from 'lucide-react';
import { RestaurantLanBadge } from '@/components/RestaurantLan';
import { RestaurantDrivers } from '@/components/RestaurantDrivers';
import { getOwnerIdForInsert } from '@/lib/supabase-store';
import {
  approveIncomingTableTicket,
  getIncomingTableTickets,
  LAN_CHANGED,
  lanStatus,
  lockLanOrder,
  readRestaurantTableSeats,
  saveRestaurantTableSeats,
  type IncomingTableTicket,
} from '@/lib/restaurant-lan';
import { printRestaurantOrderTicket } from '@/lib/restaurant-ticket-print';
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
import { loadProductsCloud, type Product } from '@/lib/cloud/products-cloud';
import {
  ensureRestaurantSystemItems,
  findRestaurantSystemItems,
  loadRestaurantState,
  loadTipReport,
  getPendingOrderPay,
  reconcilePendingOrderPay,
  requestRestaurantPay,
  restaurantView,
  runRestaurantOp,
  RESTAURANT_UPDATED,
} from '@/lib/cloud/restaurant-cloud';
import {
  orderCartLines,
  orderTotal,
  payExtraCartLines,
  payExtras,
  parseRestaurantAmount as parseAmount,
  tableBoard,
  type PayExtraKind,
  type RestaurantState,
  type RestaurantSubmitResult,
  type WaiterTips,
} from '@/lib/restaurant-orders';
import { getCurrencyDef, fromUsd, round8, toUsd } from '@/lib/money-engine';
import { getActiveStoreCurrency } from '@/lib/currencies';
import type { PosTableTarget } from '@/lib/restaurant-pos-draft';

const EMPTY: RestaurantState = { tables: [], orders: [], items: [] };
const SERVICE_PCT_KEY = 'posflow_restaurant_service_pct';
function serviceSettings(key: string) {
  try {
    const saved = key ? localStorage.getItem(key) : null;
    const value = Number(saved ?? localStorage.getItem(SERVICE_PCT_KEY) ?? 0);
    if (Number.isFinite(value) && value >= 0 && value <= 100) {
      return { servicePct: saved === null ? 0 : value, needsServiceReview: saved === null && value > 0, suggested: value };
    }
  } catch {
    // Refuse to assume that service is free when the setting cannot be read.
  }
  return { servicePct: 0, needsServiceReview: true, suggested: 0 };
}

function minutesSince(iso: string | null | undefined): number | null {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((deviceNowMs() - t) / 60000)) : null;
}

/** Physical arrangement, independent of text direction. */
function TableDrawing({ seats }: { seats?: number }) {
  const count = seats && Number.isInteger(seats) && seats >= 1 && seats <= 12 ? seats : 0;
  const top = Math.ceil(count / 2);
  const bottom = Math.floor(count / 2);
  const row = (n: number, y: number) => Array.from({ length: n }, (_, i) => ({
    x: 28 + (i - (n - 1) / 2) * 8, y,
  }));
  const chairs = count === 3 ? [{ x: 28, y: 6 }, { x: 10, y: 20 }, { x: 46, y: 20 }]
    : [...row(top, 6), ...row(bottom, 34)];
  return (
    <svg viewBox="0 0 56 40" className="w-12 h-8 shrink-0 text-muted-foreground" fill="none" aria-hidden="true">
      <rect x="16" y="12" width="24" height="16" rx="5" fill="currentColor" opacity="0.12" />
      <rect x="16" y="12" width="24" height="16" rx="5" stroke="currentColor" strokeWidth="1.5" />
      {chairs.map(({ x, y }) => <rect key={`${x},${y}`} x={x - 2.5} y={y - 2.5} width="5" height="5" rx="1.2" fill="currentColor" />)}
    </svg>
  );
}

export interface RestaurantTablesPanelProps {
  /** Called right after loading a table order into the POS cart so POS switches to the Sale tab. */
  onPayInPos: () => void;
  onOpenOrderInPos: (target: PosTableTarget) => void;
}

export function RestaurantTablesPanel({ onPayInPos, onOpenOrderInPos }: RestaurantTablesPanelProps) {
  const { language, isRTL } = useLanguage();
  const isEn = language === 'en';
  const tx = useCallback((ar: string, en: string) => (isEn ? en : ar), [isEn]);
  const { isOwner, ownerId: storeOwner } = useUserRole();
  const { profile } = useAuth();
  const myName = profile?.full_name || null;

  const serviceKey = storeOwner ? SERVICE_PCT_KEY + '_' + storeOwner : '';
  const [, refreshService] = useState(0);
  const { servicePct, needsServiceReview, suggested } = serviceSettings(serviceKey);
  const [serviceDialog, setServiceDialog] = useState<string | null>(null);
  const [driversOpen, setDriversOpen] = useState(false);
  const [tipPeriod, setTipPeriod] = useState<'today' | 'week' | 'month' | null>(null);
  const [tipRows, setTipRows] = useState<WaiterTips[] | null | 'loading'>(null);
  const [payDialog, setPayDialog] = useState<{ orderId: string; label: string; tip: string } | null>(null);

  const [base, setBase] = useState<RestaurantState>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const [lanVersion, setLanVersion] = useState(0);
  const [incomingTickets, setIncomingTickets] = useState<IncomingTableTicket[]>(() => getIncomingTableTickets());
  const [products, setProducts] = useState<Product[]>([]);
  const [openTableId, setOpenTableId] = useState<string | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [tableDialog, setTableDialog] = useState<{ mode: 'add' | 'rename'; id?: string; name: string; seats: string } | null>(null);
  const [confirmArchiveTable, setConfirmArchiveTable] = useState<{ id: string; name: string } | null>(null);
  const [confirmCancelOrder, setConfirmCancelOrder] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [moveOrderId, setMoveOrderId] = useState<string | null>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(async () => {
    const r = await loadRestaurantState();
    setBase(r.state);
    setIncomingTickets(getIncomingTableTickets());
    setLoading(false);
  }, []);

  const reloadSoon = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => {
      void reload();
    }, 250);
  }, [reload]);

  useEffect(() => {
    void reload();
    loadProductsCloud()
      .then(setProducts)
      .catch((e) => console.error('[Restaurant] products load failed:', e));
    const offs = [
      subscribeToEvent(RESTAURANT_UPDATED, reloadSoon),
      subscribeToEvent(LAN_CHANGED, () => {
        setLanVersion((n) => n + 1);
        setIncomingTickets(getIncomingTableTickets());
      }),
      subscribeToEvent(EVENTS.SYNC_QUEUE_UPDATED, reloadSoon),
      subscribeToEvent(EVENTS.PRODUCTS_UPDATED, () => {
        loadProductsCloud().then(setProducts).catch(() => {});
      }),
    ];
    const poll = setInterval(() => {
      void reload();
      setTick((n) => n + 1);
    }, 25000);
    return () => {
      offs.forEach((off) => off());
      clearInterval(poll);
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
    };
  }, [reload, reloadSoon]);

  useEffect(() => {
    if (!tipPeriod) return;
    const now = new Date(deviceNowMs());
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const from =
      tipPeriod === 'today'
        ? startOfDay
        : tipPeriod === 'week'
          ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime()
          : new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let alive = true;
    setTipRows('loading');
    void loadTipReport(from, now.getTime() + 60000).then((r) => {
      if (alive) setTipRows(r);
    });
    return () => {
      alive = false;
    };
  }, [tipPeriod]);

  const view = useMemo(() => {
    void lanVersion;
    return restaurantView(base);
  }, [base, lanVersion]);
  const board = useMemo(() => tableBoard(view), [view]);

  const openCard = board.find((c) => c.table.id === openTableId) || null;
  const tableOrders = openCard ? openCard.openOrders : [];
  const activeOrder = tableOrders.find((o) => o.id === activeOrderId) || tableOrders[0] || null;
  const activeItems = activeOrder
    ? view.items.filter((i) => i.orderId === activeOrder.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    : [];
  const isActiveOrderLocked = useMemo(() => {
    void lanVersion;
    return !!(activeOrder && lanStatus().hub?.lockedOrders.includes(activeOrder.id));
  }, [activeOrder, lanVersion]);

  const payCurrency = getActiveStoreCurrency();
  const money = useCallback(
    (usd: number) => {
      const converted = fromUsd(usd, payCurrency.code, payCurrency.rate);
      const decimals = getCurrencyDef(payCurrency.code).decimals;
      return formatCurrency(converted, payCurrency.symbol, decimals, payCurrency.code, payCurrency.name);
    },
    [payCurrency.code, payCurrency.rate, payCurrency.symbol, payCurrency.name]
  );

  const act = useCallback(
    async (run: () => Promise<RestaurantSubmitResult>, done?: string): Promise<boolean> => {
      setBusy(true);
      try {
        const r = await run();
        if (r === 'unchanged') {
          showSmartToast({
            type: 'warning',
            title: tx('تغيّر من جهاز آخر', 'Changed on another device'),
            description: tx('تم تحديث الشاشة.', 'Screen refreshed.'),
          } as never);
        } else if (r === 'queued') {
          showSmartToast({
            type: 'info',
            title: isOwner ? tx('حُفظ على الجهاز', 'Saved locally') : tx('حُفظ على الجهاز بانتظار المزامنة', 'Saved on this device, awaiting sync'),
          } as never);
        } else if (done) {
          showSmartToast({ type: 'success', title: done } as never);
        }
        return true;
      } catch (e) {
        showSmartToast({
          type: 'error',
          title: tx('لم يتم التنفيذ', 'Action failed'),
          description: String((e as { message?: string })?.message || e),
        } as never);
        return false;
      } finally {
        setBusy(false);
        reloadSoon();
      }
    },
    [tx, isOwner, reloadSoon]
  );

  const saveTable = async () => {
    if (!tableDialog) return;
    const name = tableDialog.name.trim();
    const seats = Number(tableDialog.seats);
    if (!name || !Number.isInteger(seats) || seats < 1 || seats > 12) return;
    const duplicate = board.some(
      (b) => b.table.id !== tableDialog.id && b.table.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      showSmartToast({
        type: 'warning',
        title: tx('اسم الطاولة موجود مسبقاً', 'A table with this name already exists'),
      } as never);
      return;
    }
    const id = tableDialog.id ?? crypto.randomUUID();
    const ok = await act(async () => {
      let result: RestaurantSubmitResult = 'done';
      if (tableDialog.mode === 'add') {
        result = await runRestaurantOp({ kind: 'table_add', id, name, sortOrder: (board.at(-1)?.table.sortOrder ?? 0) + 1 });
      } else if (name !== board.find((c) => c.table.id === id)?.table.name) {
        result = await runRestaurantOp({ kind: 'table_rename', id, name });
      }
      if (result !== 'unchanged') await saveRestaurantTableSeats(id, seats);
      return result;
    }, tableDialog.mode === 'add' ? tx('أضيفت الطاولة', 'Table added') : tx('حُفظت إعدادات الطاولة', 'Table settings saved'));
    if (ok) setTableDialog(null);
  };

  const saveServicePct = () => {
    const n = parseAmount(serviceDialog ?? '');
    if (n === null || n > 100) {
      showSmartToast({ type: 'error', title: tx('نسبة غير صحيحة (0 - 100)', 'Invalid percentage (0 - 100)') } as never);
      return;
    }
    try {
      if (!serviceKey) throw new Error('Store unavailable');
      localStorage.setItem(serviceKey, String(n));
    } catch {
      showSmartToast({ type: 'error', title: tx('تعذّر حفظ نسبة الخدمة', 'Could not save the service charge') } as never);
      return;
    }
    refreshService(v => v + 1);
    setServiceDialog(null);
  };

  const handleApproveTicket = async (ticket: IncomingTableTicket, shouldPrint: boolean) => {
    setBusy(true);
    try {
      if (shouldPrint) {
        const printed = await printRestaurantOrderTicket({
          sequenceNumber: ticket.sequenceNumber,
          title: ticket.tableName,
          orderType: 'table',
          cashierName: ticket.cashierName,
          createdAt: ticket.createdAt,
          items: ticket.items,
        });
        if (!printed) {
          showSmartToast({
            type: 'error',
            title: tx('تعذرت الطباعة — بقي الطلب في القائمة', 'Print failed — ticket kept in queue'),
          } as never);
          return;
        }
      }
      await approveIncomingTableTicket(ticket.id, ticket.items.map((i) => i.id));
      setIncomingTickets(getIncomingTableTickets());
      showSmartToast({
        type: 'success',
        title: shouldPrint ? tx(`تمت الموافقة والطباعة (${ticket.tableName})`, `Approved & printed (${ticket.tableName})`) : tx('تمت الموافقة على الطلب', 'Order approved'),
      } as never);
    } catch (e) {
      showSmartToast({ type: 'error', title: tx('تعذرت الطباعة', 'Print failed'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  const handlePrintActiveOrder = async () => {
    if (!openCard || !activeOrder) return;
    const activeLines = activeItems.filter((i) => i.status === 'active');
    if (activeLines.length === 0) return;
    setBusy(true);
    try {
      const printed = await printRestaurantOrderTicket({
        title: openCard.table.name,
        orderType: 'table',
        cashierName: activeOrder.openedByName,
        createdAt: activeOrder.createdAt,
        items: activeLines.map((i) => ({ productName: i.productName, quantity: i.quantity, notes: i.notes })),
      });
      if (!printed) {
        showSmartToast({ type: 'error', title: tx('تعذرت الطباعة', 'Print failed') } as never);
        return;
      }
      showSmartToast({ type: 'success', title: tx('تم إرسال الطلب للطباعة', 'Order sent to printer') } as never);
    } catch (e) {
      showSmartToast({ type: 'error', title: tx('تعذرت الطباعة', 'Print failed'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockActiveOrder = async () => {
    if (!activeOrder) return;
    setBusy(true);
    try {
      await lockLanOrder(activeOrder.id, false);
      setLanVersion((n) => n + 1);
      showSmartToast({ type: 'success', title: tx('تم فك الحجز عن الطلب', 'Order unlocked') } as never);
    } catch (e) {
      showSmartToast({ type: 'error', title: tx('تعذر فك الحجز', 'Could not unlock order'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  // Pay step (Owner only)
  const payOrder = payDialog ? view.orders.find((o) => o.id === payDialog.orderId) || null : null;
  const paySubtotal = payDialog ? orderTotal(view, payDialog.orderId) : 0;
  const payCalc = (() => {
    if (!payDialog || !payOrder || needsServiceReview || payOrder.status !== 'open' || payOrder.tableId !== openTableId || paySubtotal <= 0) return null;
    const tip = parseAmount(payDialog.tip);
    if (tip === null) return null;
    try {
      const extras = payExtras({
        orderType: payOrder.orderType,
        subtotalUsd: paySubtotal,
        servicePct,
        deliveryFeeUsd: 0,
        tipUsd: toUsd(tip, payCurrency.code, payCurrency.rate),
      });
      return { extras, totalUsd: round8(extras.reduce((t, e) => t + e.amountUsd, paySubtotal)) };
    } catch {
      return null;
    }
  })();

  const extraName = (k: PayExtraKind) =>
    k === 'service' ? tx('رسوم خدمة', 'Service charge') : k === 'delivery' ? tx('أجرة توصيل', 'Delivery fee') : tx('بقشيش', 'Tip');

  const confirmPay = async () => {
    const d = payDialog;
    if (!d || !payOrder || !payCalc || !isOwner || !storeOwner || payOrder.status !== 'open' || payOrder.tableId !== openTableId || paySubtotal <= 0) return;
    if (products.length === 0) {
      showSmartToast({ type: 'error', title: tx('الأصناف لم تُحمّل بعد', 'Items are not loaded yet') } as never);
      return;
    }
    let current = products;
    let systemItems = findRestaurantSystemItems(current);
    if (isOwner && payCalc.extras.some((e) => !systemItems[e.kind])) {
      setBusy(true);
      try {
        await ensureRestaurantSystemItems(current);
        current = await loadProductsCloud();
        setProducts(current);
        systemItems = findRestaurantSystemItems(current);
      } catch (e) {
        console.error('[Restaurant] system items create failed:', e);
      } finally {
        setBusy(false);
      }
    }
    const extra = payExtraCartLines(payCalc.extras, systemItems);
    if (extra.missing.length > 0) {
      showSmartToast({
        type: 'error',
        title: tx('بنود غير جاهزة', 'Items not ready'),
        description: extra.missing.map(extraName).join('، '),
      } as never);
      return;
    }
    const out = orderCartLines(view, d.orderId, new Set(current.map((p) => p.id)));
    if (out.missing.length || !out.lines.length) {
      showSmartToast({ type: 'error', title: tx('تعذّر القبض، راجع الأصناف الناقصة', 'Cannot pay an incomplete order'), description: out.missing.join('، ') } as never);
      return;
    }
    const ownerId = await getOwnerIdForInsert().catch(() => null);
    if (!ownerId || ownerId !== storeOwner) return;
    try {
      await lockLanOrder(d.orderId, true, view);
      requestRestaurantPay({ orderId: d.orderId, label: d.label, tableLabel: d.label, lines: [...out.lines, ...extra.lines], missing: out.missing }, ownerId);
    } catch (e) {
      await lockLanOrder(d.orderId, false).catch(() => {});
      const pending = ownerId ? getPendingOrderPay(d.orderId, ownerId) : null;
      if (pending && pending.status === 'staged' && isOwner && ownerId) {
        const tryCloseProven = window.confirm(
          tx(
            `يوجد قبض معلق غير محسوم لهذا الطلب (معرّف العملية: ${pending.saleOperationId}).\nموافق: محاولة إغلاق الطلب إذا ثبت وجود البيع بنفس المعرّف.\nإلغاء: الانتقال لخيار تحرير الحجز إن لم يبدأ البيع.`,
            `Unresolved pending payment for this order (Operation ID: ${pending.saleOperationId}).\nOK: try closing if sale is proven with the same ID.\nCancel: choose whether to release reservation if no sale started.`
          )
        );
        try {
          if (tryCloseProven) {
            await reconcilePendingOrderPay(d.orderId, 'confirm_paid', ownerId);
            showSmartToast({ type: 'success', title: tx('تم إغلاق الطلب بنفس معرّف البيع', 'Order closed with original sale ID') } as never);
          } else {
            const releaseConfirmed = window.confirm(
              tx(
                `تحرير حجز الطلب (${pending.saleOperationId}) بلا فاتورة؟\nاختر موافق فقط إذا تأكدت أن البيع لم يبدأ أو فشل قبل أي أثر.`,
                `Release order reservation (${pending.saleOperationId}) without an invoice?\nChoose OK only if you verified no sale started or succeeded.`
              )
            );
            if (releaseConfirmed) {
              await reconcilePendingOrderPay(d.orderId, 'void_unrecorded', ownerId);
              showSmartToast({ type: 'success', title: tx('تم تحرير الحجز؛ يمكنك إعادة القبض الآن', 'Reservation released; you can retry payment') } as never);
            } else {
              showSmartToast({
                type: 'warning',
                title: tx('حالة القبض ما زالت غير معلومة — لم يتغير الطلب أو الصندوق', 'Payment state remains unknown — order and drawer unchanged'),
              } as never);
            }
          }
        } catch (recErr) {
          showSmartToast({
            type: 'error',
            title: tx('تعذّرت المطابقة — لم يتغير الطلب أو الصندوق', 'Reconciliation failed — order and drawer unchanged'),
            description: String((recErr as Error)?.message || recErr),
          } as never);
        }
      } else {
        showSmartToast({ type: 'warning', title: String((e as Error).message) } as never);
      }
      reloadSoon();
      return;
    }
    setPayDialog(null);
    setOpenTableId(null);
    setActiveOrderId(null);
    onPayInPos();
  };

  return (
    <div
      className="flex-1 overflow-y-auto p-3 md:p-5 pb-[calc(1.25rem+var(--bottom-nav-offset,0px)+env(safe-area-inset-bottom))] space-y-4"
      dir={isRTL ? 'rtl' : 'ltr'}
    >
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Armchair className="w-5 h-5 text-primary" />
          <h2 className="font-bold text-base md:text-lg">{tx('الطاولات', 'Tables')}</h2>
          <Badge variant="secondary" className="tabular-nums">
            {board.filter((b) => b.busy).length}/{board.length} {tx('مشغولة', 'busy')}
          </Badge>
          <RestaurantLanBadge />
        </div>

        {isOwner && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={() => setDriversOpen(true)}>
              {tx('حسابات السائقين', 'Drivers')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setTipPeriod('today')}>
              <HandCoins className="w-4 h-4 me-1" />
              {tx('البقشيش', 'Tips')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setServiceDialog(needsServiceReview ? String(suggested) : servicePct > 0 ? String(servicePct) : '')}>
              <Percent className="w-4 h-4 me-1" />
              {servicePct > 0 ? `${servicePct}%` : tx('الخدمة', 'Service')}
            </Button>
            <Button size="sm" onClick={() => setTableDialog({ mode: 'add', name: '', seats: '4' })} disabled={busy}>
              <Plus className="w-4 h-4 me-1" />
              {tx('إضافة طاولة', 'Add table')}
            </Button>
          </div>
        )}
      </div>

      {/* Sequential incoming cashier orders queue (Owner only) */}
      {isOwner && incomingTickets.length > 0 && (
        <section className="rounded-2xl border-2 border-amber-500/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-amber-900 dark:text-amber-200">
              <BellRing className="w-4 h-4 animate-bounce" />
              <span>{tx(`طلبات واردة من الكاشيرات (${incomingTickets.length})`, `Incoming cashier orders (${incomingTickets.length})`)}</span>
            </div>
            <span className="text-xs text-muted-foreground">{tx('مرتبة بالتسلسل', 'In arrival order')}</span>
          </div>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {incomingTickets.map((tk) => (
              <div key={tk.id} className="rounded-xl bg-background border p-3 space-y-2 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <Badge variant="default" className="bg-amber-600 text-white tabular-nums">
                      #{tk.sequenceNumber}
                    </Badge>
                    <span>{tk.tableName}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">{tk.cashierName}</span>
                </div>
                <ul className="text-sm space-y-0.5 max-h-28 overflow-y-auto">
                  {tk.items.map((it) => (
                    <li key={it.id} className="flex justify-between gap-2">
                      <span className="truncate">{it.productName}</span>
                      <span className="font-bold tabular-nums shrink-0">× {it.quantity}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" className="flex-1" disabled={busy} onClick={() => void handleApproveTicket(tk, true)}>
                    <Printer className="w-3.5 h-3.5 me-1" />
                    {tx('موافقة وطباعة', 'Approve & Print')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleApproveTicket(tk, false)}>
                    <Check className="w-3.5 h-3.5 me-1" />
                    {tx('موافقة', 'Approve')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Tables Board */}
      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : board.length === 0 ? (
        <div className="text-center text-muted-foreground py-16 border rounded-2xl space-y-3">
          <p>{isOwner ? tx('لا توجد طاولات بعد. أضف أول طاولة من هنا.', 'No tables yet. Add your first table.') : tx('لا توجد طاولات بعد. يضيفها المالك.', 'No tables yet. The owner adds them.')}</p>
          {isOwner && (
            <Button onClick={() => setTableDialog({ mode: 'add', name: '', seats: '4' })}>
              <Plus className="w-4 h-4 me-1" />
              {tx('إضافة أول طاولة', 'Add first table')}
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2">
          {board.map((card) => {
            const mins = minutesSince(card.since);
            const lines = card.openOrders.reduce(
              (n, o) => n + view.items.filter((i) => i.orderId === o.id && i.status === 'active').length,
              0
            );
            const seats = card.table.seats ?? readRestaurantTableSeats(card.table.id);
            return (
              <div
                key={card.table.id}
                className={cn(
                  'relative rounded-xl border-2 px-2.5 py-1.5 min-h-[5.5rem] transition-colors hover:shadow-sm',
                  card.busy
                    ? 'border-orange-500 bg-orange-50/80 dark:bg-orange-950/30'
                    : 'border-emerald-500/50 bg-emerald-50/50 dark:bg-emerald-950/20'
                )}
              >
                <button type="button" aria-label={card.busy ? tx(`إدارة طلب طاولة ${card.table.name}`, `Manage order for table ${card.table.name}`) : tx(`طلب طاولة ${card.table.name}`, `Order for table ${card.table.name}`)}
                  className="absolute inset-0 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => {
                    if (card.busy) {
                      setOpenTableId(card.table.id);
                      setActiveOrderId(card.openOrders[0]?.id ?? null);
                    } else {
                      onOpenOrderInPos({
                        tableId: card.table.id, tableName: card.table.name, orderId: null,
                      });
                    }
                  }}
                />
                <div className="flex items-center justify-between gap-1">
                  <div className="min-w-0">
                      <div className="font-bold text-sm break-words">{card.table.name}</div>
                      <div className="text-xs text-muted-foreground">{seats ? tx(`الكراسي: ${seats}`, `Seats: ${seats}`) : tx('عدد الكراسي غير محدد', 'Seats not set')}</div>
                  </div>
                  {isOwner && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                        <Button variant="ghost" size="icon" className="relative z-10 size-11 shrink-0" aria-label={tx('خيارات الطاولة', 'Table options')}>
                          <MoreVertical className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent onClick={(e) => e.stopPropagation()}>
                        {isOwner && <>
                        <DropdownMenuItem onClick={() => setTableDialog({ mode: 'rename', id: card.table.id, name: card.table.name, seats: seats?.toString() ?? '' })}>
                          <Pencil className="w-4 h-4 me-2" />
                          {tx('تعديل الاسم والكراسي', 'Edit name and seats')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={card.busy}
                          className="text-destructive"
                          onClick={() => setConfirmArchiveTable({ id: card.table.id, name: card.table.name })}
                        >
                          <Trash2 className="w-4 h-4 me-2" />
                          {card.busy ? tx('مشغولة: لا تُحذف', 'Busy') : tx('حذف الطاولة', 'Remove')}
                        </DropdownMenuItem>
                        </>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
                <div className="flex items-end justify-between gap-1">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <Badge variant={card.busy ? 'default' : 'secondary'} className={cn('text-xs', card.busy && 'bg-orange-500 text-black')}>
                    {card.busy ? tx('مشغولة', 'Busy') : tx('متاحة', 'Free')}
                  </Badge>
                  {card.busy && <span className="font-bold text-sm tabular-nums">{money(card.total)}</span>}
                </div>
                {card.busy && <div className="text-xs text-muted-foreground">
                  {tx(`${lines} صنف`, `${lines} items`)}
                  {mins !== null ? ` · ${tx(`منذ ${mins} د`, `${mins}m`)}` : ''}
                      </div>}
                  </div>
                  <TableDrawing seats={seats} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Table Order Dialog */}
      <Dialog
        open={!!openCard}
        onOpenChange={(v) => {
          if (!v && !busy) {
            setOpenTableId(null);
            setActiveOrderId(null);
          }
        }}
      >
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UtensilsCrossed className="w-5 h-5" />
              {tx('طلب الطاولة', 'Table order')}: {openCard?.table.name}
              {activeOrder?.openedByName ? (
                <span className="text-sm font-normal text-muted-foreground">· {activeOrder.openedByName}</span>
              ) : null}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            {tableOrders.length > 1 && (
              <div className="flex flex-wrap gap-2 mb-3">
                {tableOrders.map((o, i) => (
                  <Button
                    key={o.id}
                    size="sm"
                    variant={o.id === activeOrder?.id ? 'default' : 'outline'}
                    onClick={() => setActiveOrderId(o.id)}
                  >
                    {tx(`طلب ${i + 1}`, `Order ${i + 1}`)} · {money(orderTotal(view, o.id))}
                  </Button>
                ))}
              </div>
            )}
            <div>
              <div className="space-y-2">
                <div className="font-semibold">{tx('أصناف الطاولة', 'Table items')}</div>
                {activeItems.length === 0 && (
                  <div className="text-sm text-muted-foreground">{tx('لا أصناف بعد. اختر من القائمة.', 'No items yet. Pick from menu.')}</div>
                )}
                <div className="space-y-1.5 max-h-[48vh] overflow-y-auto">
                  {activeItems.map((it) => (
                    <div
                      key={it.id}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-xl border px-3 py-2',
                        it.status === 'cancelled' && 'opacity-50 line-through'
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-medium break-words">
                          {it.productName} × {it.quantity}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {money(it.unitPrice)}
                          {it.addedByName ? ` · ${it.addedByName}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-semibold tabular-nums">{money(it.status === 'active' ? it.unitPrice * it.quantity : 0)}</span>
                        {it.status === 'active' && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive"
                            disabled={busy || isActiveOrderLocked}
                            onClick={() => act(() => runRestaurantOp({ kind: 'item_cancel', id: it.id, orderId: it.orderId }))}
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between border-t pt-2 text-lg font-bold">
                  <span>{tx('المجموع', 'Total')}</span>
                  <span className="tabular-nums">{money(activeOrder ? orderTotal(view, activeOrder.id) : 0)}</span>
                </div>
                {!isOwner && (
                  <div className="text-xs text-muted-foreground">
                    {tx('تُحفظ الإضافات أولاً على هذا الجهاز، وتصل للرئيسي عند الاتصال. الحفظ لا يطبع الطلب ولا يقبضه.', 'Items are saved on this device first and reach the main device when linked. Saving does not print or take payment.')}
                  </div>
                )}
              </div>

            </div>
          </DialogBody>
          <DialogFooter className="pt-2">
            <div className="grid grid-cols-2 gap-2.5 w-full">
              {activeOrder && isOwner && (
                <button
                  type="button"
                  disabled={busy || !serviceKey || orderTotal(view, activeOrder.id) <= 0}
                  onClick={() => {
                    if (needsServiceReview) {
                      setServiceDialog(String(suggested));
                      return;
                    }
                    const idx = tableOrders.findIndex((o) => o.id === activeOrder.id);
                    const rawName = (openCard?.table.name ?? '').trim();
                    const baseLabel = /^(طاولة|table\b)/i.test(rawName) ? rawName : tx(`طاولة ${rawName}`, `Table ${rawName}`);
                    const label = `${baseLabel}${tableOrders.length > 1 ? ` (${idx + 1})` : ''}`;
                    setPayDialog({ orderId: activeOrder.id, label, tip: '' });
                  }}
                  className="col-span-2 min-h-[3.5rem] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center justify-center gap-2 px-4 py-2.5 text-base font-bold transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <CreditCard className="w-5 h-5" />
                  <span>{tx('قبض', 'Pay')}</span>
                </button>
              )}
              {openCard && (
                <button
                  type="button"
                  disabled={busy || isActiveOrderLocked}
                  onClick={() => onOpenOrderInPos({
                    tableId: openCard.table.id, tableName: openCard.table.name, orderId: activeOrder?.id ?? null,
                  })}
                  className="min-h-[3.75rem] rounded-xl border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-700 dark:border-orange-800 dark:bg-orange-950/40 dark:hover:bg-orange-950/60 dark:text-orange-300 flex flex-col items-center justify-center gap-1 px-3 py-2 text-sm font-bold transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <Plus className="w-5 h-5" aria-hidden />
                  <span>{tx('إضافة أصناف', 'Add items')}</span>
                </button>
              )}
              {activeOrder && isOwner && (
                <button
                  type="button"
                  disabled={busy || activeItems.every((i) => i.status !== 'active')}
                  onClick={() => void handlePrintActiveOrder()}
                  className="min-h-[3.75rem] rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-700 dark:border-sky-800 dark:bg-sky-950/40 dark:hover:bg-sky-950/60 dark:text-sky-300 flex flex-col items-center justify-center gap-1 px-3 py-2 text-sm font-bold transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <Printer className="w-5 h-5" />
                  <span>{tx('طباعة الطلب', 'Print ticket')}</span>
                </button>
              )}
              {activeOrder && (
                <button
                  type="button"
                  disabled={busy || isActiveOrderLocked || board.length < 2}
                  onClick={() => setMoveOrderId(activeOrder.id)}
                  className="min-h-[3.75rem] rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:hover:bg-amber-950/60 dark:text-amber-300 flex flex-col items-center justify-center gap-1 px-3 py-2 text-sm font-bold transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <ArrowLeftRight className="w-5 h-5" />
                  <span>{tx('نقل لطاولة', 'Move table')}</span>
                </button>
              )}
              {activeOrder && (
                <button
                  type="button"
                  disabled={busy || isActiveOrderLocked}
                  onClick={() => {
                    setCancelReason('');
                    setConfirmCancelOrder(activeOrder.id);
                  }}
                  className="min-h-[3.75rem] rounded-xl border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:hover:bg-red-950/60 dark:text-red-300 flex flex-col items-center justify-center gap-1 px-3 py-2 text-sm font-bold transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <Ban className="w-5 h-5" />
                  <span>{tx('إلغاء الطلب', 'Cancel order')}</span>
                </button>
              )}
              {activeOrder && isOwner && isActiveOrderLocked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUnlockActiveOrder()}
                  className="col-span-2 min-h-[3.25rem] rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 flex items-center justify-center gap-2 px-3 py-2 text-sm font-bold transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <Unlock className="w-4 h-4" />
                  <span>{tx('فك الحجز', 'Unlock')}</span>
                </button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Rename Table */}
      <Dialog open={!!tableDialog} onOpenChange={(v) => { if (!v) setTableDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{tableDialog?.mode === 'add' ? tx('إضافة طاولة جديدة', 'Add new table') : tx('تغيير اسم الطاولة', 'Rename table')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              autoFocus
              value={tableDialog?.name ?? ''}
              placeholder={tx('مثال: طاولة 1 أو عائلات 2', 'e.g. Table 1')}
              onChange={(e) => setTableDialog((d) => (d ? { ...d, name: e.target.value } : d))}
              onKeyDown={(e) => { if (e.key === 'Enter') void saveTable(); }}
            />
            <label className="block space-y-1.5 text-sm">
              <span>{tx('عدد الكراسي', 'Number of seats')}</span>
              <select className="w-full min-h-11 rounded-md border bg-background px-3" value={tableDialog?.seats ?? ''}
                onChange={(e) => setTableDialog((d) => d ? { ...d, seats: e.target.value } : d)}>
                <option value="" disabled>{tx('اختر العدد', 'Choose a seat count')}</option>
                {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
              </select>
            </label>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTableDialog(null)}>{tx('إلغاء', 'Cancel')}</Button>
            <Button disabled={busy || !tableDialog?.name.trim() || !tableDialog.seats} onClick={() => void saveTable()}>{tx('حفظ', 'Save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Archive Table confirmation */}
      <Dialog open={!!confirmArchiveTable} onOpenChange={(v) => { if (!v) setConfirmArchiveTable(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{tx('حذف الطاولة؟', 'Remove table?')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p className="text-sm text-muted-foreground">
              {tx(
                `سيتم إخفاء الطاولة «${confirmArchiveTable?.name ?? ''}» من قائمة الطاولات.`,
                `Table "${confirmArchiveTable?.name ?? ''}" will be archived from the board.`
              )}
            </p>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmArchiveTable(null)}>{tx('رجوع', 'Back')}</Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (!confirmArchiveTable) return;
                const id = confirmArchiveTable.id;
                const ok = await act(() => runRestaurantOp({ kind: 'table_archive', id }), tx('حُذفت الطاولة', 'Table removed'));
                if (ok) setConfirmArchiveTable(null);
              }}
            >
              {tx('تأكيد الحذف', 'Confirm remove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Move order */}
      <Dialog open={!!moveOrderId} onOpenChange={(v) => { if (!v) setMoveOrderId(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{tx('نقل الطلب إلى', 'Move order to')}</DialogTitle></DialogHeader>
          <DialogBody>
            <div className="grid grid-cols-2 gap-2">
              {board.filter((c) => c.table.id !== openTableId).map((c) => (
                <Button
                  key={c.table.id}
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    const id = moveOrderId as string;
                    if (await act(() => runRestaurantOp({ kind: 'order_move', id, tableId: c.table.id }), tx('نُقل الطلب', 'Order moved'))) {
                      setMoveOrderId(null);
                      setOpenTableId(c.table.id);
                      setActiveOrderId(id);
                    }
                  }}
                >
                  {c.table.name}
                  {c.busy ? ` (${tx('مشغولة', 'busy')})` : ''}
                </Button>
              ))}
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>

      {/* Cancel order */}
      <Dialog open={!!confirmCancelOrder} onOpenChange={(v) => { if (!v) setConfirmCancelOrder(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{tx('إلغاء الطلب بالكامل؟', 'Cancel whole order?')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-2">
            <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder={tx('السبب (اختياري)', 'Reason (optional)')} />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmCancelOrder(null)}>{tx('رجوع', 'Back')}</Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                const id = confirmCancelOrder as string;
                if (await act(() => runRestaurantOp({ kind: 'order_cancel', id, reason: cancelReason }), tx('أُلغي الطلب', 'Order cancelled'))) {
                  setConfirmCancelOrder(null);
                  setActiveOrderId(null);
                }
              }}
            >
              {tx('تأكيد الإلغاء', 'Confirm cancel')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pay Dialog */}
      <Dialog open={!!payDialog} onOpenChange={(v) => { if (!v) setPayDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{tx('قبض الحساب', 'Pay')}: {payDialog?.label}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-3">
            <div className="flex justify-between text-sm">
              <span>{tx('مجموع الأصناف', 'Subtotal')}</span>
              <span className="font-semibold tabular-nums">{money(paySubtotal)}</span>
            </div>
            {servicePct > 0 && (
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>{tx(`رسوم خدمة (${servicePct}%)`, `Service (${servicePct}%)`)}</span>
                <span className="tabular-nums">{money(payCalc?.extras.find((e) => e.kind === 'service')?.amountUsd ?? 0)}</span>
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-medium">{tx(`بقشيش (${payCurrency.symbol}) — اختياري`, `Tip (${payCurrency.symbol}) — optional`)}</label>
              <Input
                dir="ltr"
                inputMode="decimal"
                value={payDialog?.tip ?? ''}
                onChange={(e) => setPayDialog((d) => (d ? { ...d, tip: e.target.value } : d))}
                placeholder="0"
              />
            </div>
            <div className="flex justify-between border-t pt-2 font-bold">
              <span>{tx('الإجمالي للدفع', 'Total to pay')}</span>
              <span className="tabular-nums">{money(payCalc?.totalUsd ?? paySubtotal)}</span>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialog(null)}>{tx('رجوع', 'Back')}</Button>
            <Button disabled={busy || !payCalc} onClick={() => void confirmPay()}>
              <CreditCard className="w-4 h-4 me-1" />
              {tx('فتح في السلة للقبض', 'Load into POS cart')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Service % Dialog */}
      <Dialog open={serviceDialog !== null} onOpenChange={(v) => { if (!v) setServiceDialog(null); }}>
        <DialogContent className="max-w-xs">
          <DialogHeader><DialogTitle>{tx('نسبة رسوم الخدمة للطاولات', 'Table service charge %')}</DialogTitle></DialogHeader>
          <DialogBody>
            {needsServiceReview && <p>{tx('أكد نسبة الخدمة لهذا المتجر قبل القبض. أدخل 0 لإيقافها.', 'Confirm the service charge for this store before payment. Enter 0 to disable.')}</p>}
            <Input dir="ltr" inputMode="decimal" value={serviceDialog ?? ''} onChange={(e) => setServiceDialog(e.target.value)} placeholder="0 - 100" />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setServiceDialog(null)}>{tx('إلغاء', 'Cancel')}</Button>
            <Button onClick={saveServicePct}>{tx('حفظ', 'Save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Tips Report Dialog */}
      <Dialog open={tipPeriod !== null} onOpenChange={(v) => { if (!v) setTipPeriod(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{tx('تقرير البقشيش', 'Waiter tips')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-3">
            <div className="flex gap-2">
              {(['today', 'week', 'month'] as const).map((p) => (
                <Button key={p} size="sm" variant={tipPeriod === p ? 'default' : 'outline'} onClick={() => setTipPeriod(p)}>
                  {p === 'today' ? tx('اليوم', 'Today') : p === 'week' ? tx('7 أيام', '7 days') : tx('الشهر', 'Month')}
                </Button>
              ))}
            </div>
            {tipRows === 'loading' ? (
              <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin" /></div>
            ) : !tipRows || tipRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tx('لا يوجد بقشيش مسجل في هذه الفترة.', 'No tips recorded.')}</p>
            ) : (
              <div className="space-y-1.5">
                {tipRows.map((r) => (
                  <div key={r.waiter} className="flex justify-between border rounded-lg px-3 py-2 text-sm">
                    <span>{r.waiter} ({r.count})</span>
                    <span className="font-bold tabular-nums">{money(r.amountUsd)}</span>
                  </div>
                ))}
              </div>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>

      {isOwner && <RestaurantDrivers open={driversOpen} onOpenChange={setDriversOpen} />}
    </div>
  );
}
