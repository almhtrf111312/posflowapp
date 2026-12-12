// Restaurant Delivery control embedded directly inside CartPanel (Sale mode).
// Lets the cashier/owner send the current POS cart as a home delivery order, print the delivery ticket,
// track open / out-with-driver orders, load a returned delivery order into the cart for payment, and open Driver Accounts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bike, CreditCard, Printer, Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RestaurantDrivers } from '@/components/RestaurantDrivers';
import { useLanguage } from '@/hooks/language-context';
import { useUserRole } from '@/hooks/user-role-context';
import { useAuth } from '@/hooks/auth-context';
import { showSmartToast } from '@/hooks/use-smart-toast';
import { EVENTS, subscribeToEvent } from '@/lib/events';
import { formatCurrency, cn } from '@/lib/utils';
import { loadProductsCloud } from '@/lib/cloud/products-cloud';
import {
  ensureRestaurantSystemItems,
  findRestaurantSystemItems,
  loadRestaurantState,
  requestRestaurantPay,
  restaurantView,
  runRestaurantOp,
  RESTAURANT_UPDATED,
} from '@/lib/cloud/restaurant-cloud';
import { LAN_CHANGED, lockLanOrder } from '@/lib/restaurant-lan';
import {
  externalOrders,
  orderCartLines,
  orderTotal,
  payExtraCartLines,
  payExtras,
  parseRestaurantAmount,
  type PayExtraKind,
  type RestaurantOrder,
  type RestaurantState,
} from '@/lib/restaurant-orders';
import { printRestaurantOrderTicket } from '@/lib/restaurant-ticket-print';
import { getCurrencyDef, fromUsd, round8, toUsd } from '@/lib/money-engine';
import { getActiveStoreCurrency } from '@/lib/currencies';

export interface DeliveryCartLine {
  id: string;
  name: string;
  price: number;
  quantity: number;
  unit?: 'piece' | 'bulk';
  conversionFactor?: number;
  manualPrice?: number;
  effectiveUnitPrice?: number;
}

export interface DeliveryCurrencyInfo {
  code: string;
  symbol: string;
  name?: string;
  rate: number;
}

interface Props {
  cart: DeliveryCartLine[];
  selectedCurrency?: DeliveryCurrencyInfo;
  defaultCustomerName?: string;
  onClearCart: () => void;
}

const EMPTY: RestaurantState = { tables: [], orders: [], items: [] };

export function RestaurantDeliveryButton({ cart, selectedCurrency, defaultCustomerName = '', onClearCart }: Props) {
  const { language, isRTL } = useLanguage();
  const isEn = language === 'en';
  const tx = useCallback((ar: string, en: string) => (isEn ? en : ar), [isEn]);
  const { isOwner, ownerId } = useUserRole();
  const { profile } = useAuth();
  const myName = profile?.full_name || null;

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'new' | 'active'>('new');
  const [state, setState] = useState<RestaurantState>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [driversOpen, setDriversOpen] = useState(false);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [driverName, setDriverName] = useState('');
  const [notes, setNotes] = useState('');
  const [deliveryFeeInput, setDeliveryFeeInput] = useState('');
  const [payTarget, setPayTarget] = useState<RestaurantOrder | null>(null);
  const [sendTarget, setSendTarget] = useState<RestaurantOrder | null>(null);
  const [sendDriverInput, setSendDriverInput] = useState('');
  const [cancelTarget, setCancelTarget] = useState<RestaurantOrder | null>(null);

  const activeCurrency = useMemo<DeliveryCurrencyInfo>(() => {
    if (selectedCurrency && selectedCurrency.code && selectedCurrency.rate > 0) {
      return selectedCurrency;
    }
    const storeCurr = getActiveStoreCurrency();
    return { code: storeCurr.code, symbol: storeCurr.symbol, name: storeCurr.name, rate: storeCurr.rate };
  }, [selectedCurrency]);

  const money = useCallback(
    (usd: number) => {
      const converted = fromUsd(usd, activeCurrency.code, activeCurrency.rate);
      const decimals = getCurrencyDef(activeCurrency.code).decimals;
      return formatCurrency(converted, activeCurrency.symbol, decimals, activeCurrency.code, activeCurrency.name);
    },
    [activeCurrency.code, activeCurrency.rate, activeCurrency.symbol, activeCurrency.name]
  );

  const reload = useCallback(async () => {
    const r = await loadRestaurantState();
    setState(r.state);
  }, []);

  useEffect(() => {
    void reload();
    const offs = [
      subscribeToEvent(RESTAURANT_UPDATED, () => {
        void reload();
      }),
      subscribeToEvent(LAN_CHANGED, () => {
        void reload();
      }),
      subscribeToEvent(EVENTS.SYNC_QUEUE_UPDATED, () => {
        void reload();
      }),
    ];
    return () => {
      offs.forEach((off) => off());
    };
  }, [reload]);

  const view = useMemo(() => restaurantView(state), [state]);
  const activeDeliveries = useMemo(
    () => externalOrders(view).filter((o) => o.orderType === 'delivery'),
    [view]
  );

  const handleOpen = () => {
    setCustomerName(defaultCustomerName || '');
    setCustomerPhone('');
    setDeliveryAddress('');
    setDriverName('');
    setNotes('');
    setTab(cart.length > 0 ? 'new' : 'active');
    setOpen(true);
    void reload();
  };

  const handleCreateDelivery = async (shouldPrint: boolean, markSentNow: boolean) => {
    if (cart.length === 0) {
      showSmartToast({ type: 'warning', title: tx('السلة فارغة — أضف أصنافاً أولاً', 'Cart is empty — add items first') } as never);
      return;
    }
    setBusy(true);
    try {
      const orderId = crypto.randomUUID();
      await runRestaurantOp({
        kind: 'order_open',
        id: orderId,
        orderType: 'delivery',
        tableId: null,
        customerName: customerName.trim() || null,
        customerPhone: customerPhone.trim() || null,
        deliveryAddress: deliveryAddress.trim() || null,
        notes: notes.trim() || null,
        openedByName: myName,
      });

      const ticketItems: { productName: string; quantity: number }[] = [];
      for (const line of cart) {
        const rawUnitPrice =
          typeof line.effectiveUnitPrice === 'number' && Number.isFinite(line.effectiveUnitPrice) && line.effectiveUnitPrice >= 0
            ? line.effectiveUnitPrice
            : typeof line.manualPrice === 'number' && Number.isFinite(line.manualPrice) && line.manualPrice >= 0
              ? line.manualPrice
              : Number(line.price) || 0;
        const factor =
          line.unit === 'bulk' && Number.isFinite(line.conversionFactor) && (line.conversionFactor as number) > 0
            ? (line.conversionFactor as number)
            : 1;
        // Expand bulk units into piece-equivalent quantities so inventory & COGS remain exact.
        const pieceQty = factor > 1 ? round8(line.quantity * factor) : line.quantity;
        const piecePrice = factor > 1 ? round8(rawUnitPrice / factor) : rawUnitPrice;

        await runRestaurantOp({
          kind: 'item_add',
          id: crypto.randomUUID(),
          orderId,
          productId: line.id,
          productName: line.name,
          unitPrice: piecePrice,
          quantity: pieceQty,
          addedByName: myName,
        });
        ticketItems.push({ productName: line.name, quantity: pieceQty });
      }

      if (markSentNow) {
        await runRestaurantOp({ kind: 'order_send', id: orderId, driverName: driverName.trim() || null });
      }

      // Clear cart immediately after durable persistence so a print failure never causes duplicate order submission.
      onClearCart();
      setTab('active');
      void reload();

      let printFailed = false;
      if (shouldPrint) {
        try {
          const printed = await printRestaurantOrderTicket({
            title: customerName.trim() ? `توصيل · ${customerName.trim()}` : 'طلب توصيل',
            orderType: 'delivery',
            cashierName: myName,
            customerName: customerName.trim() || null,
            customerPhone: customerPhone.trim() || null,
            deliveryAddress: deliveryAddress.trim() || null,
            driverName: driverName.trim() || null,
            notes: notes.trim() || null,
            items: ticketItems,
          });
          if (!printed) printFailed = true;
        } catch {
          printFailed = true;
        }
      }

      if (printFailed) {
        showSmartToast({
          type: 'warning',
          title: tx('تم حفظ التوصيل لكن تعذرت الطباعة', 'Delivery saved, but print failed'),
          description: tx('يمكنك إعادة الطباعة من قائمة الطلبات الجارية.', 'You can reprint from Active deliveries.'),
        } as never);
      } else {
        showSmartToast({
          type: 'success',
          title: markSentNow ? tx('تم تسجيل طلب التوصيل وخروجه مع السائق', 'Delivery created & sent with driver') : tx('تم فتح طلب التوصيل', 'Delivery order created'),
        } as never);
      }
    } catch (e) {
      showSmartToast({ type: 'error', title: tx('تعذر حفظ التوصيل', 'Could not create delivery'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  const handleReprintDelivery = async (o: RestaurantOrder) => {
    const activeLines = view.items.filter((i) => i.orderId === o.id && i.status === 'active');
    if (activeLines.length === 0) return;
    setBusy(true);
    try {
      const printed = await printRestaurantOrderTicket({
        title: o.customerName ? `توصيل · ${o.customerName}` : 'طلب توصيل',
        orderType: 'delivery',
        cashierName: o.openedByName,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        deliveryAddress: o.deliveryAddress,
        driverName: o.driverName,
        notes: o.notes,
        createdAt: o.createdAt,
        items: activeLines.map((i) => ({ productName: i.productName, quantity: i.quantity, notes: i.notes })),
      });
      if (!printed) {
        showSmartToast({ type: 'error', title: tx('تعذرت الطباعة', 'Print failed') } as never);
        return;
      }
      showSmartToast({ type: 'success', title: tx('تم إرسال وصل التوصيل للطباعة', 'Delivery ticket printed') } as never);
    } catch (e) {
      showSmartToast({ type: 'error', title: tx('تعذرت الطباعة', 'Print failed'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSendWithDriver = async () => {
    if (!sendTarget) return;
    setBusy(true);
    try {
      await runRestaurantOp({ kind: 'order_send', id: sendTarget.id, driverName: sendDriverInput.trim() || null });
      setSendTarget(null);
      setSendDriverInput('');
      void reload();
      showSmartToast({ type: 'success', title: tx('تم تسجيل خروج الطلب مع السائق', 'Marked out with driver') } as never);
    } catch (e) {
      showSmartToast({ type: 'error', title: tx('تعذر تحديث حالة الطلب', 'Could not update order'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCancelDelivery = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await runRestaurantOp({ kind: 'order_cancel', id: cancelTarget.id });
      setCancelTarget(null);
      void reload();
      showSmartToast({ type: 'success', title: tx('تم إلغاء طلب التوصيل', 'Delivery cancelled') } as never);
    } catch (e) {
      showSmartToast({ type: 'error', title: tx('تعذر إلغاء الطلب', 'Could not cancel order'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  const extraName = (k: PayExtraKind) =>
    k === 'service' ? tx('رسوم خدمة', 'Service charge') : k === 'delivery' ? tx('أجرة توصيل', 'Delivery fee') : tx('بقشيش', 'Tip');

  const handleLoadDeliveryForPayment = async () => {
    if (!payTarget || !isOwner || !ownerId || busy) return;
    const fee = parseRestaurantAmount(deliveryFeeInput);
    if (fee === null) {
      showSmartToast({ type: 'error', title: tx('أجرة التوصيل غير صالحة', 'Invalid delivery fee') } as never);
      return;
    }
    setBusy(true);
    let locked = false;
    try {
      let products = await loadProductsCloud();
      const extras = payExtras({
        orderType: 'delivery',
        subtotalUsd: orderTotal(view, payTarget.id),
        servicePct: 0,
        deliveryFeeUsd: toUsd(fee, activeCurrency.code, activeCurrency.rate),
        tipUsd: 0,
      });
      let sys = findRestaurantSystemItems(products);
      if (isOwner && extras.some((e) => !sys[e.kind])) {
        await ensureRestaurantSystemItems(products);
        products = await loadProductsCloud();
        sys = findRestaurantSystemItems(products);
      }
      const extraLines = payExtraCartLines(extras, sys);
      if (extraLines.missing.length > 0) {
        showSmartToast({
          type: 'error',
          title: tx('بنود غير جاهزة', 'Items not ready'),
          description: extraLines.missing.map(extraName).join('، '),
        } as never);
        return;
      }
      const out = orderCartLines(view, payTarget.id, new Set(products.map((p) => p.id)));
      if (out.missing.length || !out.lines.length) {
        showSmartToast({ type: 'error', title: tx('تعذّر القبض، راجع الأصناف الناقصة', 'Cannot pay an incomplete order'), description: out.missing.join('، ') } as never);
        return;
      }
      try {
        await lockLanOrder(payTarget.id, true, view);
        locked = true;
      } catch (e) {
        showSmartToast({ type: 'warning', title: String((e as Error).message) } as never);
        void reload();
        return;
      }
      const label = `${tx('توصيل', 'Delivery')}${payTarget.customerName ? ` · ${payTarget.customerName}` : ''}`;
      requestRestaurantPay({
        orderId: payTarget.id,
        label,
        lines: [...out.lines, ...extraLines.lines],
        missing: out.missing,
      }, ownerId);
      setPayTarget(null);
      setDeliveryFeeInput('');
      setOpen(false);
    } catch (e) {
      if (locked) await lockLanOrder(payTarget.id, false).catch(() => {});
      showSmartToast({ type: 'error', title: tx('تعذر تحميل الطلب للقبض', 'Failed to load delivery'), description: String((e as Error)?.message || e) } as never);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        className={cn(
          'min-h-11 sm:min-h-9 text-xs font-bold px-2.5 rounded-xl transition-[transform,color,background-color] duration-150 active:scale-[0.97] inline-flex items-center gap-1.5 cursor-pointer select-none shrink-0',
          activeDeliveries.length > 0
            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 hover:bg-sky-500/20'
            : 'bg-muted hover:bg-muted/80 text-foreground'
        )}
      >
        <Bike className="w-3.5 h-3.5 shrink-0" />
        <span>{tx('توصيل', 'Delivery')}</span>
        {activeDeliveries.length > 0 && (
          <span dir="ltr" className="tabular-nums bg-sky-600 text-white text-[10px] font-bold px-1.5 py-0.2 rounded-full">
            {activeDeliveries.length}
          </span>
        )}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg" dir={isRTL ? 'rtl' : 'ltr'}>
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Bike className="w-5 h-5 text-sky-600" />
                {tx('طلبات التوصيل للمنزل', 'Home delivery orders')}
              </span>
              {isOwner && (
                <Button size="sm" variant="outline" onClick={() => setDriversOpen(true)}>
                  {tx('حسابات السائقين', 'Drivers')}
                </Button>
              )}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" variant={tab === 'new' ? 'default' : 'outline'} onClick={() => setTab('new')}>
                {tx(`إرسال السلة (${cart.length})`, `Send cart (${cart.length})`)}
              </Button>
              <Button size="sm" variant={tab === 'active' ? 'default' : 'outline'} onClick={() => setTab('active')}>
                {tx(`طلبات جارية (${activeDeliveries.length})`, `Active (${activeDeliveries.length})`)}
              </Button>
            </div>

            {tab === 'new' ? (
              <div className="space-y-2.5">
                {cart.length === 0 && (
                  <p className="text-xs text-amber-600 bg-amber-500/10 rounded-lg p-2">
                    {tx('أضف الأصناف إلى السلة أولاً، ثم اضغط توصيل لتسجيل العنوان والسائق.', 'Add items to the cart first, then tap Delivery.')}
                  </p>
                )}
                <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={tx('اسم الزبون', 'Customer name')} />
                <Input dir="ltr" inputMode="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder={tx('رقم الهاتف', 'Phone number')} />
                <Input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder={tx('عنوان التوصيل بالتفصيل', 'Delivery address')} />
                <Input value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder={tx('اسم السائق (اختياري)', 'Driver name (optional)')} />
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={tx('ملاحظات (اختياري)', 'Notes (optional)')} />
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button className="flex-1" disabled={busy || cart.length === 0} onClick={() => void handleCreateDelivery(true, true)}>
                    <Printer className="w-4 h-4 me-1" />
                    {tx('حفظ وطباعة وإرسال مع السائق', 'Save, print & send')}
                  </Button>
                  <Button variant="outline" disabled={busy || cart.length === 0} onClick={() => void handleCreateDelivery(false, false)}>
                    {tx('حفظ مفتوح', 'Save open')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2 max-h-[50vh] overflow-y-auto">
                {activeDeliveries.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-6">{tx('لا توجد طلبات توصيل حالياً.', 'No active delivery orders.')}</p>
                ) : (
                  activeDeliveries.map((o) => (
                    <div key={o.id} className="rounded-xl border p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-sm">{o.customerName || tx('زبون توصيل', 'Delivery customer')}</div>
                          {o.customerPhone && <div className="text-xs text-muted-foreground" dir="ltr">{o.customerPhone}</div>}
                          {o.deliveryAddress && <div className="text-xs text-muted-foreground">{o.deliveryAddress}</div>}
                        </div>
                        <div className="text-end shrink-0">
                          <div className="font-bold tabular-nums">{money(orderTotal(view, o.id))}</div>
                          <Badge variant={o.status === 'sent' ? 'default' : 'secondary'} className="mt-1">
                            {o.status === 'sent'
                              ? `${tx('مع السائق', 'Out')}${o.driverName ? ` · ${o.driverName}` : ''}`
                              : tx('قيد التجهيز', 'Preparing')}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {o.status === 'open' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                              setSendDriverInput(o.driverName || '');
                              setSendTarget(o);
                            }}
                          >
                            <Bike className="w-3.5 h-3.5 me-1" />
                            {tx('خرج مع السائق', 'Mark out')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleReprintDelivery(o)}
                        >
                          <Printer className="w-3.5 h-3.5 me-1" />
                          {tx('طباعة', 'Print')}
                        </Button>
                        {isOwner && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              setDeliveryFeeInput('');
                              setPayTarget(o);
                            }}
                          >
                            <CreditCard className="w-3.5 h-3.5 me-1" />
                            {tx('قبض الحساب', 'Pay')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          disabled={busy}
                          onClick={() => setCancelTarget(o)}
                        >
                          <Ban className="w-3.5 h-3.5 me-1" />
                          {tx('إلغاء', 'Cancel')}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>

      {/* Send with Driver Dialog */}
      <Dialog open={!!sendTarget} onOpenChange={(v) => { if (!v) setSendTarget(null); }}>
        <DialogContent className="max-w-xs" dir={isRTL ? 'rtl' : 'ltr'}>
          <DialogHeader><DialogTitle>{tx('تسليم الطلب للسائق', 'Assign driver')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-2">
            <label className="text-xs font-medium">{tx('اسم السائق (اختياري)', 'Driver name (optional)')}</label>
            <Input
              autoFocus
              value={sendDriverInput}
              onChange={(e) => setSendDriverInput(e.target.value)}
              placeholder={tx('مثال: أحمد', 'e.g. Ahmad')}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleConfirmSendWithDriver(); }}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSendTarget(null)}>{tx('رجوع', 'Back')}</Button>
            <Button disabled={busy} onClick={() => void handleConfirmSendWithDriver()}>{tx('تأكيد الخروج', 'Confirm out')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Delivery Confirmation Dialog */}
      <Dialog open={!!cancelTarget} onOpenChange={(v) => { if (!v) setCancelTarget(null); }}>
        <DialogContent className="max-w-xs" dir={isRTL ? 'rtl' : 'ltr'}>
          <DialogHeader><DialogTitle>{tx('إلغاء طلب التوصيل؟', 'Cancel delivery order?')}</DialogTitle></DialogHeader>
          <DialogBody>
            <p className="text-sm text-muted-foreground">
              {tx(
                `هل تريد إلغاء طلب ${cancelTarget?.customerName || 'التوصيل'}؟`,
                `Cancel delivery order for ${cancelTarget?.customerName || 'customer'}?`
              )}
            </p>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelTarget(null)}>{tx('رجوع', 'Back')}</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void handleConfirmCancelDelivery()}>{tx('تأكيد الإلغاء', 'Confirm cancel')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delivery Fee prompt before loading into POS Cart */}
      <Dialog open={!!payTarget} onOpenChange={(v) => { if (!v) setPayTarget(null); }}>
        <DialogContent className="max-w-xs" dir={isRTL ? 'rtl' : 'ltr'}>
          <DialogHeader><DialogTitle>{tx('قبض طلب التوصيل', 'Pay delivery order')}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-2">
            <label className="text-xs font-medium">{tx(`أجرة التوصيل (${activeCurrency.symbol}) — اختياري`, `Delivery fee (${activeCurrency.symbol})`)}</label>
            <Input dir="ltr" inputMode="decimal" value={deliveryFeeInput} onChange={(e) => setDeliveryFeeInput(e.target.value)} placeholder="0" />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayTarget(null)}>{tx('رجوع', 'Back')}</Button>
            <Button disabled={busy} onClick={() => void handleLoadDeliveryForPayment()}>{tx('فتح في السلة', 'Load to cart')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isOwner && <RestaurantDrivers open={driversOpen} onOpenChange={setDriversOpen} />}
    </>
  );
}
