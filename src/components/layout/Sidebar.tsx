import { useState, useEffect } from 'react';
import appIconUrl from '@/assets/app-icon.png'; // bundled: يعمل على file:// في نسخة الكمبيوتر
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useIsMobile, useIsTablet } from '@/hooks/use-mobile';
import { 
  LayoutDashboard, 
  ShoppingCart, 
  Package, 
  Users, 
  Wrench, 
  BarChart3, 
  Settings, 
  Bell,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Zap,
  Menu,
  X,
  Palette,
  FileText,
  Receipt,
  Wallet,
  HelpCircle,
  Truck,
  Smartphone,
  ShoppingBasket,
  Pill,
  Shirt,
  UtensilsCrossed,
  BookOpen,
  Armchair,
  CookingPot,
  Store,
  MessageCircle
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/auth-context';
import { useLicense } from '@/hooks/license-context';
import { useLanguage } from '@/hooks/language-context';
import { useUserRole } from '@/hooks/user-role-context';
import { useNotifications } from '@/hooks/notifications-context';
import { useSupportUnread } from '@/hooks/use-support-unread';
import { toast } from '@/lib/sonner-bridge';
import { TranslationKey } from '@/lib/i18n';
import { supabase } from '@/integrations/supabase/client';
import { SyncStatusMenu } from './SyncStatusMenu';
import { NetworkStatusIndicator } from './NetworkStatusIndicator';
import { getVisibleSections, isNoInventoryMode } from '@/lib/store-type-config';
import { isGuestDemoMode } from '@/lib/demo-data';

export interface NavItem {
  icon: React.ElementType;
  translationKey: TranslationKey;
  dynamicKey?: string;
  path: string;
  badge?: number;
  adminOnly?: boolean;
  requiresMaintenance?: boolean;
  requiresPurchases?: boolean;
  hideInNoInventory?: boolean;
  requiresBakeryMode?: boolean;
  requiresBookstore?: boolean;
  requiresRestaurant?: boolean;
  requiresContactSidebar?: boolean;
  tourId?: string;
  tooltipKey?: TranslationKey;
  labelOverride?: string;
}

// eslint-disable-next-line react-refresh/only-export-components
export const navItems: NavItem[] = [
  { icon: ShoppingCart, translationKey: 'nav.pos', path: '/', tourId: 'pos', tooltipKey: 'tooltip.pos' as TranslationKey },
  { icon: FileText, translationKey: 'nav.invoices', path: '/invoices', tourId: 'invoices', tooltipKey: 'tooltip.invoices' as TranslationKey },
  { icon: Package, translationKey: 'nav.products', path: '/products', adminOnly: true, dynamicKey: 'products', tourId: 'products', tooltipKey: 'tooltip.products' as TranslationKey },
  { icon: Truck, translationKey: 'nav.purchases' as TranslationKey, path: '/purchases', adminOnly: true, requiresPurchases: true, tourId: 'purchases', tooltipKey: 'tooltip.purchases' as TranslationKey },
  { icon: Users, translationKey: 'nav.customersAndDebts' as TranslationKey, path: '/customers', tourId: 'customers', tooltipKey: 'tooltip.customers' as TranslationKey },
  { icon: BookOpen, translationKey: 'nav.library' as TranslationKey, path: '/library', requiresBookstore: true, tourId: 'library', tooltipKey: 'tooltip.library' as TranslationKey },
  { icon: Armchair, translationKey: 'nav.restaurantTables' as TranslationKey, path: '/tables', requiresRestaurant: true, tourId: 'restaurant-tables' },
  { icon: Wrench, translationKey: 'nav.services', path: '/services', requiresMaintenance: true, tourId: 'services', tooltipKey: 'tooltip.services' as TranslationKey },
  { icon: Receipt, translationKey: 'nav.expenses', path: '/expenses', tourId: 'expenses', tooltipKey: 'tooltip.expenses' as TranslationKey },
  { icon: Wallet, translationKey: 'nav.cashShifts', path: '/cash-shifts', tourId: 'cash-shifts', tooltipKey: 'tooltip.cashShifts' as TranslationKey },
  // FROZEN (warehouses/stock-transfer disabled): { icon: Package, translationKey: 'nav.warehouses', path: '/warehouses', adminOnly: true, hideInNoInventory: true, tourId: 'warehouses', tooltipKey: 'tooltip.warehouses' as TranslationKey },
  // FROZEN (warehouses/stock-transfer disabled): { icon: Package, translationKey: 'nav.stockTransfer', path: '/stock-transfer', adminOnly: true, hideInNoInventory: true, tourId: 'stock-transfer', tooltipKey: 'tooltip.stockTransfer' as TranslationKey },
  { icon: LayoutDashboard, translationKey: 'nav.reports', path: '/reports', adminOnly: true, tourId: 'reports', tooltipKey: 'tooltip.reports' as TranslationKey },
  { icon: Palette, translationKey: 'settings.theme', path: '/appearance', tourId: 'appearance', tooltipKey: 'tooltip.appearance' as TranslationKey },
  { icon: HelpCircle, translationKey: 'nav.help', path: '/help', tourId: 'help', tooltipKey: 'tooltip.help' as TranslationKey },
  { icon: MessageCircle, translationKey: 'license.contactDeveloper' as TranslationKey, path: '/contact', requiresContactSidebar: false, tourId: 'contact', tooltipKey: 'license.contactDeveloper' as TranslationKey },
  { icon: Bell, translationKey: 'nav.notifications' as TranslationKey, path: '/notifications', tourId: 'notifications', tooltipKey: 'nav.notifications' as TranslationKey },
  { icon: Settings, translationKey: 'nav.settings', path: '/settings', adminOnly: true, tourId: 'settings', tooltipKey: 'tooltip.settings' as TranslationKey },
];

interface SidebarProps {
  isOpen: boolean;
  onToggle: () => void;
  defaultCollapsed?: boolean;
}

const storeTypeIcons: Record<string, React.ElementType> = {
  phones: Smartphone,
  grocery: ShoppingBasket,
  pharmacy: Pill,
  clothing: Shirt,
  restaurant: UtensilsCrossed,
  repair: Wrench,
  maintenance: Wrench,
  bookstore: BookOpen,
  bakery: CookingPot,
  general: Store,
  custom: Store,
};

function StoreTypeBadge({ storeType, t }: { storeType: string; t: ReturnType<typeof useLanguage>['t'] }) {
  const Icon = storeTypeIcons[storeType] || Store;
  const label = t(`settings.storeTypes.${storeType}` as Parameters<typeof t>[0]) || storeType;
  return (
    <div className="flex items-center gap-1 mb-0.5">
      <Icon className="w-3 h-3 text-primary" />
      <span className="text-[10px] font-medium text-primary leading-tight truncate">{label}</span>
    </div>
  );
}

/** Shared by the side menu and the mobile bottom bar so both apply the same permissions. */
// eslint-disable-next-line react-refresh/only-export-components
export function useVisibleNavItems() {
  const { profile } = useAuth();
  const { storeType } = useLanguage();
  const { isBoss, isAdmin, canAccessSettings, isCashier } = useUserRole();
  const license = useLicense();
  const licenseState = (license as typeof license & { licenseState?: typeof license })?.licenseState || license;
  const shouldShowContactDueToLicense = !!licenseState?.isExpired || (licenseState?.remainingDays !== null && licenseState?.remainingDays !== undefined && licenseState?.remainingDays <= 30);
  const isContactUrgent = !!licenseState?.isExpired || (licenseState?.remainingDays !== null && licenseState?.remainingDays !== undefined && licenseState?.remainingDays <= 10);

  const visibleSections = getVisibleSections(storeType);
  const noInventory = isNoInventoryMode(storeType);
  const allowedPages = profile?.allowed_pages as string[] | null;

  const [showContactInSidebar, setShowContactInSidebar] = useState(() => {
    try { return localStorage.getItem('posflow_contact_sidebar') === 'true'; } catch { return false; }
  });
  useEffect(() => {
    if (isGuestDemoMode()) return; // 100% offline in guest demo mode - no Supabase calls
    let cancelled = false;
    supabase.from('app_settings').select('value').eq('key', 'contact_links').maybeSingle().then(({ data }) => {
      if (cancelled || !data?.value) return;
      try {
        const show = JSON.parse(data.value)._show_in_sidebar === 'true';
        setShowContactInSidebar(show);
        localStorage.setItem('posflow_contact_sidebar', String(show));
      } catch { /* ignore */ }
    });
    return () => { cancelled = true; };
  }, []);

  // المستخدم التجريبي: التقارير مخفية من القائمة (تظهر رسالة الاشتراك عند فتحها مباشرة)
  const isTrialLocked = !!licenseState?.isTrial && !isBoss;

  const filteredNavItems = navItems.filter(item => {
    if (isTrialLocked && item.path === '/reports') return false;
    // In guest demo mode, allow exploring the full system locally for trial
    if (isGuestDemoMode()) {
      if (item.requiresContactSidebar && !showContactInSidebar) return false;
      return true;
    }
    if (item.adminOnly && !(isBoss || isAdmin || canAccessSettings)) {
      if (allowedPages && allowedPages.length > 0) {
        const pageKey = item.path.replace('/', '') || 'pos';
        if (allowedPages.includes(pageKey)) return true;
      }
      return false;
    }
    if (item.requiresMaintenance && !visibleSections.maintenance) return false;
    if (item.requiresPurchases && !visibleSections.purchases) return false;
    if (item.hideInNoInventory && noInventory) return false;
    if (item.requiresBakeryMode && !noInventory) return false;
    if (item.requiresBookstore && storeType !== 'bookstore') return false;
    if (item.requiresRestaurant && storeType !== 'restaurant') return false;
    // التواصل مع المطور متاح دائماً بدون حجب
    // Cashiers never see developer support (owner decision 2026-11-27).
    if (item.path === '/contact') return !isCashier;
    if (item.requiresContactSidebar && !showContactInSidebar && !shouldShowContactDueToLicense) return false;
    return true;
  });

  return { items: filteredNavItems, isContactUrgent };
}

export function Sidebar({ isOpen, onToggle, defaultCollapsed = false }: SidebarProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const isTablet = useIsTablet();
  const { user, profile, signOut } = useAuth();
  const { t, tDynamic, storeType, isRTL } = useLanguage();
  const { isBoss, isAdmin, canAccessSettings, isCashier } = useUserRole();
  const { unreadCount: notificationsUnreadCount } = useNotifications();
  const supportUnreadCount = useSupportUnread();

  // On mobile, close sidebar first then navigate after animation
  const handleNavClick = (e: React.MouseEvent, path: string) => {
    if (isMobile && isOpen) {
      e.preventDefault();
      onToggle(); // close sidebar (triggers animation)
      setTimeout(() => {
        navigate(path);
      }, 300); // match transition duration
    }
  };

  // Force collapsed on tablet and close mobile overlay when switching to tablet
  useEffect(() => {
    if (isTablet) {
      if (!collapsed) setCollapsed(true);
      // If sidebar was open in mobile mode and device switched to tablet, close overlay
      if (isOpen) onToggle();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTablet, location.pathname]);

  useEffect(() => {
    const handleOrientationChange = () => {
      if (isMobile && isOpen) onToggle();
    };
    window.addEventListener('orientationchange', handleOrientationChange);
    let lastWidth = window.innerWidth;
    const handleResize = () => {
      const currentWidth = window.innerWidth;
      if (Math.abs(currentWidth - lastWidth) > 100 && isMobile && isOpen) onToggle();
      lastWidth = currentWidth;
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('orientationchange', handleOrientationChange);
      window.removeEventListener('resize', handleResize);
    };
  }, [isMobile, isOpen, onToggle]);

  const effectiveCollapsed = isMobile ? false : collapsed;

  // نشر عرض القائمة المثبتة حتى تُزاح الأزرار العائمة (حفظ/تراجع/إضافة) بجانبها ولا تختفي خلفها
  useEffect(() => {
    const root = document.documentElement;
    if (isMobile) {
      root.style.setProperty('--sidebar-offset', '0px');
      root.dataset.sidebarDocked = 'false';
    } else {
      // عرض القائمة + هامشها عن الحافة (right-2/left-2 = 0.5rem)
      root.style.setProperty('--sidebar-offset', effectiveCollapsed ? '5.64rem' : '14.5rem');
      root.dataset.sidebarDocked = 'true';
    }
  }, [isMobile, effectiveCollapsed]);

  const { items: filteredNavItems, isContactUrgent } = useVisibleNavItems();

  const handleLogout = async () => {
    await signOut();
    toast.success(t('auth.logoutSuccess'));
    navigate('/login');
  };

  const displayName = profile?.full_name || user?.email?.split('@')[0] || 'User';
  const displayEmail = user?.email || '';
  const userInitial = displayName.charAt(0).toUpperCase();

  return (
    <>
      {/* Mobile overlay backdrop - ONLY on true mobile, never tablet */}
      {isMobile && !isTablet && (
        <div 
          role="button"
          tabIndex={-1}
          aria-label="إغلاق القائمة"
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
          className={cn(
            "fixed inset-0 bg-black/70 z-[70] transition-opacity duration-300 will-change-[opacity] select-none outline-none focus:outline-none [touch-action:manipulation]",
            "[-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none]",
            isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          )}
          onClick={onToggle}
        />
      )}

      <aside 
        data-tour="sidebar"
        aria-hidden={isMobile && !isOpen}
        {...(isMobile && !isOpen ? { inert: '' } : {})}
        className={cn(
          "fixed z-[80] flex flex-col",
          "bg-sidebar pt-[var(--app-safe-top,0px)]",
          isMobile 
            ? cn(
                // Smooth drawer: only the transform animates (GPU layer prepared ahead), no per-frame layout or blur work.
                "sidebar-mobile-drawer transition-transform duration-300 ease-out will-change-transform [backface-visibility:hidden]",
                "top-0 start-0 h-[100dvh] w-72 max-w-[85vw] border-e border-sidebar-border",
                isOpen ? "translate-x-0 pointer-events-auto visible" : isRTL ? "translate-x-full pointer-events-none" : "-translate-x-full pointer-events-none"
              )
            : cn(
                "transition-[width] duration-300 ease-in-out",
                "top-2 start-2 rounded-2xl shadow-xl border border-sidebar-border/50 h-[calc(100dvh-16px)]",
                effectiveCollapsed ? "w-[5.14rem]" : "w-56"
              )
        )}
      >
        {/* Brand Header */}
        <div className={cn(
          "flex-shrink-0 border-b border-sidebar-border",
          effectiveCollapsed && !isMobile ? "px-2 py-3" : "px-4 py-3"
        )}>
          {effectiveCollapsed && !isMobile ? (
            /* Collapsed: icon only */
            <div className="flex flex-col items-center gap-2">
              <img 
                src={appIconUrl} 
                alt="PosFlow" 
                className="w-10 h-10 rounded-xl object-cover shadow-md"
              />
              <div className="flex flex-col items-center gap-1.5">
                <SyncStatusMenu 
                  onOpenChange={(open) => {
                    if (open && isMobile && isOpen) {
                      onToggle();
                    }
                  }} 
                />
              </div>
            </div>
          ) : (
            /* Expanded */
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <img 
                    src={appIconUrl} 
                    alt="PosFlow" 
                    className="w-9 h-9 rounded-xl object-cover shadow-md flex-shrink-0"
                  />
                  <div className="min-w-0">
                    <StoreTypeBadge storeType={storeType} t={t} />
                    <span className="block font-bold text-sm text-foreground leading-tight tracking-tight">PosFlow</span>
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <SyncStatusMenu 
                    onOpenChange={(open) => {
                      if (open && isMobile && isOpen) {
                        onToggle();
                      }
                    }} 
                  />
                  {isMobile && (
                    <button
                      type="button"
                      onClick={onToggle}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={t('common.close') || 'إغلاق القائمة'}
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Collapse toggle - desktop only */}
        {!isMobile && (
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={effectiveCollapsed ? (isRTL ? 'توسيع القائمة' : 'Expand sidebar') : (isRTL ? 'طي القائمة' : 'Collapse sidebar')}
            className={cn(
              "absolute top-16 -end-3.5 z-10 size-7 rounded-full bg-sidebar-accent border border-sidebar-border flex items-center justify-center",
              "hover:bg-primary hover:text-primary-foreground hover:border-primary transition-all duration-200 shadow-sm",
              "text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            )}
          >
            {effectiveCollapsed 
              ? (isRTL ? <ChevronRight className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />)
              : (isRTL ? <ChevronLeft className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />)
            }
          </button>
        )}

        {/* Navigation */}
        <nav 
          className="flex-1 overflow-y-auto py-2 px-2 scrollbar-thin select-none pointer-events-auto"
          style={{
            WebkitUserSelect: 'none',
            userSelect: 'none',
            WebkitTouchCallout: 'none',
          }}
        >
          <ul className="space-y-1">
            {filteredNavItems.map((item, index) => {
              const isActive = location.pathname === item.path;
              const itemBadge = item.path === '/notifications'
                ? notificationsUnreadCount
                : item.path === '/contact'
                ? supportUnreadCount
                : item.badge;
              return (
                <li 
                  key={item.path}
                  draggable={false}
                  onDragStart={(e) => e.preventDefault()}
                  className="select-none pointer-events-auto"
                  style={{
                    WebkitUserSelect: 'none',
                    userSelect: 'none',
                    WebkitTouchCallout: 'none',
                    ...(isMobile && isOpen ? { animationDelay: `${index * 30}ms`, animationFillMode: 'both' } : {})
                  }}
                >
                  <NavLink
                    {...(item.tourId ? { 'data-tour': item.tourId } : {})}
                    to={item.path}
                    draggable={false}
                    onDragStart={(e) => e.preventDefault()}
                    onClick={(e) => handleNavClick(e, item.path)}
                    style={{
                      WebkitUserSelect: 'none',
                      userSelect: 'none',
                      WebkitTouchCallout: 'none',
                    }}
                    className={cn(
                      "flex items-center gap-3 rounded-xl transition-[background-color,color,box-shadow,transform] duration-200 group relative select-none pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      effectiveCollapsed && !isMobile ? "justify-center p-2.5 mx-auto" : "px-3 py-2.5",
                      isActive 
                        ? "bg-gradient-primary text-primary-foreground font-semibold shadow-md shadow-primary/25" 
                        : cn(
                            "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                            !effectiveCollapsed && (isRTL ? "hover:-translate-x-0.5" : "hover:translate-x-0.5")
                          )
                    )}
                  >
                    {/* Active indicator bar */}
                    {isActive && (
                      <div className="absolute top-1/2 -translate-y-1/2 -start-0.5 w-[3px] h-5 rounded-full bg-primary transition-all" />
                    )}
                    
                    <div className="relative flex items-center justify-center">
                      <item.icon className={cn(
                        "w-[18px] h-[18px] flex-shrink-0 transition-colors",
                        isActive ? "text-primary-foreground" : "text-muted-foreground group-hover:text-sidebar-accent-foreground"
                      )} />
                      {/* عداد الشارة الحية بلون أحمر نابض على الأيقونة */}
                      {itemBadge !== undefined && itemBadge > 0 && (
                        <span className="absolute -top-1.5 -end-2 min-w-[1rem] h-[1rem] px-0.5 bg-destructive text-destructive-foreground text-[9px] font-bold rounded-full flex items-center justify-center animate-pulse ring-2 ring-sidebar shadow-xs select-none">
                          {itemBadge > 99 ? '99+' : itemBadge}
                        </span>
                      )}
                    </div>

                    {/* شارة نقطة حمراء تنبيهية إذا كانت الأيام المتبقية <= 10 أيام أو منتهية ولم يكن هناك إشعار رسائل */}
                    {item.path === '/contact' && isContactUrgent && (!itemBadge || itemBadge === 0) && (
                      <span className="absolute top-2 start-6 w-2.5 h-2.5 rounded-full bg-destructive ring-2 ring-background animate-pulse" />
                    )}
                    
                    {(!effectiveCollapsed || isMobile) && (
                      <>
                        <span className="text-sm truncate select-none">{item.labelOverride || (item.dynamicKey ? tDynamic(item.dynamicKey as Parameters<typeof tDynamic>[0]) : t(item.translationKey))}</span>
                        {itemBadge !== undefined && itemBadge > 0 && (
                          <span className="ms-auto bg-destructive text-destructive-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-full select-none animate-pulse shadow-sm shadow-destructive/25">
                            {itemBadge > 99 ? '99+' : itemBadge}
                          </span>
                        )}
                      </>
                    )}

                    {/* Collapsed tooltip with enhanced description */}
                    {effectiveCollapsed && !isMobile && (
                      <div className={cn(
                        "absolute px-3 py-2 bg-popover text-popover-foreground rounded-xl shadow-lg z-50 select-none",
                        "opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200",
                        "border border-border min-w-44 max-w-60 start-full ms-2"
                      )}>
                        <p className="text-xs font-semibold text-foreground select-none">{item.labelOverride || t(item.translationKey)}</p>
                        {item.tooltipKey && (
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed select-none">{t(item.tooltipKey)}</p>
                        )}
                      </div>
                    )}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Network Status */}
        <div className={cn(
          "flex-shrink-0 px-3 py-2",
          effectiveCollapsed && !isMobile ? "flex justify-center" : ""
        )}>
          <NetworkStatusIndicator showLabel={!effectiveCollapsed || isMobile} />
        </div>

        {/* User section */}
        <div className={cn(
          "flex-shrink-0 border-t border-sidebar-border p-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]",
          effectiveCollapsed && !isMobile && "flex flex-col items-center"
        )}>
          {effectiveCollapsed && !isMobile ? (
            /* Collapsed user */
            <div className="flex flex-col items-center gap-2 py-1">
              <div className="w-9 h-9 rounded-full bg-gradient-primary flex items-center justify-center">
                <span className="text-primary-foreground font-bold text-xs">{userInitial}</span>
              </div>
              <button 
                type="button"
                onClick={handleLogout}
                className="p-2 rounded-lg hover:bg-destructive/10 transition-colors text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title={t('auth.logout')}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            /* Expanded user */
            <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-sidebar-accent/50">
              <div className="w-9 h-9 rounded-full bg-gradient-primary flex items-center justify-center flex-shrink-0">
                <span className="text-primary-foreground font-bold text-xs">{userInitial}</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-[13px] truncate text-sidebar-foreground">{displayName}</p>
                <p className="text-[10px] text-muted-foreground truncate">{displayEmail}</p>
              </div>
              <button 
                type="button"
                onClick={handleLogout}
                className="p-1.5 rounded-lg hover:bg-destructive/10 transition-colors text-muted-foreground hover:text-destructive flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title={t('auth.logout')}
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}

// Mobile menu trigger button - unified across all pages
export function MobileMenuTrigger({ onClick }: { onClick: () => void }) {
  const { isRTL } = useLanguage();
  const { pathname } = useLocation();
  const { unreadCount: notifUnread } = useNotifications();
  const supportUnread = useSupportUnread();
  const totalUnread = (notifUnread || 0) + (supportUnread || 0);
  
  return (
    <button
      type="button"
      data-tour="mobile-menu-trigger"
      aria-label={isRTL ? 'فتح القائمة' : 'Open menu'}
      onClick={onClick}
      className={cn(
        "fixed top-[calc(0.75rem+var(--app-safe-top,0px))] start-0 z-40 md:hidden",
        "w-11 h-11 bg-background rounded-e-xl border-y border-e border-border",
        "text-foreground flex items-center justify-center shadow-sm",
        "hover:bg-muted active:scale-95 transition-[transform,color,background-color,border-color] duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      )}
    >
      <Menu className="w-5 h-5" />
      {totalUnread > 0 && pathname !== '/notifications' && (
        <span className="absolute top-1.5 end-1.5 min-w-[0.95rem] h-[0.95rem] px-0.5 rounded-full bg-destructive text-destructive-foreground text-[9px] font-bold flex items-center justify-center animate-pulse ring-2 ring-background">
          {totalUnread > 9 ? '9+' : totalUnread}
        </span>
      )}
    </button>
  );
}
