import { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { LogOut, MoreHorizontal, X } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/auth-context';
import { useLanguage } from '@/hooks/language-context';
import { useNotifications } from '@/hooks/notifications-context';
import { useSupportUnread } from '@/hooks/use-support-unread';
import { useScrollDirectionVisibility } from '@/hooks/use-scroll-visibility';
import { registerBackHandler } from '@/lib/back-button';
import { toast } from '@/lib/sonner-bridge';
import { TranslationKey } from '@/lib/i18n';
import { NavItem, useVisibleNavItems } from './Sidebar';
import { SyncStatusMenu } from './SyncStatusMenu';
import { NetworkStatusIndicator } from './NetworkStatusIndicator';

/**
 * Owner 2026-12-08: the mobile side menu is replaced by a bottom bar.
 * ROLLBACK SWITCH: set to false to bring the side menu back on phones (no other change needed).
 */
export const MOBILE_BOTTOM_NAV_ENABLED = true;

/** Event that lets a screen's own menu button (POS header) open the options sheet. */
export const OPEN_BOTTOM_NAV_OPTIONS_EVENT = 'posflow:open-bottom-nav-options';

/** Space the bar occupies (pages add it as bottom padding; floating buttons sit above it). */
export const BOTTOM_NAV_HEIGHT = '5.25rem';

// Bar order (right → left in RTL): products, invoices, [POS dome], expenses, options.
const BAR_BEFORE = ['/products', '/invoices'];
const BAR_POS = '/';
const BAR_AFTER = ['/expenses'];
// A role that cannot see one of the bar pages gets the next visible page in its slot instead.
const BAR_FALLBACK = ['/customers', '/cash-shifts', '/reports'];
// Options sheet order (same as the approved mockup); anything else visible is appended so no page is lost.
const OPTION_ORDER = [
  '/purchases', '/customers', '/cash-shifts', '/reports', '/appearance', '/help', '/contact', '/notifications', '/settings',
];

function label(item: NavItem, t: ReturnType<typeof useLanguage>['t'], tDynamic: ReturnType<typeof useLanguage>['tDynamic']) {
  return item.labelOverride || (item.dynamicKey ? tDynamic(item.dynamicKey as Parameters<typeof tDynamic>[0]) : t(item.translationKey));
}

export function BottomNav() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { t, tDynamic, isRTL } = useLanguage();
  const { user, profile, signOut } = useAuth();
  const { items, isContactUrgent } = useVisibleNavItems();
  const { unreadCount: notificationsUnread } = useNotifications();
  const supportUnread = useSupportUnread();
  const scrollVisible = useScrollDirectionVisibility(8);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const { barItems, optionItems } = useMemo(() => {
    const byPath = new Map(items.map(i => [i.path, i]));
    const used = new Set<string>();
    const fallback = BAR_FALLBACK.filter(p => byPath.has(p));
    const pick = (p: string) => {
      let item = byPath.get(p);
      if (!item) {
        const next = fallback.find(f => !used.has(f));
        item = next ? byPath.get(next) : undefined;
      }
      if (item) used.add(item.path);
      return item;
    };
    const before = BAR_BEFORE.map(pick);
    const pos = pick(BAR_POS);
    const after = BAR_AFTER.map(pick);
    const ordered = OPTION_ORDER.map(p => byPath.get(p)).filter((i): i is NavItem => !!i && !used.has(i.path));
    const extras = items.filter(i => !used.has(i.path) && !OPTION_ORDER.includes(i.path));
    return { barItems: { before, pos, after }, optionItems: [...ordered, ...extras] };
  }, [items]);

  // The options sheet closes on route change, and the Android Back button closes it first.
  useEffect(() => { setOptionsOpen(false); }, [pathname]);
  useEffect(() => {
    if (!optionsOpen) return;
    return registerBackHandler(() => setOptionsOpen(false));
  }, [optionsOpen]);
  useEffect(() => {
    const open = () => setOptionsOpen(true);
    window.addEventListener(OPEN_BOTTOM_NAV_OPTIONS_EVENT, open);
    return () => window.removeEventListener(OPEN_BOTTOM_NAV_OPTIONS_EVENT, open);
  }, []);

  const visible = scrollVisible || optionsOpen;

  // --bottom-nav-space: constant room kept at the END of page content (scrolls away, never reserved while scrolling).
  // --bottom-nav-offset: how far floating buttons sit above the bottom; drops to 0 while the bar is hidden.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--bottom-nav-space', BOTTOM_NAV_HEIGHT);
    return () => { root.style.removeProperty('--bottom-nav-space'); root.style.removeProperty('--bottom-nav-offset'); };
  }, []);
  useEffect(() => {
    document.documentElement.style.setProperty('--bottom-nav-offset', visible ? BOTTOM_NAV_HEIGHT : '0px');
  }, [visible]);
  const displayName = profile?.full_name || user?.email?.split('@')[0] || 'User';
  const optionsActive = optionItems.some(i => i.path === pathname);

  const badgeFor = (path: string) =>
    path === '/notifications' ? notificationsUnread : path === '/contact' ? supportUnread : 0;
  const totalOptionsBadge = optionItems.reduce((n, i) => n + (badgeFor(i.path) || 0), 0);

  const handleLogout = async () => {
    setConfirmLogout(false);
    await signOut();
    toast.success(t('auth.logoutSuccess'));
    navigate('/login');
  };

  const slot = (item: NavItem | undefined, key: string) => {
    if (!item) return <div key={key} />;
    const active = pathname === item.path;
    return (
      <NavLink
        key={key}
        to={item.path}
        data-tour={item.tourId}
        draggable={false}
        className="flex flex-col items-center justify-end gap-1 pb-2 pt-2 select-none [-webkit-tap-highlight-color:transparent] focus-visible:outline-none"
      >
        <span className={cn(
          'flex h-9 w-12 items-center justify-center rounded-2xl transition-colors',
          active ? 'bg-primary/15 text-primary' : 'text-muted-foreground'
        )}>
          <item.icon className="h-[22px] w-[22px]" />
        </span>
        <span className={cn('max-w-full truncate px-0.5 text-[11px] leading-none', active ? 'font-bold text-primary' : 'text-muted-foreground')}>
          {label(item, t, tDynamic)}
        </span>
      </NavLink>
    );
  };

  const pos = barItems.pos;
  const posActive = !!pos && pathname === pos.path;

  return (
    <div dir={isRTL ? 'rtl' : 'ltr'} className="md:hidden">
      {optionsOpen && (
        <div
          role="button"
          tabIndex={-1}
          aria-label={t('common.close')}
          className="fixed inset-0 z-[85] bg-black/60"
          onClick={() => setOptionsOpen(false)}
        />
      )}

      {/* Options sheet */}
      <div
        data-bottom-nav-options
        aria-hidden={!optionsOpen}
        {...(!optionsOpen ? { inert: '' } : {})}
        className={cn(
          'fixed inset-x-0 z-[86] mx-auto max-w-[440px] px-3 transition-all duration-200',
          'bottom-[calc(var(--bottom-nav-space,5.25rem)+env(safe-area-inset-bottom,0px))]',
          optionsOpen ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0'
        )}
      >
        <div className="flex max-h-[58vh] flex-col overflow-hidden rounded-3xl border border-sidebar-border bg-sidebar shadow-2xl">
          <div className={cn('flex items-center justify-between gap-2 border-b border-sidebar-border px-3 py-2', !isRTL && 'flex-row-reverse')}>
            <div className="flex flex-shrink-0 items-center gap-1">
              <SyncStatusMenu onOpenChange={(open) => { if (open) setOptionsOpen(false); }} />
              <button
                type="button"
                onClick={() => setOptionsOpen(false)}
                aria-label={t('common.close')}
                className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => { setOptionsOpen(false); setConfirmLogout(true); }}
                title={t('auth.logout')}
                aria-label={t('auth.logout')}
                className="flex-shrink-0 rounded-lg p-2 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              >
                <LogOut className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium text-sidebar-foreground">{displayName}</p>
                {user?.email && <p className="truncate text-[10px] text-muted-foreground">{user.email}</p>}
                <NetworkStatusIndicator showLabel />
              </div>
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-gradient-primary">
                <span className="text-xs font-bold text-primary-foreground">{displayName.charAt(0).toUpperCase()}</span>
              </div>
            </div>
          </div>
          <ul className="flex-1 overflow-y-auto p-2">
            {optionItems.map(item => {
              const badge = badgeFor(item.path);
              const active = pathname === item.path;
              return (
                <li key={item.path}>
                  <NavLink
                    to={item.path}
                    data-tour={item.tourId}
                    draggable={false}
                    className={cn(
                      'relative flex items-center gap-3 rounded-2xl px-3 py-2.5 transition-colors',
                      active ? 'bg-gradient-primary text-primary-foreground' : 'text-sidebar-foreground active:bg-sidebar-accent'
                    )}
                  >
                    <span className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl', active ? 'bg-white/15' : 'bg-sidebar-accent text-primary')}>
                      <item.icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{label(item, t, tDynamic)}</span>
                      {item.tooltipKey && (
                        <span className={cn('block truncate text-[11px]', active ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                          {t(item.tooltipKey as TranslationKey)}
                        </span>
                      )}
                    </span>
                    {badge > 0 && (
                      <span className="min-w-[1.25rem] flex-shrink-0 rounded-full bg-destructive px-1.5 py-0.5 text-center text-[10px] font-bold text-destructive-foreground">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                    {item.path === '/contact' && isContactUrgent && !badge && (
                      <span className="h-2.5 w-2.5 flex-shrink-0 animate-pulse rounded-full bg-destructive" />
                    )}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {/* Bottom bar */}
      <nav
        data-tour="bottom-nav"
        data-bottom-nav
        className={cn(
          'fixed inset-x-0 bottom-0 z-[84] mx-auto max-w-[440px] px-2 pt-3 transition-transform duration-300 ease-out',
          'pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]',
          visible ? 'translate-y-0' : 'translate-y-[130%]'
        )}
      >
        <div className="grid grid-cols-5 items-end rounded-[24px] border border-sidebar-border bg-sidebar/95 shadow-[0_-8px_30px_rgba(0,0,0,0.45)] backdrop-blur-xl">
          {slot(barItems.before[0], 'b0')}
          {slot(barItems.before[1], 'b1')}

          {/* POS dome */}
          {pos ? (
            <NavLink
              to={pos.path}
              data-tour={pos.tourId}
              draggable={false}
              aria-label={label(pos, t, tDynamic)}
              className="flex flex-col items-center justify-end gap-1 pb-2 select-none [-webkit-tap-highlight-color:transparent] focus-visible:outline-none"
            >
              <span className={cn(
                '-mt-6 flex h-14 w-14 items-center justify-center rounded-full border-4 border-background text-white shadow-lg transition-transform active:scale-95',
                posActive ? 'bg-gradient-primary shadow-primary/50' : 'bg-gradient-to-br from-sidebar-accent to-sidebar text-primary'
              )}>
                <pos.icon className="h-6 w-6" />
              </span>
              <span className={cn('text-[11px] leading-none', posActive ? 'font-bold text-primary' : 'text-muted-foreground')}>
                {label(pos, t, tDynamic)}
              </span>
            </NavLink>
          ) : <div />}

          {slot(barItems.after[0], 'a0')}

          <button
            type="button"
            onClick={() => setOptionsOpen(o => !o)}
            aria-expanded={optionsOpen}
            className="relative flex flex-col items-center justify-end gap-1 pb-2 pt-2 select-none [-webkit-tap-highlight-color:transparent] focus-visible:outline-none"
          >
            <span className={cn(
              'relative flex h-9 w-12 items-center justify-center rounded-2xl transition-colors',
              optionsOpen || optionsActive ? 'bg-primary/15 text-primary' : 'text-muted-foreground'
            )}>
              <MoreHorizontal className="h-[22px] w-[22px]" />
              {totalOptionsBadge > 0 && !optionsOpen && (
                <span className="absolute -top-1 end-1 min-w-[1rem] rounded-full bg-destructive px-1 text-center text-[9px] font-bold text-destructive-foreground ring-2 ring-sidebar">
                  {totalOptionsBadge > 99 ? '99+' : totalOptionsBadge}
                </span>
              )}
            </span>
            <span className={cn('text-[11px] leading-none', optionsOpen || optionsActive ? 'font-bold text-primary' : 'text-muted-foreground')}>
              {isRTL ? 'خيارات' : 'More'}
            </span>
          </button>
        </div>
      </nav>

      <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <AlertDialogContent dir={isRTL ? 'rtl' : 'ltr'}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('auth.logout')}</AlertDialogTitle>
            <AlertDialogDescription>{t('auth.logoutConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleLogout}>{t('common.confirm')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
