// Zero-Config Restaurant LAN Boundary & Compact Status Badge.
// Reactive to storeType and profile changes; never locks cashiers out of POS; skips polling when inactive.
import { type ReactNode, useEffect, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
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
  refreshLanHostMenu,
  tickLan,
} from '@/lib/restaurant-lan';
import { cn } from '@/lib/utils';

export function RestaurantLanBoundary({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth();
  const { isOwner, isLoading } = useUserRole();
  const { storeType } = useLanguage();
  const isRestaurant = storeType === 'restaurant';
  const userName = profile?.full_name || null;

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    if (isLoading) return;

    const run = async () => {
      const owner = user ? await getOwnerIdForInsert() : '';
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
      if (!alive || !isRestaurant || lanStatus().mode === 'off') return;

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
        await tickLan();
        if (alive && lanStatus().mode !== 'off') {
          timer = setTimeout(() => void loop(), 1200);
        }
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
  }, [user?.id, isOwner, isLoading, isRestaurant, userName]);

  return <>{children}</>;
}

/** Compact live indicator shown inside POS header / Tables panel (zero manual setup required). */
export function RestaurantLanBadge({ className }: { className?: string }) {
  const { language } = useLanguage();
  const isEn = language === 'en';
  const [, render] = useState(0);

  useEffect(() => subscribeToEvent(LAN_CHANGED, () => render((n) => n + 1)), []);

  const st = lanStatus();
  if (st.mode === 'off') return null;

  const isHost = st.mode === 'host';
  const ok = st.connected;
  const label = isHost
    ? isEn
      ? `Main (${st.peersCount})`
      : st.peersCount > 0
        ? `رئيسي (${st.peersCount})`
        : 'رئيسي'
    : ok
      ? isEn
        ? 'Linked'
        : 'متصل بالمالك'
      : isEn
        ? 'Searching…'
        : 'يبحث عن المالك…';

  return (
    <span
      title={st.status}
      className={cn(
        'inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap select-none',
        ok
          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
          : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
        className
      )}
    >
      {ok ? <Wifi className="w-3 h-3 shrink-0" /> : <WifiOff className="w-3 h-3 shrink-0 animate-pulse" />}
      <span>{label}</span>
    </span>
  );
}
