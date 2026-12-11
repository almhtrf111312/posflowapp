import { ShoppingCart, Wrench, Store, Menu, MessageCircle, Settings, Armchair } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { KeyboardShortcutsHelp } from './KeyboardShortcutsHelp';
import { useIsMobile } from '@/hooks/use-mobile';
import { useLanguage } from '@/hooks/language-context';
import { useUserRole } from '@/hooks/user-role-context';
import { useSupportUnread } from '@/hooks/use-support-unread';
import { cn } from '@/lib/utils';

interface POSHeaderProps {
  cartItemsCount: number;
  onCartClick: () => void;
  showCartButton?: boolean;
  activeMode?: 'products' | 'maintenance';
  onModeChange?: (mode: 'products' | 'maintenance') => void;
  hideMaintenance?: boolean;
  onMenuClick?: () => void; // إضافة زر المنيو المدمج
  showRestaurantToggle?: boolean;
  restaurantTab?: 'sale' | 'tables';
  onRestaurantTabChange?: (tab: 'sale' | 'tables') => void;
  restaurantIncomingCount?: number;
}

export function POSHeader({ 
  cartItemsCount, 
  onCartClick, 
  showCartButton = true,
  activeMode = 'products',
  onModeChange,
  hideMaintenance = false,
  onMenuClick,
  showRestaurantToggle = false,
  restaurantTab = 'sale',
  onRestaurantTabChange,
  restaurantIncomingCount = 0
}: POSHeaderProps) {
  const isMobile = useIsMobile();
  const { t, tDynamic, language } = useLanguage();
  const isEn = language === 'en';
  const navigate = useNavigate();
  const { isBoss, isAdmin, canAccessSettings, isCashier } = useUserRole();
  const supportUnread = useSupportUnread();

  return (
    <header className="h-auto min-h-[calc(3.5rem+var(--app-safe-top,0px))] md:min-h-20 flex items-center justify-between px-3 md:px-6 sticky top-0 z-20 pt-[var(--app-safe-top,0px)] shrink-0 bg-background/95 shadow-xs border-b border-border/40 transition-[transform,opacity] duration-300">
      {/* جهة اليمين (RTL): زر القائمة المدمج + عنوان نقطة البيع */}
      <div className="flex items-center gap-2 min-w-0 overflow-hidden">
        {/* زر فتح القائمة الجانبية المدمج للموبايل بدلاً من الزر العائم */}
        {isMobile && onMenuClick && (
          <button
            type="button"
            onClick={onMenuClick}
            aria-label={isEn ? "Main Menu" : "القائمة الرئيسية"}
            className="w-11 h-11 rounded-xl bg-muted/60 border border-border/40 text-foreground flex items-center justify-center shrink-0 hover:bg-muted active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-[transform,color,background-color] duration-150 cursor-pointer"
          >
            <Menu className="w-5 h-5 text-foreground" />
          </button>
        )}

        {/* كبسولة العنوان */}
        <div className="flex items-center gap-2 px-2.5 py-1.5 md:px-3.5 md:py-1.5 rounded-xl md:rounded-full bg-muted/60 border border-border/40 shrink-0">
          <div className="w-6 h-6 md:w-7 md:h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Store className="w-3.5 h-3.5 md:w-4 md:h-4" />
          </div>
          <h1 className={cn("text-sm md:text-base font-bold text-foreground whitespace-nowrap truncate tracking-tight", showRestaurantToggle && "hidden sm:block")} title={t('pos.title')}>
            {t('pos.title')}
          </h1>
        </div>

        {showRestaurantToggle && onRestaurantTabChange && (
          <div className="inline-flex items-center p-1 rounded-xl bg-muted/70 border border-border/50 shrink-0">
            <button
              type="button"
              onClick={() => onRestaurantTabChange('sale')}
              className={cn(
                "min-h-10 sm:min-h-9 px-3 py-1.5 rounded-lg text-xs md:text-sm font-bold transition-all cursor-pointer inline-flex items-center gap-1.5",
                restaurantTab === 'sale'
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>{isEn ? 'Sale' : 'بيع'}</span>
            </button>
            <button
              type="button"
              onClick={() => onRestaurantTabChange('tables')}
              className={cn(
                "relative min-h-10 sm:min-h-9 px-3 py-1.5 rounded-lg text-xs md:text-sm font-bold transition-all cursor-pointer inline-flex items-center gap-1.5",
                restaurantTab === 'tables'
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Armchair className="w-3.5 h-3.5" />
              <span>{isEn ? 'Tables' : 'طاولات'}</span>
              {restaurantIncomingCount > 0 && (
                <span dir="ltr" className="min-w-[1.15rem] h-[1.15rem] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold tabular-nums flex items-center justify-center animate-pulse">
                  {restaurantIncomingCount > 9 ? '9+' : restaurantIncomingCount}
                </span>
              )}
            </button>
          </div>
        )}


      </div>

      {/* جهة اليسار (RTL): التحكم المدمج للموبايل + اختصارات الديسكتوب والوصول السريع */}
      <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
        {/* زر الدعم الفني والتواصل المباشر مع المطور (مخفي عن الكاشير) */}
        {!isCashier && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate('/contact')}
          title={isEn ? "Contact Developer" : "التواصل مع المطور"}
          aria-label={isEn ? "Contact Developer" : "التواصل مع المطور"}
          className="relative rounded-xl hover:bg-muted"
        >
          <MessageCircle className="w-4 h-4 md:w-5 md:h-5 text-muted-foreground hover:text-foreground transition-colors" />
          {supportUnread > 0 && (
            <span dir="ltr" className="absolute top-1 end-1 min-w-[1.125rem] h-[1.125rem] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold tabular-nums flex items-center justify-center animate-pulse ring-2 ring-background">
              {supportUnread > 9 ? '9+' : supportUnread}
            </span>
          )}
        </Button>)}

        {/* زر الإعدادات السريعة للمدير */}
        {(isBoss || isAdmin || canAccessSettings) && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate('/settings')}
            title={isEn ? "Settings" : "الإعدادات"}
            aria-label={isEn ? "Settings" : "الإعدادات"}
            className="rounded-xl hover:bg-muted"
          >
            <Settings className="w-4 h-4 md:w-5 md:h-5 text-muted-foreground hover:text-foreground transition-colors" />
          </Button>
        )}

        {/* زر اختصارات الكيبورد على الديسكتوب */}
        {!isMobile && <KeyboardShortcutsHelp />}
        
        {/* زر السلة على الموبايل إذا كان مطلوباً */}
        {showCartButton && (
          <Button
            variant="default"
            size="sm"
            onClick={onCartClick}
            className="md:hidden gap-1.5 h-11 px-3.5 rounded-xl relative cursor-pointer"
          >
            <ShoppingCart className="w-4 h-4" />
            <span className="text-xs">{t('pos.cart')}</span>
            {cartItemsCount > 0 && (
              <span dir="ltr" className="absolute -top-1.5 -start-1.5 w-5 h-5 rounded-full bg-destructive text-destructive-foreground text-xs tabular-nums flex items-center justify-center font-bold">
                {cartItemsCount}
              </span>
            )}
          </Button>
        )}
      </div>
    </header>
  );
}
