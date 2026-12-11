// Restaurant LAN lifecycle plus owner/waiter connection controls.
// Reactive to storeType and profile changes; never locks cashiers out of POS; skips polling when inactive.
import { type ReactNode, useEffect, useState } from 'react';
import { Loader2, Wifi, WifiOff } from 'lucide-react';
import { useAuth } from '@/hooks/auth-context';
import { useUserRole } from '@/hooks/user-role-context';
import { useLanguage } from '@/hooks/language-context';
import { subscribeToEvent, EVENTS } from '@/lib/events';
import { getOwnerIdForInsert } from '@/lib/supabase-store';
import { loadProductsCloud } from '@/lib/cloud/products-cloud';
import { loadRestaurantState, restaurantView } from '@/lib/cloud/restaurant-cloud';
import { isItemSellable } from '@/lib/restaurant-items';
import {
  initializeLan,
  LAN_CHANGED,
  lanStatus,
  lanHostAddress,
  lanApprove,
  startLanHost,
  startLanWaiter,
  stopLan,
  refreshLanHostMenu,
  tickLan,
} from '@/lib/restaurant-lan';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export function RestaurantLanBoundary({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth();
  const { isOwner, isLoading } = useUserRole();
  const { storeType } = useLanguage();
  const isRestaurant = storeType === 'restaurant';
  const userId = user?.id;
  const userName = profile?.full_name || null;

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    if (isLoading) return;

    const run = async () => {
      const owner = userId ? await getOwnerIdForInsert() : '';
      if (!alive) return;

      let snapshot;
      let menu;
      if (isRestaurant && isOwner && owner) {
        try {
          const [r, products] = await Promise.all([loadRestaurantState(), loadProductsCloud()]);
          snapshot = restaurantView(r.state);
          menu = products
            .filter((p) => isItemSellable(p, 'restaurant') && !p.barcode?.startsWith('POSFLOW-RESTAURANT-'))
            .map((p) => ({
              id: p.id,
              name: p.name,
              salePrice: Number(p.salePrice) || 0,
              fractional: p.trackByUnit === 'bulk',
            }));
        } catch {
          /* start with cached/empty state and hydrate in loop */
        }
      }

      if (!alive) return;
      try {
        await initializeLan(owner || '', isOwner, userName, isRestaurant, snapshot, menu);
      } catch (e) {
        console.error('[RestaurantLAN] auto-init failed', e);
      }
      if (!alive || !isRestaurant) return;

      const loop = async () => {
        if (!alive) return;
        if (isOwner && lanStatus().mode === 'host' && (lanStatus().hub?.menu?.length ?? 0) === 0) {
          try {
            const [r, prods] = await Promise.all([loadRestaurantState(), loadProductsCloud()]);
            if (prods.length > 0) {
              await refreshLanHostMenu(
                restaurantView(r.state),
                prods
                  .filter((p) => isItemSellable(p, 'restaurant') && !p.barcode?.startsWith('POSFLOW-RESTAURANT-'))
                  .map((p) => ({
                    id: p.id,
                    name: p.name,
                    salePrice: Number(p.salePrice) || 0,
                    fractional: p.trackByUnit === 'bulk',
                  }))
              );
            }
          } catch {
            /* retry next cycle */
          }
        }
        if (lanStatus().mode !== 'off') await tickLan();
        if (alive) timer = setTimeout(() => void loop(), 1200);
      };
      void loop();
    };

    void run();

    const offProducts = subscribeToEvent(EVENTS.PRODUCTS_UPDATED, () => {
      if (!isOwner || !isRestaurant) return;
      void Promise.all([loadRestaurantState(), loadProductsCloud()])
        .then(([r, products]) =>
          refreshLanHostMenu(
            restaurantView(r.state),
            products
              .filter((p) => isItemSellable(p, 'restaurant') && !p.barcode?.startsWith('POSFLOW-RESTAURANT-'))
              .map((p) => ({
                id: p.id,
                name: p.name,
                salePrice: Number(p.salePrice) || 0,
                fractional: p.trackByUnit === 'bulk',
              }))
          )
        )
        .catch(() => {});
    });

    return () => {
      alive = false;
      clearTimeout(timer);
      offProducts();
    };
  }, [userId, isOwner, isLoading, isRestaurant, userName]);

  return <>{children}</>;
}

/** Dedicated hub opt-in, same-store waiter discovery, and authenticated direct-address fallback. */
export function RestaurantLanBadge({ className }: { className?: string }) {
  const { language } = useLanguage();
  const { isOwner } = useUserRole();
  const tx = (ar: string, en: string) => language === 'en' ? en : ar;
  const [, render] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [direct, setDirect] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const st = lanStatus();

  useEffect(() => subscribeToEvent(LAN_CHANGED, () => render((n) => n + 1)), []);
  useEffect(() => {
    if (!open || st.mode !== 'host') return;
    let alive = true;
    lanHostAddress().then((r) => { if (alive) setAddress(r.host); }).catch(() => {});
    return () => { alive = false; };
  }, [open, st.mode, st.connected]);

  if (!st.ready) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(String((e as Error)?.message || e)); }
    finally { setBusy(false); }
  };

  const activate = async () => {
    if (!isOwner) { await startLanWaiter(direct.trim()); return; }
    const [r, products] = await Promise.all([loadRestaurantState(), loadProductsCloud()]);
    const menu = products
      .filter((p) => isItemSellable(p, 'restaurant') && !p.barcode?.startsWith('POSFLOW-RESTAURANT-'))
      .map((p) => ({ id: p.id, name: p.name, salePrice: Number(p.salePrice) || 0, fractional: p.trackByUnit === 'bulk' }));
    await startLanHost(restaurantView(r.state), menu);
  };

  const label = st.mode === 'off' ? tx('ربط الأجهزة', 'Connect devices')
    : st.mode === 'host' ? tx(`رئيسي (${st.peersCount})`, `Main (${st.peersCount})`)
    : st.waitingForApproval ? tx('بانتظار الموافقة', 'Awaiting approval') : st.connected ? tx('متصل بالرئيسي', 'Linked to main') : tx('بانتظار الرئيسي', 'Waiting for main');

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (busy) return;
      if (next) { setDirect(st.directHost); setError(''); setAddress(''); }
      setOpen(next);
    }}>
      <Button type="button" variant="outline" size="sm" className={cn('min-h-11 gap-1.5', className)} onClick={() => {
        setDirect(st.directHost);
        setError('');
        setAddress('');
        setOpen(true);
      }}>
        {st.connected ? <Wifi aria-hidden className="size-4 text-emerald-600" /> : <WifiOff aria-hidden className="size-4" />}
        {label}
      </Button>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{tx('ربط أجهزة المطعم', 'Restaurant device connection')}</DialogTitle></DialogHeader>
        <DialogBody className="space-y-3">
          <p className="text-sm text-muted-foreground">{isOwner
            ? tx('شغّل الجهاز الرئيسي على جهاز واحد فقط. وصّل الكاشير بنفس الواي فاي أو نقطة الاتصال.', 'Start the main device on only one device. Connect the cashier to the same Wi-Fi or hotspot.')
            : tx('شغّل الجهاز الرئيسي من حساب المالك أولاً. لازم الجهازان يكونوا على نفس الشبكة وبحسابات المتجر نفسه.', 'Start the main device from the owner account first. Both devices must be on the same network and in the same store.')}</p>
          {address && st.mode === 'host' && <p className="text-sm">{tx('عنوان الرئيسي للربط المباشر:', 'Main device address for direct connection:')} <bdi className="font-mono">{address}</bdi></p>}
          {!isOwner && (
            <label className="block space-y-1.5 text-sm">
              <span>{tx('عنوان الرئيسي (اختياري إذا لم يظهر تلقائياً)', 'Main device address (optional if discovery fails)')}</span>
              <Input dir="ltr" inputMode="decimal" placeholder="192.168.1.10" value={direct} onChange={(e) => setDirect(e.target.value)} disabled={busy} />
            </label>
          )}
          {st.mode === 'host' && st.peers.some((peer) => !peer.approved) && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">{tx('أجهزة تطلب الربط', 'Devices requesting access')}</p>
              {st.peers.filter((peer) => !peer.approved).map((peer) => (
                <div key={peer.id} className="flex items-center justify-between gap-2 rounded-md border px-2">
                  <span className="min-w-0 break-words text-sm">{peer.name}</span>
                  <Button size="sm" className="min-h-11 shrink-0" disabled={busy}
                    onClick={() => void run(async () => { await lanApprove(peer.id, true); await tickLan(); })}>
                    {tx('موافقة', 'Approve')}
                  </Button>
                </div>
              ))}
            </div>
          )}
          {st.status && <p className="text-sm" role="status">{st.status}</p>}
          {st.pending > 0 && <p className="text-sm">{tx(`${st.pending} تعديلات محفوظة على هذا الجهاز بانتظار الرئيسي`, `${st.pending} changes saved on this device, waiting for the main device`)}</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </DialogBody>
        <DialogFooter className="gap-2">
          {!isOwner && st.mode === 'waiter' && <Button variant="outline" disabled={busy} onClick={() => void run(stopLan)}>{tx('فصل الربط', 'Disconnect')}</Button>}
          {isOwner && st.mode === 'host'
            ? <Button variant="outline" disabled={busy} onClick={() => void run(stopLan)}>{tx('إيقاف الرئيسي', 'Stop main device')}</Button>
            : <Button disabled={busy} onClick={() => void run(activate)}>
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {isOwner ? tx('تشغيل هذا الجهاز كرئيسي', 'Start this device as main') : tx('البحث والاتصال', 'Find and connect')}
              </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
