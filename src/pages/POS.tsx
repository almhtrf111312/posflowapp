import { Capacitor } from '@capacitor/core';
import { findSerialLocal, getSelectedSerials, setSelectedSerials, clearSelectedSerials } from '@/lib/serials-store';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';

import { useIsMobile, useIsTablet } from '@/hooks/use-mobile';

import { POSHeader } from '@/components/pos/POSHeader';

import { ProductGrid } from '@/components/pos/ProductGrid';

import { CartPanel } from '@/components/pos/CartPanel';

import { MaintenancePanel } from '@/components/pos/MaintenancePanel';

import { ScannedProductDialog } from '@/components/pos/ScannedProductDialog';

import { VariantPickerDialog } from '@/components/pos/VariantPickerDialog';

import { LoanQuickDialog } from '@/components/pos/LoanQuickDialog';

import { Sidebar } from '@/components/layout/Sidebar';
import { BottomNav, MOBILE_BOTTOM_NAV_ENABLED } from '@/components/layout/BottomNav';
import { useQuickNavMode } from '@/lib/quick-nav-mode';

import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { ArrowLeft, ShoppingCart } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { cn, formatCurrency, formatNumber } from '@/lib/utils';

import { loadProductsCloud, loadProductsLocalFirst, getProductByBarcodeCloud, Product, invalidateProductsCache } from '@/lib/cloud/products-cloud';

import { getCategoryNamesCloud, getCategoryNamesLocalFirst } from '@/lib/cloud/categories-cloud';

import { showToast } from '@/lib/toast-config';

import { EVENTS , subscribeToEvent } from '@/lib/events';

import { usePOSShortcuts } from '@/hooks/use-keyboard-shortcuts';

import { getCurrentStoreType, getVisibleSections } from '@/lib/store-type-config';
import { isItemCounted, isItemSellable, type ItemKind } from '@/lib/restaurant-items';
import { loadRestaurantState, pendingRestaurantOps, restaurantView, runRestaurantOp, takeRestaurantPayRequest, RESTAURANT_PAY_EVENT } from '@/lib/cloud/restaurant-cloud';
import { RESTAURANT_SYSTEM_BARCODES, type RestaurantOrderItem, type RestaurantState } from '@/lib/restaurant-orders';
import { appendPosTableLine, confirmPosTableDraft, type PosTableDraft, type PosTableTarget } from '@/lib/restaurant-pos-draft';
import { TableOrderCart } from '@/components/pos/TableOrderCart';
import { fromUsd } from '@/lib/money-engine';
import { RestaurantTablesPanel } from '@/components/pos/RestaurantTablesPanel';
import { LAN_CHANGED, lanStatus, lockLanOrder } from '@/lib/restaurant-lan';
import { useUserRole } from '@/hooks/user-role-context';

import { playAddToCart } from '@/lib/sound-utils';

import { useLanguage } from '@/hooks/language-context';

import { loadCurrencySymbols, loadCurrencyNames } from '@/hooks/use-currency';

import { loadNormalizedCurrencySettings } from '@/lib/currencies';

import { getLocalizedUnit } from '@/lib/product-units';

import { useWarehouse } from '@/hooks/warehouse-context';

import { useAuth } from '@/hooks/auth-context';




// POS Product type for display

interface POSProduct {

  id: string;

  name: string;

  price: number;

  category?: string;

  quantity: number;

  image?: string;

  barcode?: string;

  barcode2?: string;

  barcode3?: string;

  variantLabel?: string;

  archived?: boolean;

  // Multi-unit support

  bulkUnit?: string;

  smallUnit?: string;

  conversionFactor?: number;

  bulkSalePrice?: number;

  costPrice?: number;

  bulkCostPrice?: number;

  wholesalePrice?: number;

  laborCost?: number;  // تكلفة العمالة (وضع ورشة الصيانة)

  // Pharmacy fields

  expiryDate?: string;

  batchNumber?: string;

  // Restaurant item kind (R-2): product/ingredient counted, dish not counted, ingredient never sold

  itemKind?: ItemKind;

}



const SETTINGS_STORAGE_KEY = 'posflow_settings_v1';



type BarcodeScanMode = 'search' | 'add';



const loadBarcodeScanMode = (): BarcodeScanMode => {

  try {

    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);

    if (!raw) return 'search';

    return JSON.parse(raw)?.barcodeScanMode === 'add' ? 'add' : 'search';

  } catch {

    return 'search';

  }

};



const loadHideMaintenanceSetting = (): boolean => {

  try {

    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);

    if (!raw) return false;

    const parsed = JSON.parse(raw);

    return parsed?.hideMaintenanceSection ?? false;

  } catch {

    return false;

  }

};

const loadDefaultCurrencyCode = (): string => {

  try {

    const normalized = loadNormalizedCurrencySettings();

    return normalized.primaryCurrencyCode || 'USD';

  } catch {

    return 'USD';

  }

};



const loadEnabledCurrencies = () => {

  try {

    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);

    if (!raw) return { USD: true };

    const parsed = JSON.parse(raw);

    const enabled = parsed?.enabledCurrencies || {};

    return {

      USD: true,

      ...Object.fromEntries(Object.entries(enabled)

        .filter(([code, value]) => code.toUpperCase() !== 'USD' && value === true)

        .map(([code]) => [code.toUpperCase(), true])),

    };

  } catch {

    return { USD: true };

  }

};



interface CartItem {

  id: string;

  name: string;

  price: number;

  quantity: number;

  category?: string;

  // Multi-unit support

  unit: 'piece' | 'bulk';

  bulkUnit?: string;

  smallUnit?: string;

  conversionFactor?: number;

  bulkSalePrice?: number;

  costPrice?: number;

  bulkCostPrice?: number;

  laborCost?: number;

  /** سعر يدوي (دولار) يتقدّم على سعر المفرق والجملة */

  manualPrice?: number;

  expiryDate?: string;

  batchNumber?: string;

  /** عملة إدخال/عرض السعر لهذا السطر فقط */

  priceEntryCurrencyCode?: string;

  /** لقطة معدل صرف وقت اختيار عملة السطر */

  priceEntryRateSnapshot?: number;

  /** Restaurant item kind (R-2): decides whether this line's stock is counted */

  itemKind?: ItemKind;

  /** Restaurant (phase 1.4): the order this line came from; the checkout marks that order paid */
  restaurantOrderId?: string;
  restaurantTableLabel?: string;

}



type Currency = { code: string; symbol: string; name: string; rate: number; enabled?: boolean };



// Keys for persistence across app background/foreground cycles

export interface HeldCart {

  id: string;

  name: string;

  cart: CartItem[];

  customerName: string;

  discount: number;

  createdAt: number;

  invoiceCurrencyCode?: string;

  invoiceExchangeRateSnapshot?: number;

}

const HELD_CARTS_KEY = 'posflow_held_carts_v1';

const CART_STORAGE_KEY = 'posflow_temp_cart';

const CART_OPEN_KEY = 'posflow_cart_open';

const CART_CUSTOMER_KEY = 'posflow_cart_customer';

const CART_DISCOUNT_KEY = 'posflow_cart_discount';

const PENDING_BARCODE_KEY = 'posflow_pending_scan';

// Note: PENDING_BARCODE_KEY is also exported from OfflineBarcodeScanner for consistency



// ذاكرة مؤقتة على مستوى الوحدة لحفظ المنتجات والأقسام ومنع إعادة التحميل أو قفزات الواجهة عند تبديل التبويبات

let memoryPosProductsCache: POSProduct[] = [];

let memoryPosCategoriesCache: string[] = [];



export default function POS() {

  const isMobile = useIsMobile();
  const quickNavMode = useQuickNavMode();
  const usesBottomNav = isMobile && MOBILE_BOTTOM_NAV_ENABLED && quickNavMode === 'bottom';

  const isTablet = useIsTablet();

  const { t, tDynamic, language, isRTL, storeType } = useLanguage();
  const { isOwner, ownerId } = useUserRole();
  const isRestaurantStore = storeType === 'restaurant';
  const [restaurantTab, setRestaurantTab] = useState<'sale' | 'tables'>('sale');
  const [restaurantIncomingCount, setRestaurantIncomingCount] = useState<number>(() => (isOwner ? lanStatus().incomingCount : 0));

  const { profile, user } = useAuth();

  const { activeWarehouse, isLoading: isWarehouseLoading } = useWarehouse();

  const [sidebarOpen, setSidebarOpen] = useState(false);



  // تبدأ السلة مغلقة دائماً عند تشغيل الشاشة / التطبيق

  const [cartOpen, setCartOpen] = useState(false);
  const [tableCartOpen, setTableCartOpen] = useState(false);
  const [tableDraftKey, setTableDraftKey] = useState<string | null>(null);
  const [tableDrafts, setTableDrafts] = useState<Record<string, PosTableDraft & { frozen?: boolean }>>({});
  const [tableSavedLines, setTableSavedLines] = useState<RestaurantOrderItem[]>([]);
  const [tableSaving, setTableSaving] = useState(false);
  const tableSavingRef = useRef(false);
  const [tableMenu, setTableMenu] = useState(() => lanStatus().clientMenu);
  const [tableLockedOrders, setTableLockedOrders] = useState<string[]>(() => lanStatus().hub?.lockedOrders ?? []);
  const tableSessionKey = ownerId && user?.id ? `${ownerId}:${user.id}:` : '';
  const tableDraft = isRestaurantStore && tableDraftKey && tableSessionKey && tableDraftKey.startsWith(tableSessionKey)
    ? tableDrafts[tableDraftKey] : undefined;
  const tableOrderLocked = Boolean(tableDraft && tableLockedOrders.includes(tableDraft.orderId ?? tableDraft.draftOrderId));
  const tableTx = (ar: string, en: string) => language === 'en' ? en : ar;



  const [activeMode, setActiveMode] = useState<'products' | 'maintenance'>('products');

  const hideMaintenanceSection = loadHideMaintenanceSetting();



  // ✅ استعادة الباركود المعلق من الماسح الأصلي عند إعادة التشغيل أو العودة

  const [pendingScan, setPendingScan] = useState<string | null>(() => {

    try {

      const barcode = localStorage.getItem(PENDING_BARCODE_KEY);

      if (barcode) {

        console.log('[POS] Found pending barcode on mount (Activity Recreation):', barcode);

        return barcode;

      }

      return null;

    } catch {

      return null;

    }

  });



  const [lastAddedItemId, setLastAddedItemId] = useState<string | null>(null);



  // Multi-cart (Held Carts) State Management

  const [heldCarts, setHeldCarts] = useState<HeldCart[]>(() => {

    try {

      const raw = localStorage.getItem(HELD_CARTS_KEY);

      if (raw) {

        const parsed = JSON.parse(raw);

        if (Array.isArray(parsed) && parsed.length > 0) return parsed;

      }

    } catch { /* intentionally empty */ }

    let legacyCart: CartItem[] = [];

    try {

      const saved = localStorage.getItem(CART_STORAGE_KEY);

      if (saved) {

        const parsed = JSON.parse(saved);

        if (Array.isArray(parsed)) legacyCart = parsed;

      }

    } catch { /* intentionally empty */ }

    let legacyCustomer = '';

    try { legacyCustomer = localStorage.getItem(CART_CUSTOMER_KEY) || ''; } catch { /* intentionally empty */ }

    let legacyDiscount = 0;

    try { legacyDiscount = Number(localStorage.getItem(CART_DISCOUNT_KEY)) || 0; } catch { /* intentionally empty */ }

    return [{

      id: 'cart_1',

      name: `${t('pos.cart') || 'سلة'} 1`,

      cart: legacyCart,

      customerName: legacyCustomer,

      discount: legacyDiscount,

      createdAt: Date.now(),

    }];

  });



  const [activeCartId, setActiveCartId] = useState<string>(() => heldCarts[0]?.id || 'cart_1');



  const [searchQuery, setSearchQuery] = useState('');

  const [selectedCategory, setSelectedCategory] = useState(t('common.all'));

  const [cart, setCart] = useState<CartItem[]>(() => {

    try {

      const saved = localStorage.getItem(CART_STORAGE_KEY);

      if (saved) {

        const parsed = JSON.parse(saved);

        if (Array.isArray(parsed)) return parsed;

      }

    } catch { /* intentionally empty */ }

    return [];

  });



  // ✅ useRef لحفظ آخر قيمة للسلة — يُستخدم في listeners لتجنب stale closures

  const cartRef = useRef<CartItem[]>(cart);

  const cartOpenRef = useRef(cartOpen);

  useEffect(() => { cartRef.current = cart; }, [cart]);



  // Alert when printing is requested but no Bluetooth printer is paired

  useEffect(() => {

    const handleRequestPairing = () => {

      showToast.info(isRTL ? 'يرجى ربط طابعة بلوتوث من شاشة الإعدادات > الطباعة' : 'Please pair a Bluetooth printer in Settings > Printing');

    };

    window.addEventListener('posflow:request-printer-pairing', handleRequestPairing);

    return () => window.removeEventListener('posflow:request-printer-pairing', handleRequestPairing);

  }, [isRTL]);

  useEffect(() => { cartOpenRef.current = cartOpen; }, [cartOpen]);



  // ✅ حفظ السلة تلقائياً عند كل تغيير

  useEffect(() => {

    if (cart.length > 0) {

      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));

    } else {

      localStorage.removeItem(CART_STORAGE_KEY);

    }

  }, [cart]);



  // حفظ السلة

  const saveCart = useCallback(() => {

    const currentCart = cartRef.current;

    if (currentCart.length > 0) {

      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(currentCart));

      console.log('[POS] Cart saved:', currentCart.length, 'items');

    }

  }, []);



  // استعادة السلة - دون حذفها من localStorage حتى لا تضيع عند التبديل المتكرر بين التطبيقات

  const restoreCart = useCallback(() => {

    try {

      const saved = localStorage.getItem(CART_STORAGE_KEY);

      if (saved) {

        const items = JSON.parse(saved);

        if (Array.isArray(items) && items.length > 0) {

          setCart(prev => {

            if (prev.length > 0) return prev;

            console.log('[POS] Cart restored:', items.length, 'items');

            return items;

          });

        }

      }

    } catch (e) {

      console.error('[POS] Failed to restore cart:', e);

    }

  }, []);



  // ✅ حفظ حالة فتح السلة في sessionStorage للجلسة الحية فقط دون التخزين الدائم

  const handleSetCartOpen = useCallback((open: boolean) => {

    if (open) {

      if (!cartOpen) {

        window.history.pushState({ posCartOpen: true }, '');

      }

      setCartOpen(true);

      try {

        sessionStorage.setItem(CART_OPEN_KEY, '1');

        localStorage.removeItem(CART_OPEN_KEY);

      } catch { /* intentionally empty */ }

    } else {

      // 🛡️ كبت إشعار الخروج لمدة ثانيتين عند إغلاق السلة برمجياً

      (window as unknown as { __posSuppressExitUntil?: number }).__posSuppressExitUntil = Date.now() + 2000;

      if (window.history.state?.posCartOpen) {

        window.history.replaceState(null, '');

      }

      setCartOpen(false);

      try {

        sessionStorage.setItem(CART_OPEN_KEY, '0');

        localStorage.removeItem(CART_OPEN_KEY);

      } catch { /* intentionally empty */ }

    }

  }, [cartOpen]);



  useEffect(() => {

    const handlePopState = () => {

      if (cartOpenRef.current) {

        (window as unknown as { __posSuppressExitUntil?: number }).__posSuppressExitUntil = Date.now() + 2000;

        setCartOpen(false);

        try {

          sessionStorage.setItem(CART_OPEN_KEY, '0');

          localStorage.removeItem(CART_OPEN_KEY);

        } catch { /* intentionally empty */ }

      }

    };

    window.addEventListener('popstate', handlePopState, true);

    return () => window.removeEventListener('popstate', handlePopState, true);

  }, []);



  // تم إزالة useEffect القديم الذي كان يمسح الباركود المعلق فقط دون معالجته



  // مستمع حالة التطبيق (APK + Web) لحفظ واستعادة السلة بأمان دون إعادة تحميل أو تسريب listeners

  useEffect(() => {

    let appListener: { remove: () => void } | null = null;

    let visibilityHandler: (() => void) | null = null;



    (Capacitor.isNativePlatform()
      ? import('@capacitor/app').then(({ App }) => App.addListener('appStateChange', ({ isActive }) => {

      if (!isActive) {

        // ✅ استخدام cartRef لضمان أحدث القيم

        const currentCart = cartRef.current;

        if (currentCart.length > 0) {

          localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(currentCart));

          console.log('[POS] App going background, saved cart:', currentCart.length);

        }

        try {

          sessionStorage.setItem(CART_OPEN_KEY, cartOpenRef.current ? '1' : '0');

          localStorage.removeItem(CART_OPEN_KEY);

        } catch { /* intentionally empty */ }

      } else {

        // استعادة عند العودة دون إعادة طلب سحابي

        restoreCart();

        // ✅ استعادة الباركود المعلق عند العودة من ماسح الباركود

        try {

          const pending = localStorage.getItem(PENDING_BARCODE_KEY);

          if (pending) {

            console.log('[POS] Restoring pending barcode scan on resume:', pending);

            setPendingScan(pending);

          }

        } catch { /* intentionally empty */ }

        // ✅ استعادة حالة السلة المفتوحة فقط أثناء الجلسة الحية (sessionStorage)

        try {

          const wasOpen = sessionStorage.getItem(CART_OPEN_KEY) === '1';

          if (wasOpen) {

            setCartOpen(true);

          }

        } catch { /* intentionally empty */ }

      }

    }))
      : Promise.reject(new Error('web'))).then(listener => {

      appListener = listener;

    }).catch(() => {

      // بيئة الويب - حفظ السلة عند الخروج أو تغيير التبويب دون إعادة طلب المنتجات

      window.addEventListener('beforeunload', saveCart);

      visibilityHandler = () => {

        if (document.visibilityState === 'hidden') {

          saveCart();

        } else if (document.visibilityState === 'visible') {

          restoreCart();

        }

      };

      document.addEventListener('visibilitychange', visibilityHandler);

    });



    // ✅ Listen for barcode-restored event (from App.tsx appRestoredResult)

    const handleBarcodeRestored = (e: Event) => {

      const barcode = (e as CustomEvent).detail;

      if (barcode && typeof barcode === 'string') {

        console.log('[POS] Received barcode-restored event:', barcode);

        setPendingScan(barcode);

      }

    };

    window.addEventListener('barcode-restored', handleBarcodeRestored);



    return () => {

      if (appListener) appListener.remove();

      window.removeEventListener('beforeunload', saveCart);

      if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler);

      window.removeEventListener('barcode-restored', handleBarcodeRestored);

    };

  }, [saveCart, restoreCart]);



  const [discount, setDiscount] = useState<number>(() => {

    try {

      const saved = localStorage.getItem(CART_DISCOUNT_KEY);

      if (saved) return Number(saved) || 0;

    } catch { /* intentionally empty */ }

    return 0;

  });



  useEffect(() => {

    try {

      if (discount > 0) localStorage.setItem(CART_DISCOUNT_KEY, String(discount));

      else localStorage.removeItem(CART_DISCOUNT_KEY);

    } catch { /* intentionally empty */ }

  }, [discount]);

  const [isLoadingProducts, setIsLoadingProducts] = useState(() => memoryPosProductsCache.length === 0);



  // Load products and categories from cloud or memory cache

  const [products, setProducts] = useState<POSProduct[]>(() => memoryPosProductsCache);

  const [categories, setCategories] = useState<string[]>(() => {

    if (memoryPosCategoriesCache.length > 0) return memoryPosCategoriesCache;

    const localCats = getCategoryNamesLocalFirst();

    return [t('common.all'), ...localCats];

  });



  const updateProducts = useCallback((next: POSProduct[] | ((prev: POSProduct[]) => POSProduct[])) => {

    setProducts(prev => {

      const resolved = typeof next === 'function' ? next(prev) : next;

      memoryPosProductsCache = resolved;

      return resolved;

    });

  }, []);



  const updateCategories = useCallback((cats: string[]) => {

    memoryPosCategoriesCache = cats;

    setCategories(cats);

  }, []);



  // Scanned product dialog

  const [scannedProduct, setScannedProduct] = useState<POSProduct | null>(null);

  const [showScannedDialog, setShowScannedDialog] = useState(false);

  // Variant picker dialog (multiple products with same barcode)

  const [variantMatches, setVariantMatches] = useState<POSProduct[]>([]);

  const [showVariantPicker, setShowVariantPicker] = useState(false);

  // Loan dialog for bookstore mode

  const [showLoanDialog, setShowLoanDialog] = useState(false);

  const [loanProduct, setLoanProduct] = useState<POSProduct | null>(null);



  // دالة مساعدة لتحويل المنتجات إلى صيغة نقطة البيع مع استبعاد المؤرشف بشكل قطعي

  const formatPosProducts = useCallback((productList: Product[]): POSProduct[] => {

    const storeType = getCurrentStoreType();

    return productList

      .filter(p => !p.archived && isItemSellable(p, storeType))

      .map(p => ({

        id: p.id,

        name: p.name,

        price: p.salePrice,

        category: p.category,

        quantity: p.quantity,

        image: p.image,

        barcode: p.barcode,

        barcode2: p.barcode2,

        barcode3: p.barcode3,

        variantLabel: p.variantLabel,

        bulkUnit: getLocalizedUnit(p.bulkUnit, true, language),

        smallUnit: getLocalizedUnit(p.smallUnit, false, language),

        conversionFactor: p.conversionFactor || 1,

        bulkSalePrice: p.bulkSalePrice || 0,

        costPrice: p.costPrice,

        bulkCostPrice: p.bulkCostPrice || 0,

        wholesalePrice: p.wholesalePrice,

        laborCost: p.laborCost || 0,

        expiryDate: p.expiryDate,

        batchNumber: p.batchNumber,

        itemKind: p.itemKind,

      }));

  }, [language]);



  // Load products and categories from cloud with retry logic

  // ✅ تحميل فوري من الكاش المحلي المسبق ثم مزامنة سحابية هادئة في الخلفية دون وميض أو قفزة بالواجهة

  const loadData = useCallback(async (retryCount = 0, isBackgroundRefresh = false) => {

    if (profile === undefined) {

      console.log('[POS] Profile not loaded yet, waiting...');

      return;

    }



    const userType = profile?.user_type || 'cashier';

    const hasCached = memoryPosProductsCache.length > 0;



    // ⚡ الخطوة 1: التحميل الفوري من الكاش المحلي (Local-First) دون حجب الشاشة إذا لم تكن البيانات بالذاكرة

    if (!isBackgroundRefresh && !hasCached) {

      try {

        const localProducts = await loadProductsLocalFirst();

        if (localProducts && localProducts.length > 0) {

          const initialPosProducts = formatPosProducts(localProducts);



          // فحص كاش المستودع المحلي للموزع/نقطة البيع لئلا يتأخر العرض المبدئي

          if ((userType === 'distributor' || userType === 'pos') && activeWarehouse) {

            const { loadWarehouseStockLocally } = await import('@/lib/cloud/warehouses-cloud');

            const localWarehouseStock = loadWarehouseStockLocally(activeWarehouse.id);

            if (localWarehouseStock && localWarehouseStock.length > 0) {

              const filtered = initialPosProducts

                .map(p => {

                  const s = localWarehouseStock.find(item => item.product_id === p.id);

                  if (s && s.quantity > 0) return { ...p, quantity: s.quantity };

                  return null;

                })

                .filter((p): p is POSProduct => p !== null);

              updateProducts(filtered);

            } else {

              updateProducts(initialPosProducts);

            }

          } else {

            updateProducts(initialPosProducts);

          }



          const localCats = getCategoryNamesLocalFirst();

          if (localCats && localCats.length > 0) {

            updateCategories([t('common.all'), ...localCats]);

          }



          // إيقاف مؤشر التحميل فوراً ليظهر كل شيء في أقل من نصف ثانية

          setIsLoadingProducts(false);

          console.log(`[POS] ⚡ Instant local-first render: ${initialPosProducts.length} products`);

        } else {

          // فقط إذا لم يتوفر أي كاش سابق، إبقاء مؤشر التحميل

          setIsLoadingProducts(true);

        }

      } catch (err) {

        console.warn('[POS] Local-first initial load failed:', err);

        setIsLoadingProducts(true);

      }

    }



    // 🔄 الخطوة 2: المزامنة السحابية في الخلفية (Background Sync) بدون حجب الشاشة

    try {

      const [cloudProducts, cloudCategories] = await Promise.all([

        loadProductsCloud(),

        getCategoryNamesCloud()

      ]);



      if (cloudProducts.length === 0 && retryCount < 3) {

        console.log(`[POS] No products returned, retrying (${retryCount + 1}/3)...`);

        setTimeout(() => loadData(retryCount + 1, true), 1000);

        return;

      }



      const allPosProducts = formatPosProducts(cloudProducts);



      if ((userType === 'distributor' || userType === 'pos') && activeWarehouse) {

        const { loadWarehouseStockCloud } = await import('@/lib/cloud/warehouses-cloud');

        const warehouseStock = await loadWarehouseStockCloud(activeWarehouse.id);



        const filteredProducts = allPosProducts

          .map(p => {

            const stockItem = warehouseStock.find(s => s.product_id === p.id);

            if (stockItem && stockItem.quantity > 0) {

              return { ...p, quantity: stockItem.quantity };

            }

            return null;

          })

          .filter((p): p is POSProduct => p !== null);



        updateProducts(filteredProducts);

      } else {

        updateProducts(allPosProducts);

      }



      updateCategories([t('common.all'), ...cloudCategories]);

    } catch (error) {

      console.error('Error in background sync:', error);

      if (retryCount < 3) {

        setTimeout(() => loadData(retryCount + 1, true), 1500);

      }

    } finally {

      setIsLoadingProducts(false);

    }

  }, [profile, activeWarehouse, formatPosProducts, t, updateProducts, updateCategories]);



  // Reload data when component mounts or when returning to this page

  useEffect(() => {

    const hasCached = memoryPosProductsCache.length > 0;

    loadData(0, hasCached);



    // ✅ الاستماع لحدث EVENTS.PRODUCTS_UPDATED لتحديث لحظي وفوري من الكاش أولاً ثم الخلفية

    const onProductsUpdated = (e: Event) => {

      try {

        const customEv = e as CustomEvent<Product[] | null>;

        const payload = customEv.detail;

        // إذا وصل تحديث جزئي لأصناف محددة فقط (مثل الأصناف المستردة)

        if (Array.isArray(payload) && payload.length > 0 && payload.length < 50) {

          const deltaMap = new Map(payload.map(p => [p.id, p]));

          

          updateProducts((prev) =>

            prev.map(item => {

              const updated = deltaMap.get(item.id);

              if (updated) {

                return {

                  ...item,

                  quantity: updated.quantity,

                };

              }

              return item;

            })

          );

          // لا داعي لاستدعاء loadData(0, true) هنا لتجنب تنزيل 1000 منتج وإبطاء الـ POS

          return;

        }



        // في حال التحديث الشامل

        if (Array.isArray(payload) && payload.length >= 50) {

          const posItems = formatPosProducts(payload);

          updateProducts(posItems);

          return;

        }

      } catch (err) {

        console.warn('[POS] onProductsUpdated error:', err);

      }

      

      // خلفية هادئة فقط إذا لم تكن البيانات متوفرة

      loadData(0, true);

    };



    const onCategoriesUpdated = () => loadData(0, true);



    window.addEventListener(EVENTS.PRODUCTS_UPDATED, onProductsUpdated as EventListener);

    window.addEventListener(EVENTS.CATEGORIES_UPDATED, onCategoriesUpdated as EventListener);

    window.addEventListener(EVENTS.APP_REFRESH, onProductsUpdated as EventListener);



    return () => {

      window.removeEventListener(EVENTS.PRODUCTS_UPDATED, onProductsUpdated as EventListener);

      window.removeEventListener(EVENTS.CATEGORIES_UPDATED, onCategoriesUpdated as EventListener);

      window.removeEventListener(EVENTS.APP_REFRESH, onProductsUpdated as EventListener);

    };

  }, [loadData, formatPosProducts, profile, activeWarehouse, updateProducts]);



  const [settingsRev, setSettingsRev] = useState(0);



  useEffect(() => {

    const handleSettings = () => setSettingsRev(r => r + 1);

    window.addEventListener(EVENTS.SETTINGS_UPDATED, handleSettings as EventListener);

    return () => {

      window.removeEventListener(EVENTS.SETTINGS_UPDATED, handleSettings as EventListener);

    };

  }, []);



  const currencies: Currency[] = useMemo(() => {
    const _ = settingsRev;
    const normalized = loadNormalizedCurrencySettings();
    const result: Currency[] = [];

    // 1. إضافة الدولار إذا كان مفعلاً
    const usd = normalized.currencies.USD || {
      code: 'USD',
      symbol: '$',
      name: t('currency.usd') || 'دولار',
      rate: 1,
      enabled: true,
    };

    if (usd.enabled !== false) {
      result.push({
        code: 'USD',
        symbol: usd.symbol || '$',
        name: usd.name || 'دولار',
        rate: 1,
        enabled: true,
      });
    }

    // 2. إضافة فقط العملات الأخرى المفعلة صراحة
    for (const [code, c] of Object.entries(normalized.currencies)) {
      if (code === 'USD') continue;
      if (c.enabled === true && Number.isFinite(c.rate) && c.rate > 0) {
        result.push({
          code: c.code,
          symbol: c.symbol,
          name: c.name,
          rate: c.rate,
          enabled: true,
        });
      }
    }

    // 3. ضمان أمان: إذا عُطلت كل العملات، يبقى الدولار دائماً
    if (result.length === 0) {
      result.push({
        code: 'USD',
        symbol: usd.symbol || '$',
        name: usd.name || 'دولار',
        rate: 1,
        enabled: true,
      });
    }

    return result;
  }, [settingsRev, t]);



  // 1. تثبيت عملة عرض شبكة المنتجات على عملة المتجر الافتراضية

  const defaultStoreCurrencyCode = loadDefaultCurrencyCode();

  const catalogCurrency = useMemo(() => {

    return currencies.find(c => c.code === defaultStoreCurrencyCode) || currencies[0];

  }, [currencies, defaultStoreCurrencyCode]);



  // 2. عملة السلة والقبض (مستقلة تماماً)

  const [cartCurrency, setCartCurrency] = useState<Currency>(() => {

    return currencies.find(c => c.code === defaultStoreCurrencyCode) || currencies[0];

  });



  useEffect(() => {

    const code = loadDefaultCurrencyCode();

    const defaultCurr = currencies.find(c => c.code === code) || currencies[0];

    setCartCurrency(prev => {

      // إذا كانت السلة فارغة، تأخذ تلقائياً العملة الافتراضية من الإعدادات

      if (cart.length === 0) {

        return defaultCurr;

      }

      // الحفاظ على لقطة عملة الفاتورة طالما أن العملة لا تزال مفعلة وموجودة

      const currentMatching = currencies.find(c => c.code === prev.code);

      if (currentMatching) {

        return currentMatching;

      }

      return defaultCurr;

    });

  }, [currencies, cart.length]);

  const [customerName, setCustomerName] = useState<string>(() => {

    try {

      return localStorage.getItem(CART_CUSTOMER_KEY) || '';

    } catch {

      return '';

    }

  });



  useEffect(() => {

    try {

      if (customerName.trim()) localStorage.setItem(CART_CUSTOMER_KEY, customerName);

      else localStorage.removeItem(CART_CUSTOMER_KEY);

    } catch { /* intentionally empty */ }

  }, [customerName]);



  const addToCart = (product: POSProduct, unit: 'piece' | 'bulk' = 'piece', quantityToAdd: number = 1) => {

    if (!isItemSellable(product, getCurrentStoreType())) {
      showToast.warning(t('pos.ingredientNotSellable'));
      return; // a restaurant ingredient is stock only (the server refuses it too)
    }
    if (isItemCounted(product, getCurrentStoreType()) && (product.quantity <= 0 || product.archived)) {

      showToast.warning(t('pos.productArchived') || "المنتج موجود في الأرشيف (انتهت الكمية الموجودة في المخزن)");

      return; // Don't add out-of-stock items

    }



    // Pharmacy: warn about expired products (block add)

    if (product.expiryDate) {

      const expiry = new Date(product.expiryDate);

      const now = new Date();

      const daysUntilExpiry = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

      if (daysUntilExpiry <= 0) {

        showToast.error(`⚠️ ${product.name} - ${t('pos.expired') || 'منتهي الصلاحية!'}`);

        return;

      }

    }



    const priceForUnit = unit === 'bulk' && product.bulkSalePrice ? product.bulkSalePrice : product.price;



    const totalCartPieces = cart

      .filter(item => item.id === product.id)

      .reduce((sum, item) => sum + item.quantity * (item.unit === 'bulk' ? (item.conversionFactor || 1) : 1), 0);

    const additionalPieces = unit === 'bulk' ? (product.conversionFactor || 1) * quantityToAdd : quantityToAdd;



    if (isItemCounted(product, getCurrentStoreType()) && totalCartPieces + additionalPieces > product.quantity) {

      const maxAvailable = unit === 'bulk' && product.conversionFactor ? Math.floor(product.quantity / product.conversionFactor) : product.quantity;

      const unitLabel = unit === 'bulk'

        ? getLocalizedUnit(product.bulkUnit, true, language)

        : getLocalizedUnit(product.smallUnit, false, language);

      showToast.error(`${t('pos.insufficientStock') || 'الكمية المطلوبة غير متوفرة'}. ${t('pos.available') || 'المتاح'}: ${maxAvailable} ${unitLabel}`);

      return;

    }



    setCart(prev => {

      const existing = prev.find(item => item.id === product.id && item.unit === unit);

      if (existing) {

        // دمج الكميات مع الحفاظ التام على السعر التفضيلي اليدوي إن وُجد

        return prev.map(item =>

          item.id === product.id && item.unit === unit

            ? { ...item, quantity: item.quantity + quantityToAdd, price: item.price ?? priceForUnit }

            : item

        );

      }

      return [...prev, {

        id: product.id,

        name: product.name,

        price: priceForUnit,

        quantity: quantityToAdd,

        category: product.category,

        unit,

        bulkUnit: product.bulkUnit,

        smallUnit: product.smallUnit,

        conversionFactor: product.conversionFactor,

        bulkSalePrice: product.bulkSalePrice,

        costPrice: product.costPrice,

        bulkCostPrice: product.bulkCostPrice,

        wholesalePrice: product.wholesalePrice,

        laborCost: product.laborCost,

        expiryDate: product.expiryDate,

        batchNumber: product.batchNumber,

        itemKind: product.itemKind,

      }];

    });



    // Play sound effect and rely on visual cart update

    playAddToCart();

  };



  // Toggle unit for cart item

  const toggleCartItemUnit = (itemId: string, currentUnit: 'piece' | 'bulk') => {

    const product = products.find(p => p.id === itemId);

    if (!product) return;



    // Don't toggle if no bulk pricing

    if (!product.bulkSalePrice || product.bulkSalePrice <= 0) {

      showToast.warning(t('pos.noWholesalePrice'));

      return;

    }



    const newUnit = currentUnit === 'piece' ? 'bulk' : 'piece';

    const newPrice = newUnit === 'bulk' ? product.bulkSalePrice : product.price;



    setCart(prev => prev.map(item =>

      item.id === itemId && item.unit === currentUnit

        ? { ...item, unit: newUnit, price: newPrice }

        : item

    ));

  };



  // The restaurant draft is never loaded into the ordinary sale cart, even on a failed or repeated save.
  const openTableOrderInPos = (target: PosTableTarget) => {
    if (!ownerId || !tableSessionKey || tableSavingRef.current) return;
    const key = `${tableSessionKey}${target.tableId}:${target.orderId ?? 'new'}`;
    const firstDraft = { ...target, ownerId, draftOrderId: crypto.randomUUID(), lines: [] };
    const resumed = target.orderId && Object.entries(tableDrafts).find(([draftKey, draft]) =>
      draftKey.startsWith(tableSessionKey) && draft.tableId === target.tableId && draft.draftOrderId === target.orderId);
    const selectedKey = resumed ? resumed[0] : key;
    setTableDrafts((prev) => prev[selectedKey] ? prev : { ...prev, [selectedKey]: firstDraft });
    setTableSavedLines([]);
    setTableDraftKey(selectedKey);
    setTableCartOpen(false);
    handleSetCartOpen(false);
    setActiveMode('products');
    setRestaurantTab('sale');
  };

  useEffect(() => {
    if (!tableDraftKey || !tableDraft) return;
    let current = true;
    let base: RestaurantState | null = null;
    const refresh = () => {
      if (!current || !base) return;
      const view = restaurantView(base);
      const id = tableDraft.orderId ?? tableDraft.draftOrderId;
      setTableSavedLines(view.items.filter(i => i.orderId === id && i.status === 'active'));
    };
    void loadRestaurantState().then(({ state }) => { base = state; refresh(); }).catch(() => {});
    const off = subscribeToEvent(LAN_CHANGED, refresh);
    return () => { current = false; off(); };
    // This tracks the selected order, not each item the user stages.
  }, [tableDraftKey, tableDraft?.orderId, tableDraft?.draftOrderId]);

  useEffect(() => {
    if (!isRestaurantStore) return;
    const refresh = () => {
      const status = lanStatus();
      setTableMenu(status.clientMenu);
      setTableLockedOrders(status.hub?.lockedOrders ?? []);
    };
    refresh();
    return subscribeToEvent(LAN_CHANGED, refresh);
  }, [isRestaurantStore]);

  const leaveTableOrder = () => {
    if (tableSavingRef.current) return;
    setTableDraftKey(null);
    setTableCartOpen(false);
  };

  const addTableProduct = (product: POSProduct, quantity = 1) => {
    if (!tableDraftKey || !tableDraft || tableDraft.frozen || tableOrderLocked || tableSavingRef.current) return;
    if (!isItemSellable(product, 'restaurant') || product.archived ||
      (isItemCounted(product, 'restaurant') && product.quantity <= 0) ||
      Object.values(RESTAURANT_SYSTEM_BARCODES).includes(product.barcode ?? '') ||
      !Number.isFinite(product.price) || product.price < 0 || !Number.isFinite(quantity) || quantity <= 0) return;
    const line = {
      id: crypto.randomUUID(), productId: product.id, productName: product.name,
      unitPrice: product.price, quantity,
    };
    setTableDrafts((prev) => {
      const draft = prev[tableDraftKey];
      if (!draft || draft.frozen) return prev;
      return { ...prev, [tableDraftKey]: { ...draft, lines: appendPosTableLine(draft.lines, line) } };
    });
    playAddToCart();
  };

  const editTableQuantity = (lineId: string, delta: number | null) => {
    if (!tableDraftKey || !tableDraft || tableDraft.frozen || tableOrderLocked || tableSavingRef.current) return;
    setTableDrafts((prev) => {
      const draft = prev[tableDraftKey];
      if (!draft || draft.frozen) return prev;
      const lines = delta === null
        ? draft.lines.filter(l => l.id !== lineId)
        : draft.lines.map(l => l.id === lineId ? { ...l, quantity: Math.max(1, l.quantity + delta) } : l);
      return { ...prev, [tableDraftKey]: { ...draft, lines } };
    });
  };

  const confirmTable = async () => {
    if (!tableDraftKey || !tableDraft?.lines.length || tableSavingRef.current || tableOrderLocked) return;
    tableSavingRef.current = true;
    setTableSaving(true);
    try {
      const { state } = await loadRestaurantState();
      const current = restaurantView(state);
      const orderId = tableDraft.orderId ?? tableDraft.draftOrderId;
      const ids = new Set([orderId, ...tableDraft.lines.map(line => line.id)]);
      const assertNoLanRefusal = () => {
        const status = lanStatus();
        const rejection = status.rejected.find(receipt => ids.has(receipt.opId));
        if (rejection) throw new Error(rejection.error);
        for (const id of ids) {
          const receipt = status.hub?.receipts[id];
          if (receipt?.error || receipt?.cloud === 'refused') {
            throw new Error(receipt.error || tableTx('رُفض تثبيت الطلب', 'Order confirmation was refused'));
          }
        }
        return status;
      };
      if (assertNoLanRefusal().hub?.lockedOrders.includes(orderId)) {
        throw new Error(tableTx('الطلب قيد الدفع', 'Order is being paid'));
      }
      const result = await confirmPosTableDraft(tableDraft, profile?.full_name || null, current, async (op, id, expectedOwnerId) => {
        // Once a request may have been written, keep the id and payload immutable for retry.
        setTableDrafts((prev) => ({ ...prev, [tableDraftKey]: { ...tableDraft, frozen: true } }));
        return runRestaurantOp(op, id, expectedOwnerId);
      });
      const status = assertNoLanRefusal();
      const queued = result === 'queued' || (status.mode === 'waiter' && status.pending > 0) ||
        pendingRestaurantOps().some(op => op.ownerId === tableDraft.ownerId && ids.has(op.opId));
      setTableDrafts((prev) => {
        const next = { ...prev };
        delete next[tableDraftKey];
        return next;
      });
      setTableDraftKey(null);
      setTableCartOpen(false);
      setRestaurantTab('tables');
      if (queued) showToast.info(tableTx('تثبّت على هذا الجهاز بانتظار المزامنة', 'Confirmed on this device, awaiting sync'));
      else showToast.success(tableTx('تم تثبيت طلب الطاولة', 'Table order confirmed'));
    } catch (error) {
      showToast.error(error instanceof Error ? error.message : tableTx('تعذّر تثبيت الطلب', 'Unable to confirm order'));
    } finally {
      tableSavingRef.current = false;
      setTableSaving(false);
    }
  };

  // Handle barcode scan

  const handleBarcodeScan = async (barcode: string) => {

    console.log('[POS] Scanned:', barcode);



    // ✅ Clear pending barcode since we're handling it now

    try { localStorage.removeItem(PENDING_BARCODE_KEY); } catch { /* intentionally empty */ }



    if (tableDraft) {
      const matches = products.filter(p => p.barcode === barcode || p.barcode2 === barcode || p.barcode3 === barcode);
      if (matches.length === 1) addTableProduct(matches[0]);
      else setSearchQuery(barcode);
      return;
    }

    // 1. Try local products first (FAST) - search all 3 barcodes

    const matches = products.filter(p =>

      p.barcode === barcode || p.barcode2 === barcode || p.barcode3 === barcode

    );


    // 🔎 لا يوجد باركود مطابق: جرّب الرقم التسلسلي / IMEI من الكاش المحلي (يعمل أوفلاين)
    if (matches.length === 0) {
      const serialProductId = findSerialLocal(barcode);
      const serialProduct = serialProductId ? products.find(p => p.id === serialProductId) : undefined;
      if (serialProduct) {
        const cur = getSelectedSerials(serialProduct.id) || [];
        if (!cur.includes(barcode.trim())) {
          const real = barcode.trim();
          setSelectedSerials(serialProduct.id, [...cur, real]);
          addToCart(serialProduct, 'piece');
        }
        return;
      }
    }



    if (matches.length > 1) {

      if (matches.some(p => isItemCounted(p, getCurrentStoreType()))) {

        const availableMatches = matches.filter(p => !isItemCounted(p, getCurrentStoreType()) || (p.quantity > 0 && !p.archived));

        if (availableMatches.length === 0) {

          showToast.warning(t('pos.productArchived') || "المنتج موجود في الأرشيف (انتهت الكمية الموجودة في المخزن)");

          return;

        }

        if (availableMatches.length === 1) {

          if (loadBarcodeScanMode() === 'add') {

            addToCart(availableMatches[0], 'piece');

            return;

          }

          setSearchQuery(barcode);

          return;

        }

        setVariantMatches(availableMatches);

        setShowVariantPicker(true);

        return;

      }

      setVariantMatches(matches);

      setShowVariantPicker(true);

      return;

    }



    if (matches.length === 1) {

      if (isItemCounted(matches[0], getCurrentStoreType()) && (matches[0].quantity <= 0 || matches[0].archived)) {

        showToast.warning(t('pos.productArchived') || "المنتج موجود في الأرشيف (انتهت الكمية الموجودة في المخزن)");

        return;

      }

      if (loadBarcodeScanMode() === 'add') {

        addToCart(matches[0], 'piece');

        return;

      }

      setSearchQuery(barcode);

      return;

    }



    // 2. Try Cloud (Slow)

    try {

      const cloudProduct = await getProductByBarcodeCloud(barcode);

      if (cloudProduct) {
        if (!isItemSellable(cloudProduct, getCurrentStoreType())) return;

        if (isItemCounted(cloudProduct, getCurrentStoreType()) && (cloudProduct.quantity <= 0 || cloudProduct.archived)) {

          showToast.warning(t('pos.productArchived') || "المنتج موجود في الأرشيف (انتهت الكمية الموجودة في المخزن)");

          return;

        }

        if (loadBarcodeScanMode() === 'add') {

          addToCart({

            id: cloudProduct.id,

            name: cloudProduct.name,

            price: cloudProduct.salePrice,

            category: cloudProduct.category,

            quantity: cloudProduct.quantity,

            image: cloudProduct.image,

            barcode: cloudProduct.barcode,

            barcode2: cloudProduct.barcode2,

            barcode3: cloudProduct.barcode3,

            variantLabel: cloudProduct.variantLabel,

            bulkUnit: cloudProduct.bulkUnit,

            smallUnit: cloudProduct.smallUnit,

            conversionFactor: cloudProduct.conversionFactor,

            bulkSalePrice: cloudProduct.bulkSalePrice,

            costPrice: cloudProduct.costPrice,

            bulkCostPrice: cloudProduct.bulkCostPrice,

            wholesalePrice: cloudProduct.wholesalePrice,

            laborCost: cloudProduct.laborCost,

            expiryDate: cloudProduct.expiryDate,

            itemKind: cloudProduct.itemKind,

          }, 'piece');

          return;

        }

        setSearchQuery(barcode);

        return;

      } else {

        setSearchQuery(barcode);

        showToast.info(`${t('pos.barcode')}: ${barcode}`, t('pos.barcodeNotFound'));

      }

    } catch (err) {

      console.error('Cloud lookup error:', err);

      setSearchQuery(barcode);

    }

  };



  const handleSearchChange = (query: string) => {

    setSearchQuery(query);

    const trimmed = query.trim();

    if (trimmed.length >= 2) {

      const match = products.find(p => p.barcode === trimmed || p.barcode2 === trimmed || p.barcode3 === trimmed);

      if (match && isItemCounted(match, getCurrentStoreType()) && (match.quantity <= 0 || match.archived)) {

        showToast.warning(t('pos.productArchived') || "المنتج موجود في الأرشيف (انتهت الكمية الموجودة في المخزن)");

      }

    }

  };



  // ✅ Process pending scan once products are loaded (always calls the latest handleBarcodeScan)

  const handleBarcodeScanRef = useRef(handleBarcodeScan);
  handleBarcodeScanRef.current = handleBarcodeScan;

  useEffect(() => {

    // If we have a pending scan, wait for products to NOT be loading

    if (pendingScan && !isLoadingProducts) {

      if (products.length > 0) {

        console.log('[POS] Processing pending scan after load:', pendingScan);

        handleBarcodeScanRef.current(pendingScan);

        setPendingScan(null); // Clear from state

        try { localStorage.removeItem(PENDING_BARCODE_KEY); } catch { /* intentionally empty */ }

      } else {

        // Edge case: no products loaded (empty db or offline). Try scanning anyway (it might look up in cloud)

        console.log('[POS] Processing pending scan (no local products):', pendingScan);

        handleBarcodeScanRef.current(pendingScan);

        setPendingScan(null); // Clear from state

        try { localStorage.removeItem(PENDING_BARCODE_KEY); } catch { /* intentionally empty */ }

      }

    }


  }, [pendingScan, isLoadingProducts, products.length]);



  const handleAddScannedProduct = (product: POSProduct) => {

    addToCart(product, 'piece');

    setShowScannedDialog(false);

    setScannedProduct(null);

  };



  const handleLoanProduct = (product: POSProduct) => {

    setLoanProduct(product);

    setShowLoanDialog(true);

    setShowScannedDialog(false);

    setScannedProduct(null);

  };



  const updateQuantity = (id: string, change: number, unit?: 'piece' | 'bulk') => {

    if (change > 0) {

      const product = products.find(p => p.id === id);

      if (product && isItemCounted(product, getCurrentStoreType())) {

        const targetUnit = unit || 'piece';

        const itemToUpdate = cart.find(item => item.id === id && item.unit === targetUnit);

        if (itemToUpdate) {

          const totalCartPieces = cart

            .filter(item => item.id === id)

            .reduce((sum, item) => sum + item.quantity * (item.unit === 'bulk' ? (item.conversionFactor || 1) : 1), 0);

          const additionalPieces = targetUnit === 'bulk' ? (product.conversionFactor || 1) : 1;



          if (totalCartPieces + additionalPieces > product.quantity) {

            const maxAvailable = targetUnit === 'bulk' && product.conversionFactor ? Math.floor(product.quantity / product.conversionFactor) : product.quantity;

            const unitLabel = targetUnit === 'bulk'

              ? getLocalizedUnit(product.bulkUnit, true, language)

              : getLocalizedUnit(product.smallUnit, false, language);

            showToast.error(`${t('pos.insufficientStock') || 'الكمية المطلوبة غير متوفرة'}. ${t('pos.available') || 'المتاح'}: ${maxAvailable} ${unitLabel}`);

            return;

          }

        }

      }

    }



    setCart(prev => {
      const next = prev.map(item => {
        // Match by id and unit (if provided)
        if (item.id === id && (unit === undefined || item.unit === unit)) {
          const newQty = Math.max(1, item.quantity + change);
          return { ...item, quantity: newQty };
        }
        return item;
      });
      // تقليص الأرقام التسلسلية المختارة تلقائياً إذا انخفضت الكمية
      if (change < 0) {
        const selected = getSelectedSerials(id);
        if (selected && selected.length > 0) {
          const maxPieces = next
            .filter(i => i.id === id)
            .reduce((s, i) => s + (i.unit === 'bulk' && i.conversionFactor ? i.quantity * i.conversionFactor : i.quantity), 0);
          if (selected.length > maxPieces) {
            setSelectedSerials(id, selected.slice(0, maxPieces));
          }
        }
      }
      return next;
    });

  };



  const removeItem = (id: string, unit?: 'piece' | 'bulk') => {
    setCart(prev => {
      const next = prev.filter(item => !(item.id === id && (unit === undefined || item.unit === unit)));
      const remainingPieces = next
        .filter(i => i.id === id)
        .reduce((s, i) => s + (i.unit === 'bulk' && i.conversionFactor ? i.quantity * i.conversionFactor : i.quantity), 0);
      if (remainingPieces <= 0) {
        clearSelectedSerials([id]);
      } else {
        const selected = getSelectedSerials(id);
        if (selected && selected.length > remainingPieces) {
          setSelectedSerials(id, selected.slice(0, remainingPieces));
        }
      }
      return next;
    });
  };



  const clearCart = () => {
    const lockedIds = new Set(cart.map((i) => i.restaurantOrderId).filter((id): id is string => !!id));
    lockedIds.forEach((oid) => {
      void lockLanOrder(oid, false).catch(() => {});
    });
    clearSelectedSerials(cart.map(i => i.id));
    setCart([]);

    setDiscount(0);

    setCustomerName('');

    try {

      localStorage.removeItem(CART_STORAGE_KEY);

      localStorage.removeItem(CART_CUSTOMER_KEY);

      localStorage.removeItem(CART_DISCOUNT_KEY);

    } catch { /* intentionally empty */ }

  };



  const handleSwitchCart = useCallback((cartId: string) => {

    setHeldCarts(prev => {

      const updated = prev.map(c => c.id === activeCartId ? {

        ...c,

        cart,

        customerName,

        discount,

        invoiceCurrencyCode: cartCurrency.code,

        invoiceExchangeRateSnapshot: cartCurrency.rate,

      } : c);

      

      const target = updated.find(c => c.id === cartId);

      if (target) {

        setCart(target.cart);

        setCustomerName(target.customerName);

        setDiscount(target.discount);

        if (target.invoiceCurrencyCode) {

          const matchingCurr = currencies.find(c => c.code === target.invoiceCurrencyCode);

          if (matchingCurr) setCartCurrency(matchingCurr);

        }

        setActiveCartId(target.id);

      }

      return updated;

    });

  }, [activeCartId, cart, customerName, discount, cartCurrency, currencies]);



  const handleAddNewCart = useCallback(() => {

    const defaultCode = loadDefaultCurrencyCode();

    const defaultCurr = currencies.find(c => c.code === defaultCode) || currencies[0];

    const newId = `cart_${Date.now()}`;

    const newName = `${t('pos.cart') || 'سلة'} ${heldCarts.length + 1}`;

    setHeldCarts(prev => [

      ...prev.map(c => c.id === activeCartId ? {

        ...c,

        cart,

        customerName,

        discount,

        invoiceCurrencyCode: cartCurrency.code,

        invoiceExchangeRateSnapshot: cartCurrency.rate,

      } : c),

      {

        id: newId,

        name: newName,

        cart: [],

        customerName: '',

        discount: 0,

        createdAt: Date.now(),

        invoiceCurrencyCode: defaultCurr.code,

        invoiceExchangeRateSnapshot: defaultCurr.rate,

      }

    ]);

    setCart([]);

    setCustomerName('');

    setDiscount(0);

    setCartCurrency(defaultCurr);

    setActiveCartId(newId);

  }, [activeCartId, cart, customerName, discount, heldCarts.length, currencies, cartCurrency, t]);

  // Restaurant 1.4: a table order sent from the tables screen opens in a cart named after the table. Every line carries the
  // order id, so the checkout marks that order paid (CartPanel → markRestaurantOrdersPaid). Price = what the order showed.
  const consumeRestaurantPay = useCallback(async () => {
    type CatalogEntry = POSProduct | Awaited<ReturnType<typeof loadProductsCloud>>[number];
    let byId = new Map<string, CatalogEntry>(products.map(p => [p.id, p]));
    if (byId.size === 0) {
      if (!sessionStorage.getItem('posflow_restaurant_pay_v1')) return;
      try {
        const loaded = await loadProductsCloud();
        if (loaded.length > 0) {
          byId = new Map<string, CatalogEntry>(loaded.map(p => [p.id, p]));
        }
      } catch {
        /* wait for products state hydration */
      }
      if (byId.size === 0) return;
    }
    const req = takeRestaurantPayRequest();
    if (!req) return;
    // Never the same order in two carts (it would be charged twice): point to the cart that already holds it.
    const inCurrent = cart.some(l => l.restaurantOrderId === req.orderId);
    const holder = inCurrent
      ? heldCarts.find(c => c.id === activeCartId)
      : heldCarts.find(c => c.id !== activeCartId && c.cart.some(l => l.restaurantOrderId === req.orderId));
    if (holder || inCurrent) {
      if (holder && holder.id !== activeCartId) {
        handleSwitchCart(holder.id);
      }
      setRestaurantTab('sale');
      if (isMobile) handleSetCartOpen(true);
      showToast.warning(`${t('pos.restaurantOrderAlreadyInCart')}: ${holder?.name || req.label}`);
      return;
    }
    if (req.lines.some((l) => !byId.has(l.productId))) {
      try {
        const refreshed = await loadProductsCloud();
        if (refreshed.length > 0) {
          byId = new Map<string, CatalogEntry>(refreshed.map(p => [p.id, p]));
        }
      } catch {
        /* use existing catalog */
      }
    }
    const missing = [...req.missing];
    const lines: CartItem[] = [];
    for (const l of req.lines) {
      const p = byId.get(l.productId);
      if (!p) { missing.push(l.productName); continue; }
      lines.push({
        id: p.id, name: p.name, price: l.unitPrice, manualPrice: l.unitPrice, quantity: l.quantity, category: p.category, unit: 'piece',
        bulkUnit: p.bulkUnit, smallUnit: p.smallUnit, conversionFactor: p.conversionFactor, bulkSalePrice: p.bulkSalePrice,
        costPrice: p.costPrice, bulkCostPrice: p.bulkCostPrice, laborCost: p.laborCost,
        expiryDate: p.expiryDate, batchNumber: p.batchNumber, itemKind: p.itemKind, restaurantOrderId: req.orderId, restaurantTableLabel: req.tableLabel,
      });
    }
    if (missing.length > 0) {
      showToast.warning(`${t('pos.restaurantMissingItems')}: ${missing.join('، ')}`);
      await lockLanOrder(req.orderId, false).catch(() => {});
      return;
    }
    if (lines.length === 0) return;
    if (cart.length > 0) {
      // The cart in use is kept as it is; the order opens in a new cart.
      const defaultCode = loadDefaultCurrencyCode();
      const defaultCurr = currencies.find(c => c.code === defaultCode) || currencies[0];
      const newId = `cart_${Date.now()}`;
      setHeldCarts(prev => [
        ...prev.map(c => c.id === activeCartId ? { ...c, cart, customerName, discount, invoiceCurrencyCode: cartCurrency.code, invoiceExchangeRateSnapshot: cartCurrency.rate } : c),
        { id: newId, name: req.label, cart: [], customerName: '', discount: 0, createdAt: Date.now(), invoiceCurrencyCode: defaultCurr.code, invoiceExchangeRateSnapshot: defaultCurr.rate },
      ]);
      setCustomerName('');
      setDiscount(0);
      setCartCurrency(defaultCurr);
      setActiveCartId(newId);
    } else {
      setDiscount(0);
      setCustomerName('');
      setHeldCarts(prev => prev.map(c => c.id === activeCartId ? { ...c, discount: 0, customerName: '', name: req.label } : c));
    }
    setCart(lines);
    setRestaurantTab('sale');
    if (isMobile) handleSetCartOpen(true);
    showToast.success(`${t('pos.restaurantOrderLoaded')}: ${req.label}`);
  }, [products, cart, heldCarts, activeCartId, customerName, discount, cartCurrency, currencies, t, isMobile, handleSetCartOpen, handleSwitchCart]);

  useEffect(() => {
    consumeRestaurantPay();
    const onPay = () => consumeRestaurantPay();
    window.addEventListener(RESTAURANT_PAY_EVENT, onPay);
    return () => window.removeEventListener(RESTAURANT_PAY_EVENT, onPay);
  }, [consumeRestaurantPay]);



  const handleRemoveCart = useCallback((cartId: string, e?: React.MouseEvent) => {

    if (e) e.stopPropagation();

    if (heldCarts.length <= 1) return;

    

    setHeldCarts(prev => {
      const removed = prev.find(c => c.id === cartId);
      const removedLines = activeCartId === cartId ? cart : (removed?.cart ?? []);
      const lockedIds = new Set(removedLines.map((i) => i.restaurantOrderId).filter((id): id is string => !!id));
      lockedIds.forEach((oid) => {
        void lockLanOrder(oid, false).catch(() => {});
      });

      const remaining = prev.filter(c => c.id !== cartId);

      if (activeCartId === cartId) {

        const nextActive = remaining[0];

        setCart(nextActive.cart);

        setCustomerName(nextActive.customerName);

        setDiscount(nextActive.discount);

        if (nextActive.invoiceCurrencyCode) {

          const matchingCurr = currencies.find(c => c.code === nextActive.invoiceCurrencyCode);

          if (matchingCurr) setCartCurrency(matchingCurr);

        }

        setActiveCartId(nextActive.id);

      }

      return remaining;

    });

  }, [activeCartId, heldCarts.length, currencies]);



  useEffect(() => {

    try {

      localStorage.setItem(HELD_CARTS_KEY, JSON.stringify(heldCarts));

    } catch { /* intentionally empty */ }

  }, [heldCarts]);







  // Update item price manually (for Boss/Admin discounts)

  const updateItemPrice = (id: string, newPrice: number, unit: 'piece' | 'bulk') => {

    if (newPrice < 0) return;

    setCart(prev => prev.map(item =>

      item.id === id && item.unit === unit

        ? { ...item, manualPrice: newPrice }

        : item

    ));

  };



  // Keyboard shortcuts for POS (desktop only)

  const [scannerTrigger, setScannerTrigger] = useState(0);



  usePOSShortcuts({

    onCashSale: () => {

      if (cart.length > 0) {

        showToast.info(t('pos.cashSaleShortcut'));

      }

    },

    onDebtSale: () => {

      if (cart.length > 0 && customerName) {

        showToast.info(t('pos.debtSaleShortcut'));

      } else if (!customerName) {

        showToast.warning(t('pos.enterCustomerName'));

      }

    },

    onClearCart: () => {

      if (cart.length > 0) {

        clearCart();

        showToast.success(t('pos.cartCleared'), { id: 'pos-cart-cleared', duration: 1500 });

      }

    },

    onToggleMode: () => {

      setActiveMode(prev => prev === 'products' ? 'maintenance' : 'products');

      showToast.info(activeMode === 'products' ? t('pos.switchedToMaintenance') : t('pos.switchedToProducts'), { id: 'pos-toggle-mode', duration: 1500 });

    },

    enabled: !isMobile && !tableDraft,

  });



  useEffect(() => {
    if (!isRestaurantStore || !isOwner) {
      setRestaurantIncomingCount(0);
      return;
    }
    const syncCount = () => setRestaurantIncomingCount(lanStatus().incomingCount);
    syncCount();
    return subscribeToEvent(LAN_CHANGED, syncCount);
  }, [isRestaurantStore, isOwner]);

  const cartItemsCount = tableDraft
    ? tableDraft.lines.reduce((sum, line) => sum + line.quantity, 0)
    : cart.reduce((sum, item) => sum + item.quantity, 0);
  const tableProducts = useMemo(() => tableDraft
    ? products.filter(product => !Object.values(RESTAURANT_SYSTEM_BARCODES).includes(product.barcode ?? ''))
    : products, [products, Boolean(tableDraft)]);
  const tableFallbackProducts: POSProduct[] = tableDraft && !tableProducts.length
    ? tableMenu.map(({ id, name, salePrice }) => ({ id, name, price: salePrice, quantity: 0, itemKind: 'dish' }))
    : [];
  const showCurrentCart = () => tableDraft ? setTableCartOpen(true) : handleSetCartOpen(true);
  const tableCart = tableDraft && {
    tableName: tableDraft.tableName,
    lines: tableDraft.lines,
    saved: tableSavedLines.filter(line => line.orderId === (tableDraft.orderId ?? tableDraft.draftOrderId)),
    busy: tableSaving,
    frozen: Boolean(tableDraft.frozen),
    locked: tableOrderLocked,
    tx: tableTx,
    money: (usd: number) => formatCurrency(
      fromUsd(usd, catalogCurrency.code, catalogCurrency.rate), catalogCurrency.symbol,
      catalogCurrency.rate >= 100 ? 0 : 2, catalogCurrency.code,
    ),
    onChangeQuantity: (id: string, delta: number) => editTableQuantity(id, delta),
    onRemove: (id: string) => editTableQuantity(id, null),
    onConfirm: () => void confirmTable(),
  };



  return (

    <div className="flex h-[100dvh] bg-background">

      {/* Sidebar - Always visible, collapsed by default on non-mobile */}

      {usesBottomNav ? <BottomNav /> : (

      <Sidebar

        isOpen={sidebarOpen}

        onToggle={() => setSidebarOpen(!sidebarOpen)}

        defaultCollapsed={!isMobile}

      />

      )}



      {/* Main Content */}

      <div className={cn(

        "flex-1 flex flex-col overflow-hidden ms-0 md:ms-[calc(var(--sidebar-offset,5.64rem)+0.75rem)] me-0 transition-[margin] duration-300 ease-in-out"

      )}>

        {/* Header - مدمج فيه زر المنيو وتبديل الأوضاع بدون تداخل */}

        <POSHeader

          onCartClick={showCurrentCart}

          cartItemsCount={cartItemsCount}

          showCartButton={false}

          activeMode={activeMode}

          onModeChange={setActiveMode}

          hideMaintenance={hideMaintenanceSection || Boolean(tableDraft)}

          onMenuClick={usesBottomNav ? undefined : () => setSidebarOpen(true)}
          showRestaurantToggle={isRestaurantStore}
          restaurantTab={restaurantTab}
          onRestaurantTabChange={(tab) => {
            if (tableSavingRef.current) return;
            leaveTableOrder();
            setRestaurantTab(tab);
          }}
          restaurantIncomingCount={restaurantIncomingCount}

        />



        {/* Content Area */}

        {isRestaurantStore && restaurantTab === 'tables' ? (
          <RestaurantTablesPanel onPayInPos={() => { leaveTableOrder(); setRestaurantTab('sale'); }} onOpenOrderInPos={openTableOrderInPos} />
        ) : (
        <div className="flex-1 flex overflow-hidden">

          {/* Products/Maintenance Area */}

          <div data-tour="product-grid" className={cn(

            "flex-1 flex flex-col h-full overflow-hidden",

            !isMobile && "md:border-e md:border-border"

          )}>

            {tableDraft && <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-primary/5 px-3 py-1.5">
              <span className="min-w-0 break-words text-sm font-semibold">{tableTx('طلب الطاولة', 'Table order')}: {tableDraft.tableName}</span>
              <Button variant="ghost" className="min-h-11 shrink-0 gap-1 px-2" disabled={tableSaving} onClick={() => {
                leaveTableOrder();
                setRestaurantTab('tables');
              }}>
                <ArrowLeft className={cn('size-4', isRTL && 'rotate-180')} aria-hidden />
                {tableTx('الطاولات', 'Tables')}
              </Button>
            </div>}
            <ProductGrid
              key={tableDraft ? tableDraftKey : 'normal-sale'}

              isLoading={isLoadingProducts && !tableFallbackProducts.length}

              products={tableFallbackProducts.length ? tableFallbackProducts : tableProducts}

              categories={categories}

              searchQuery={searchQuery}

              selectedCategory={selectedCategory}

              onSearchChange={handleSearchChange}

              onCategoryChange={setSelectedCategory}

              onProductClick={(product, qty) => tableDraft ? addTableProduct(product, qty || 1) : addToCart(product, 'piece', qty || 1)}

              onAddToCart={(product, qty) => tableDraft ? addTableProduct(product, qty || 1) : addToCart(product, 'piece', qty || 1)}

              onBarcodeScan={handleBarcodeScan}

              selectedCurrency={catalogCurrency} // لا يتغير إطلاقاً عند تبديل عملة السلة

            />

          </div>



          {/* Cart Panel - Desktop Only (not tablet) */}

          {!isMobile && (

            <div className={cn(

              "w-80 lg:w-96 flex-shrink-0 p-2 md:p-3 flex flex-col h-full",

              "pe-0"

            )} data-tour="cart-panel">

              {tableCart ? <TableOrderCart {...tableCart} /> : <CartPanel

                cart={cart}

                currencies={currencies}

                selectedCurrency={cartCurrency}

                discount={discount}

                customerName={customerName}

                onUpdateQuantity={updateQuantity}

                onRemoveItem={removeItem}

                onClearCart={clearCart}

                onCurrencyChange={(newCurr) => {

                  // يغير عملة السلة والقبض فقط دون المساس بأسعار الكتالوج المعروضة

                  setCartCurrency(newCurr);

                }}

                onDiscountChange={setDiscount}

                onCustomerNameChange={setCustomerName}

                onToggleUnit={toggleCartItemUnit}

                onUpdateItemPrice={updateItemPrice}

                heldCarts={heldCarts}

                activeCartId={activeCartId}

                onSwitchCart={handleSwitchCart}

                onAddNewCart={handleAddNewCart}

                onRemoveCart={handleRemoveCart}

                lastAddedItemId={lastAddedItemId}

                isMaintenanceEnabled={!hideMaintenanceSection && Boolean(getVisibleSections(getCurrentStoreType())?.maintenance)}

                isMobile={false}

              />}

            </div>

          )}

        </div>
        )}

      </div>



      {/* Cart Sheet - Mobile */}

      {isMobile && (

        <Sheet open={!tableDraft && cartOpen} onOpenChange={handleSetCartOpen}>

          <SheetContent side="bottom" className="h-[90dvh] max-h-[calc(100dvh-var(--app-safe-top,0px))] p-0 [&>button]:hidden bg-transparent border-none">

            <CartPanel

              cart={cart}

              currencies={currencies}

              selectedCurrency={cartCurrency}

              discount={discount}

              customerName={customerName}

              onUpdateQuantity={updateQuantity}

              onRemoveItem={removeItem}

              onClearCart={clearCart}

              onCurrencyChange={(newCurr) => {

                // يغير عملة السلة والقبض فقط دون المساس بأسعار الكتالوج المعروضة

                setCartCurrency(newCurr);

              }}

              onDiscountChange={setDiscount}

              onCustomerNameChange={setCustomerName}

              onToggleUnit={toggleCartItemUnit}

              onUpdateItemPrice={updateItemPrice}

              heldCarts={heldCarts}

              activeCartId={activeCartId}

              onSwitchCart={handleSwitchCart}

              onAddNewCart={handleAddNewCart}

              onRemoveCart={handleRemoveCart}

              lastAddedItemId={lastAddedItemId}

              isMaintenanceEnabled={!hideMaintenanceSection && Boolean(getVisibleSections(getCurrentStoreType())?.maintenance)}

              onClose={() => handleSetCartOpen(false)}

              isMobile

            />

          </SheetContent>

        </Sheet>

      )}



      {isMobile && tableCart && (
        <Sheet open={tableCartOpen} onOpenChange={(open) => { if (!tableSavingRef.current) setTableCartOpen(open); }}>
          <SheetContent side="bottom" className="h-[90dvh] p-0 [&>button]:hidden">
            <SheetTitle className="sr-only">{tableTx('سلة طلب الطاولة', 'Table order cart')}: {tableCart.tableName}</SheetTitle>
            <SheetDescription className="sr-only">{tableTx('تثبيت الطلب من دون قبض أو طباعة', 'Confirm without taking payment or printing')}</SheetDescription>
            <TableOrderCart {...tableCart} onClose={() => setTableCartOpen(false)} />
          </SheetContent>
        </Sheet>
      )}

      {/* Scanned Product Dialog */}

      <ScannedProductDialog

        product={scannedProduct}

        isOpen={showScannedDialog}

        onClose={() => {

          setShowScannedDialog(false);

          setScannedProduct(null);

        }}

        onAddToCart={handleAddScannedProduct}

        onLoan={getCurrentStoreType() === 'bookstore' ? handleLoanProduct : undefined}

      />



      {/* Loan Quick Dialog for bookstore mode */}

      {loanProduct && (

        <LoanQuickDialog

          isOpen={showLoanDialog}

          onClose={() => {

            setShowLoanDialog(false);

            setLoanProduct(null);

          }}

          productId={loanProduct.id}

          productName={loanProduct.name}

          onLoanComplete={() => {

            loadData(0, true);

            setLoanProduct(null);

          }}

        />

      )}



      {/* Variant Picker Dialog */}

      <VariantPickerDialog

        isOpen={showVariantPicker}

        onClose={() => {

          setShowVariantPicker(false);

          setVariantMatches([]);

        }}

        products={variantMatches}

        onSelect={(product) => {

          addToCart(product, 'piece');

          setShowVariantPicker(false);

          setVariantMatches([]);

        }}

      />



      {/* Floating Cart Button - Mobile & Tablet */}
      {/* Owner video 2026-12-08: a tap on the button's left half opened the product under it. The global press rule
          (index.css `button.bg-gradient-primary:active { transform: scale(0.98) }`) replaced the centring transform
          (-translate-x-1/2), so the button jumped half its width to the side under the finger and the release landed on
          the product. It is now centred without a transform (inset-x-0 mx-auto), and ::before adds a 12px touch margin. */}

      {(tableDraft ? isMobile : isMobile || isTablet) && !(isRestaurantStore && restaurantTab === 'tables') && (cartItemsCount > 0 || Boolean(tableDraft)) && (

        <Button

          data-tour="cart-fab"

          aria-label={t('pos.cart')}

          onClick={showCurrentCart}

          className="fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom)+var(--bottom-nav-offset,0px))] inset-x-0 mx-auto z-40 

                     w-16 h-16 rounded-full 

                     bg-gradient-primary text-primary-foreground

                     shadow-lg shadow-primary/35 border border-primary/20

                     flex items-center justify-center

                     hover:scale-105 active:scale-[0.97]

                     focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring

                     transition-[transform,box-shadow,opacity] duration-150

                     before:content-[''] before:absolute before:-inset-[12px]"

          size="icon"

        >

          <ShoppingCart className="w-7 h-7" />

          {cartItemsCount > 0 && (

            <span

              dir="ltr"

              className="absolute -top-1 -end-1 

                           w-6 h-6 rounded-full 

                           bg-destructive text-destructive-foreground 

                           text-sm font-bold tabular-nums

                           flex items-center justify-center

                           border-2 border-background

                           animate-pulse">

              {cartItemsCount}

            </span>

          )}

        </Button>

      )}

    </div>



  );

}