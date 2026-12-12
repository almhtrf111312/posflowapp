import { round8 } from '../money-engine';
import type { Database } from '@/integrations/supabase/types';
import { isLocalDataMode, raceNetwork, NETWORK_TIMED_OUT } from '@/hooks/use-network-status';
// Cloud Products Store - Supabase-backed products management
import {
  fetchFromSupabase,
  fetchIncrementalFromSupabase,
  insertToSupabase,
  updateInSupabase,
  deleteFromSupabase,
  getCurrentUserId
} from '../supabase-store';
import { emitEvent, EVENTS } from '../events';
import { minStockLevelValue } from '../product-units';
import { isGuestDemoMode } from '../demo-data';
import { triggerAutoBackup } from '../local-auto-backup';
import { supabase } from '@/integrations/supabase/client';
import type { PostgrestSingleResponse } from '@supabase/supabase-js';
import { splitStockUpdate, type StockChange } from '../stock-adjust';
import { splitPriceUpdate } from '../atomic-fields';
import { restaurantFeeId, normalizeItemKind, type ItemKind } from '../restaurant-items';
const sb = supabase;
import {
  saveProductsToIDB,
  loadProductsFromIDB,
  getProductByBarcodeIDB,
  deleteProductFromIDB,
  updateProductInIDB,
  getPendingStockDeductions,
  savePendingStockDeduction,
  removePendingStockDeduction,
} from '../indexeddb-cache';

export interface CloudProduct {
  id: string;
  user_id: string;
  name: string;
  barcode: string | null;
  barcode2: string | null;  // باركود ثاني
  barcode3: string | null;  // باركود ثالث
  variant_label: string | null;  // وصف المتغير
  category: string | null;
  description: string | null;
  image_url: string | null;
  cost_price: number;
  sale_price: number;
  quantity: number;
  min_stock_level: number;
  unit: string | null;
  expiry_date: string | null;
  supplier: string | null;
  location: string | null;
  notes: string | null;
  custom_fields: Record<string, unknown> | null;
  archived: boolean;
  created_at: string;
  updated_at: string;
  // Optional unit-tracking columns (added in later migrations; may be missing on legacy rows)
  labor_cost?: number | null;
  bulk_unit?: string | null;
  small_unit?: string | null;
  conversion_factor?: number | null;
  bulk_cost_price?: number | null;
  bulk_sale_price?: number | null;
  track_by_unit?: 'piece' | 'bulk' | null;
  /** Restaurant item kind (migration 20261210100000): product | dish | ingredient; null = as before. */
  item_kind?: string | null;
}

// Legacy Product interface for backwards compatibility
export interface Product {
  id: string;
  name: string;
  barcode: string;
  barcode2?: string;  // باركود ثاني
  barcode3?: string;  // باركود ثالث
  variantLabel?: string;  // وصف المتغير
  category: string;
  costPrice: number;
  salePrice: number;
  laborCost?: number;  // تكلفة العمالة (وضع ورشة الصيانة)
  quantity: number;
  minStockLevel?: number;
  status: 'in_stock' | 'low_stock' | 'out_of_stock';
  expiryDate?: string;
  image?: string;
  serialNumber?: string;
  /** رقم IMEI للهواتف (يُخزَّن داخل custom_fields) */
  imei?: string;
  batchNumber?: string;
  warranty?: string;
  wholesalePrice?: number;
  size?: string;
  color?: string;
  weight?: string;
  fabricType?: string;
  tableNumber?: string;
  orderNotes?: string;
  author?: string;
  publisher?: string;
  customFields?: Record<string, string | number>;
  // Unit settings for multi-unit support
  bulkUnit?: string;
  smallUnit?: string;
  conversionFactor?: number;
  bulkCostPrice?: number;
  bulkSalePrice?: number;
  trackByUnit?: 'piece' | 'bulk';
  /** Restaurant item kind (docs/HANDOFF.md R-2): product = counted, dish = not counted, ingredient = counted, never sold. */
  itemKind?: ItemKind;
  archived?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

// Transform cloud product to legacy format
function toProduct(cloud: CloudProduct): Product {
  const customFields = cloud.custom_fields as Record<string, string | number> | undefined;

  return {
    id: cloud.id,
    name: cloud.name,
    barcode: cloud.barcode || '',
    barcode2: cloud.barcode2 || undefined,
    barcode3: cloud.barcode3 || undefined,
    variantLabel: cloud.variant_label || undefined,
    category: cloud.category || '',
    costPrice: Number(cloud.cost_price) || 0,
    salePrice: Number(cloud.sale_price) || 0,
    quantity: cloud.quantity || 0,
    minStockLevel: minStockLevelValue(cloud.min_stock_level, 5),
    status: getStatus(cloud.quantity, minStockLevelValue(cloud.min_stock_level, 5)),
    expiryDate: cloud.expiry_date || undefined,
    image: cloud.image_url || undefined,
    // Extract static fields from custom_fields
    serialNumber: customFields?.serialNumber as string | undefined,
    imei: customFields?.imei as string | undefined,
    batchNumber: customFields?.batchNumber as string | undefined,
    warranty: customFields?.warranty as string | undefined,
    wholesalePrice: customFields?.wholesalePrice ? Number(customFields.wholesalePrice) : undefined,
    size: customFields?.size as string | undefined,
    color: customFields?.color as string | undefined,
    weight: customFields?.weight as string | undefined,
    fabricType: customFields?.fabricType as string | undefined,
    tableNumber: customFields?.tableNumber as string | undefined,
    orderNotes: customFields?.orderNotes as string | undefined,
    author: customFields?.author as string | undefined,
    publisher: customFields?.publisher as string | undefined,
    // Remove static fields from displayed customFields to avoid duplication/clutter
    customFields: customFields ? Object.fromEntries(
      Object.entries(customFields).filter(([key]) =>
        !['serialNumber', 'imei', 'batchNumber', 'warranty', 'wholesalePrice', 'size', 'color', 'weight', 'fabricType', 'tableNumber', 'orderNotes', 'author', 'publisher'].includes(key)
      )
    ) : undefined,
    // Unit settings
    laborCost: Number(cloud.labor_cost ?? cloud.labor_cost) || 0,
    bulkUnit: cloud.bulk_unit || cloud.bulk_unit || 'كرتونة',
    smallUnit: cloud.small_unit || cloud.small_unit || 'قطعة',
    conversionFactor: cloud.conversion_factor || cloud.conversion_factor || 1,
    bulkCostPrice: Number(cloud.bulk_cost_price ?? cloud.bulk_cost_price) || 0,
    bulkSalePrice: Number(cloud.bulk_sale_price ?? cloud.bulk_sale_price) || 0,
    trackByUnit: cloud.track_by_unit || cloud.track_by_unit || 'piece',
    itemKind: normalizeItemKind(cloud.item_kind),
    createdAt: cloud.created_at || undefined,
    updatedAt: cloud.updated_at || undefined,
    archived: cloud.archived === true,
  };
}

/**
 * تطهير بيانات المنتج لعرض الكاشير في الذاكرة دون كتابة أصفار في التخزين الدائم
 * يمنع كشف أسعار التكلفة في واجهة المستخدم وأدوات فحص المتصفح
 */
export const sanitizeProductForCashier = (product: Product): Product => {
  const { costPrice, bulkCostPrice, ...sanitized } = product;
  return sanitized as Product;
};

export const sanitizeProductsForCashier = (products: Product[]): Product[] => {
  return products.map(sanitizeProductForCashier);
};

// Transform legacy product to cloud format
function toCloudProduct(product: Omit<Product, 'id' | 'status'>): Record<string, unknown> {
  // Merge static fields into custom_fields
  const mergedCustomFields = {
    ...(product.customFields || {}),
    ...(product.serialNumber ? { serialNumber: product.serialNumber } : {}),
    ...(product.imei ? { imei: product.imei } : {}),
    ...(product.batchNumber ? { batchNumber: product.batchNumber } : {}),
    ...(product.warranty ? { warranty: product.warranty } : {}),
    ...(product.wholesalePrice ? { wholesalePrice: product.wholesalePrice } : {}),
    ...(product.size ? { size: product.size } : {}),
    ...(product.color ? { color: product.color } : {}),
    ...(product.weight ? { weight: product.weight } : {}),
    ...(product.fabricType ? { fabricType: product.fabricType } : {}),
    ...(product.tableNumber ? { tableNumber: product.tableNumber } : {}),
    ...(product.orderNotes ? { orderNotes: product.orderNotes } : {}),
    ...(product.author ? { author: product.author } : {}),
    ...(product.publisher ? { publisher: product.publisher } : {}),
  };

  return {
    name: product.name,
    barcode: product.barcode || null,
    barcode2: product.barcode2 || null,
    barcode3: product.barcode3 || null,
    variant_label: product.variantLabel || null,
    category: product.category || null,
    cost_price: product.costPrice || 0,
    sale_price: product.salePrice || 0,
    quantity: product.quantity || 0,
    min_stock_level: minStockLevelValue(product.minStockLevel, 1), // empty -> 1, 0 -> 1 (owner 2026-12-10)
    expiry_date: product.expiryDate || null,
    image_url: product.image || null,
    custom_fields: Object.keys(mergedCustomFields).length > 0 ? mergedCustomFields : null,
    archived: product.archived ?? false,
    // Labor cost (workshop mode)
    labor_cost: product.laborCost || 0,
    // Unit settings
    bulk_unit: product.bulkUnit || 'كرتونة',
    small_unit: product.smallUnit || 'قطعة',
    conversion_factor: product.conversionFactor || 1,
    bulk_cost_price: product.bulkCostPrice || 0,
    bulk_sale_price: product.bulkSalePrice || 0,
    track_by_unit: product.trackByUnit || 'piece',
    // sent only when set (restaurant items): a store that never sets a kind never writes the column
    ...(product.itemKind ? { item_kind: product.itemKind } : {}),
  };
}

// Status helper
export const getStatus = (quantity: number, minStockLevel?: number): 'in_stock' | 'low_stock' | 'out_of_stock' => {
  if (quantity === 0) return 'out_of_stock';
  const threshold = minStockLevel ?? 5;
  if (quantity <= threshold) return 'low_stock';
  return 'in_stock';
};

// Helper to check if a product is marked as archived or deleted across various schemas
export const isProductArchivedOrDeleted = (p: { archived?: unknown; is_archived?: unknown; is_deleted?: unknown } | null | undefined): boolean => {
  if (!p || typeof p !== 'object') return false;
  return p.archived === true || p.is_archived === true || p.is_deleted === true;
};

// Cache for products
let productsCache: Product[] | null = null;
let fetchPromise: Promise<Product[]> | null = null;
let cacheTimestamp = 0;
const CACHE_TTL = 300000; // 5 minutes — كافٍ لمنع إعادة الطلب السحابي في كل 10 ثوانٍ

// Local storage key for offline fallback (legacy, kept as secondary fallback)
const LOCAL_PRODUCTS_CACHE_KEY = 'posflow_products_cache';
const LAST_SYNC_TIMESTAMP_KEY = 'posflow_products_last_sync';

// Save products to IndexedDB + localStorage as backup
const saveToLocalCache = (products: Product[]) => {
  // Primary: IndexedDB
  saveProductsToIDB(products).catch(e => console.warn('[ProductsCloud] IDB save failed:', e));
  // Secondary: localStorage
  try {
    localStorage.setItem(LOCAL_PRODUCTS_CACHE_KEY, JSON.stringify({
      products,
      timestamp: Date.now()
    }));
  } catch (e) {
    console.warn('[ProductsCloud] localStorage save failed:', e);
  }
};

// Load products from IndexedDB first, then localStorage fallback (strictly excludes archived/deleted, never expires offline)
export const loadFromLocalCache = async (): Promise<Product[] | null> => {
  // Try IndexedDB first (faster, larger capacity)
  try {
    const idbResult = await loadProductsFromIDB<Product>();
    if (idbResult && idbResult.products && idbResult.products.length > 0) {
      const activeProducts = idbResult.products.filter(p => !isProductArchivedOrDeleted(p));
      console.log('[ProductsCloud] ✅ Serving from IndexedDB cache (' + activeProducts.length + ' products)');
      return activeProducts;
    }
  } catch (e) {
    console.warn('[ProductsCloud] IDB load failed:', e);
  }

  // Fallback: localStorage
  try {
    const cached = localStorage.getItem(LOCAL_PRODUCTS_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      const products = parsed.products;
      if (Array.isArray(products) && products.length > 0) {
        const activeProducts = (products as Product[]).filter(p => !isProductArchivedOrDeleted(p));
        console.log('[ProductsCloud] Serving from localStorage fallback (' + activeProducts.length + ' products)');
        return activeProducts;
      }
    }
  } catch (e) {
    console.warn('[ProductsCloud] localStorage load failed:', e);
  }
  return null;
};

// Fetch products in chunks of 100 to prevent network stalls and gateway timeouts
async function fetchProductsInChunks(): Promise<CloudProduct[]> {
  const CHUNK_SIZE = 100;
  let from = 0;
  const allProducts: CloudProduct[] = [];
  const { withTimeout } = await import('../supabase-store');

  while (true) {
    const query = sb
      .from('products')
      .select('*')
      .or('archived.is.null,archived.eq.false')
      .order('created_at', { ascending: false })
      .range(from, from + CHUNK_SIZE - 1);


    const res = await withTimeout(
      Promise.resolve(query),
      4000,
      { data: null, error: new Error('Timeout fetching products chunk') } as unknown as PostgrestSingleResponse<never[]>
    );
    const data = res?.data;
    const error = res?.error;

    if (error || !data || data.length === 0) {
      break;
    }

    allProducts.push(...(data as CloudProduct[]));

    if (data.length < CHUNK_SIZE) {
      break;
    }

    from += CHUNK_SIZE;
  }

  return allProducts;
}

const recentlyConfirmedDeductions = new Set<string>();

const applyPendingDeductionsToCloudProducts = async (products: Product[]): Promise<Product[]> => {
  const pending = await getPendingStockDeductions();
  const validPending = pending.filter(p => !recentlyConfirmedDeductions.has(p.operationId));
  if (validPending.length === 0) return products;

  const totals = new Map<string, number>();
  for (const operation of validPending) {
    if (operation.warehouseId) continue;
    for (const item of operation.items) {
      totals.set(item.productId, round8((totals.get(item.productId) || 0) + item.quantity));
    }
  }

  return products.map(product => {
    const deduction = totals.get(product.id) || 0;
    if (deduction === 0) return product;
    const quantity = Math.max(0, round8(product.quantity - deduction));
    return { ...product, quantity, status: getStatus(quantity, product.minStockLevel) };
  });
};

/**
 * تحميل فوري للمنتجات من الكاش المحلي (الذاكرة أولاً ثم IndexedDB ثم localStorage)
 * يستبعد أي منتج مؤرشف ويعيد البيانات فوراً (<0.5 ثانية) دون انتظار الشبكة
 */
export const loadProductsCloud = async (): Promise<Product[]> => {
  if (fetchPromise) return fetchPromise;
  fetchPromise = loadProductsCloudInternal().finally(() => { fetchPromise = null; });
  return fetchPromise;
};

export const loadProductsLocalFirst = async (): Promise<Product[]> => {
  // 1. فحص كاش الذاكرة أولاً
  if (productsCache && productsCache.length > 0) {
    const activeCache = productsCache.filter(p => !isProductArchivedOrDeleted(p));
    productsCache = activeCache;
    return activeCache;
  }

  // 2. فحص الكاش المحلي المسبق (IndexedDB ثم localStorage)
  const localProducts = await loadFromLocalCache();
  if (productsCache && productsCache.length > 0) {
    return productsCache.filter(p => !isProductArchivedOrDeleted(p));
  }
  if (localProducts && localProducts.length > 0) {
    const activeLocal = localProducts.filter(p => !isProductArchivedOrDeleted(p));
    productsCache = activeLocal;
    return activeLocal;
  }

  // 3. إذا كان الكاش فارغاً تماماً لأول مرة، التحميل من السحابة
  return loadProductsCloud();
};

/**
 * حذف فوري لمنتج من جميع طبقات الكاش المحلي (الذاكرة، localStorage، و IndexedDB)
 * مع إطلاق حدث التحديث فوراً
 */
export const removeProductFromLocalCache = (id: string): void => {
  // 1. مصفوفة الذاكرة
  if (productsCache) {
    productsCache = productsCache.filter(p => p.id !== id);
  }

  // 2. localStorage
  try {
    const cached = localStorage.getItem(LOCAL_PRODUCTS_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed && Array.isArray(parsed.products)) {
        parsed.products = parsed.products.filter((p: Product) => p.id !== id);
        parsed.timestamp = Date.now();
        localStorage.setItem(LOCAL_PRODUCTS_CACHE_KEY, JSON.stringify(parsed));
      }
    }
  } catch (e) {
    console.warn('[ProductsCloud] Failed to remove product from localStorage:', e);
  }

  // 3. IndexedDB
  deleteProductFromIDB(id).catch(e => console.warn('[ProductsCloud] Failed to delete from IDB:', e));

  // 4. إطلاق حدث التحديث فوراً
  emitEvent(EVENTS.PRODUCTS_UPDATED, null);
};

/**
 * تحديث كمية منتج محلياً في الكاش فور الاسترداد أو البيع لضمان التزامن اللحظي
 */
export const updateProductQuantityInCache = (productId: string, deltaQuantity: number): Product | null => {
  if (!productsCache) return null;
  const index = productsCache.findIndex(p => p.id === productId);
  if (index === -1) return null;

  const current = productsCache[index];
  const newQty = Math.max(0, (current.quantity || 0) + deltaQuantity);
  const updated: Product = {
    ...current,
    quantity: newQty,
    status: getStatus(newQty, current.minStockLevel)
  };

  productsCache[index] = updated;
  cacheTimestamp = Date.now();
  saveToLocalCache(productsCache);
  updateProductInIDB(productId, { quantity: newQty, status: updated.status }).catch(() => {});
  emitEvent(EVENTS.PRODUCTS_UPDATED, null);
  return updated;
};

/**
 * تحديث كميات عدة منتجات محلياً دفعة واحدة في الكاش فور الاسترداد أو البيع
 */
export const updateProductsQuantitiesInCache = (
  items: { productId: string; deltaQuantity: number }[]
): void => {
  if (!productsCache || items.length === 0) return;
  let modified = false;

  for (const item of items) {
    const index = productsCache.findIndex(p => p.id === item.productId);
    if (index !== -1) {
      const current = productsCache[index];
      const newQty = Math.max(0, (current.quantity || 0) + item.deltaQuantity);
      const updatedStatus = getStatus(newQty, current.minStockLevel);
      productsCache[index] = {
        ...current,
        quantity: newQty,
        status: updatedStatus
      };
      updateProductInIDB(item.productId, { quantity: newQty, status: updatedStatus }).catch(() => {});
      modified = true;
    }
  }

  if (modified) {
    cacheTimestamp = Date.now();
    saveToLocalCache(productsCache);
    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
  }
};

// Load products from cloud with incremental sync (delta sync)
const loadProductsCloudInternal = async (): Promise<Product[]> => {
  if (isGuestDemoMode()) {
    if (!productsCache) {
      const local = await loadFromLocalCache();
      if (local && local.length > 0) {
        productsCache = local;
      }
    }
    return (productsCache || []).filter(p => !isProductArchivedOrDeleted(p));
  }
  const userId = getCurrentUserId();

  // 1. Pre-populate memory cache from local IndexedDB immediately if not yet in memory
  if (!productsCache) {
    const local = await loadFromLocalCache();
    if (local && local.length > 0) {
      productsCache = local;
      cacheTimestamp = Date.now();
    }
  }

  // If no user, serve local cache immediately (0ms)
  if (!userId) {
    return (productsCache || []).filter(p => !p.archived);
  }

  // 2. Fast check if offline or dead connection
  const isOnline = typeof navigator !== 'undefined' ? !isLocalDataMode() : true;

  if (!isOnline) {
    const localProducts = await loadFromLocalCache();
    if (localProducts && localProducts.length > 0) {
      productsCache = localProducts.filter(p => !p.archived);
      cacheTimestamp = Date.now();
      console.log('[ProductsCloud] 📴 Offline - serving', productsCache.length, 'products from local cache');
      return productsCache;
    }
    console.log('[ProductsCloud] 📴 Offline - serving', productsCache?.length || 0, 'products from local cache');
    return (productsCache || []).filter(p => !p.archived);
  }

  // 3. Memory cache TTL check (short 10s TTL)
  if (productsCache && productsCache.length > 0 && Date.now() - cacheTimestamp < CACHE_TTL) {
    return productsCache.filter(p => !isProductArchivedOrDeleted(p));
  }

  try {
    const lastSync = localStorage.getItem(LAST_SYNC_TIMESTAMP_KEY);

    if (lastSync && productsCache && productsCache.length > 0) {
      // ✅ Incremental sync: fetch ONLY updated products since last sync
      const updatedProducts = await fetchIncrementalFromSupabase<CloudProduct>('products', lastSync, {
        column: 'updated_at',
        ascending: false
      });

      if (updatedProducts.length > 0) {
        console.log('[ProductsCloud] 🔄 Delta sync:', updatedProducts.length, 'updated products');
        const archivedIds = new Set(
          updatedProducts.filter(p => isProductArchivedOrDeleted(p)).map(p => p.id)
        );
        const activeCloudProducts = updatedProducts.filter(p => !isProductArchivedOrDeleted(p));
        const updatedWithPending = await applyPendingDeductionsToCloudProducts(activeCloudProducts.map(toProduct));
        const updatedMap = new Map(updatedWithPending.map(p => [p.id, p]));

        // Merge: drop archived, replace existing, add new
        productsCache = productsCache
          .filter(p => !archivedIds.has(p.id) && !isProductArchivedOrDeleted(p))
          .map(p => updatedMap.get(p.id) || p);

        const existingIds = new Set(productsCache.map(p => p.id));
        for (const product of updatedWithPending) {
          if (!existingIds.has(product.id)) {
            productsCache.unshift(product);
          }
        }
        saveToLocalCache(productsCache);

        // حذف المنتجات المؤرشفة أو المحذوفة من IndexedDB فوراً
        if (archivedIds.size > 0) {
          await Promise.all(Array.from(archivedIds).map(id => deleteProductFromIDB(id)));
        }
      } else {
        console.log('[ProductsCloud] ✅ No changes since last sync');
      }
    } else {
      // Full sync: طلب واحد مباشر بدون pagination تسلسلية (كان كل chunk يضيف 4 ثوانٍ)
      console.log('[ProductsCloud] 📥 Full sync...');
      const cloudProducts = await fetchFromSupabase<CloudProduct>('products', {
        column: 'created_at',
        ascending: false,
      });

      if (cloudProducts.length === 0) {
        if (productsCache && productsCache.length > 0) {
          console.log('[ProductsCloud] ⚠️ Cloud returned empty, keeping local cache');
          return productsCache;
        }
        const localProducts = await loadFromLocalCache();
        if (localProducts && localProducts.length > 0) {
          console.log('[ProductsCloud] ⚠️ Cloud returned empty, using local cache');
          productsCache = localProducts.filter(p => !isProductArchivedOrDeleted(p));
          cacheTimestamp = Date.now();
          return productsCache;
        }
      } else {
        const activeCloudProducts = cloudProducts.filter(p => !isProductArchivedOrDeleted(p));
        productsCache = await applyPendingDeductionsToCloudProducts(activeCloudProducts.map(toProduct));

        // تنظيف وحذف فوري من IndexedDB لأي منتج محذوف أو مؤرشف أو غير موجود بالسحابة
        try {
          const cloudIds = new Set(activeCloudProducts.map(p => p.id));
          const idbResult = await loadProductsFromIDB<{ id: string }>();
          if (idbResult && idbResult.products && idbResult.products.length > 0) {
            const staleIds = idbResult.products
              .map(p => p.id)
              .filter(id => !cloudIds.has(id));
            if (staleIds.length > 0) {
              console.log('[ProductsCloud] 🧹 Full sync: purging', staleIds.length, 'stale IDB products:', staleIds);
              await Promise.all(staleIds.map(id => deleteProductFromIDB(id)));
            }
          }
        } catch (e) {
          console.warn('[ProductsCloud] Stale IDB purge failed in full sync:', e);
        }
      }
    }

    productsCache = (productsCache || []).filter(p => !isProductArchivedOrDeleted(p));
    cacheTimestamp = Date.now();

    // Update last sync timestamp
    localStorage.setItem(LAST_SYNC_TIMESTAMP_KEY, new Date().toISOString());

    // Save to local cache (IndexedDB + localStorage)
    if (productsCache && productsCache.length > 0) {
      saveToLocalCache(productsCache);
    }

    return productsCache || [];
  } catch (error) {
    console.error('[ProductsCloud] Cloud fetch failed, serving local cache:', error);

    if (productsCache && productsCache.length > 0) {
      return productsCache.filter(p => !isProductArchivedOrDeleted(p));
    }

    const localProducts = await loadFromLocalCache();
    if (localProducts && localProducts.length > 0) {
      return localProducts.filter(p => !isProductArchivedOrDeleted(p));
    }

    return [];
  }
};

// Invalidate memory cache only — keep IndexedDB/localStorage for instant offline-first loads
export const invalidateProductsCache = () => {
  productsCache = null;
  cacheTimestamp = 0;
  // ❌ لا نمسح IndexedDB/localStorage هنا — نريد المنتجات تظهر فوراً عند فتح التطبيق
};

// Apply a sale immediately to the same IndexedDB/local cache rendered by POS.
// The backend later confirms the operation atomically; this is visual/local
// state only and is never used to perform another cloud deduction.
// A second sale or rollback must read the result of the previous cache mutation.
let stockTail: Promise<void> = Promise.resolve();
function serializeStock<T>(action: () => Promise<T>): Promise<T> {
  const result = stockTail.then(action);
  stockTail = result.then(() => undefined, () => undefined);
  return result;
}

export const deductProductsLocalCache = (...args: Parameters<typeof deductOnce>) =>
  serializeStock(() => deductOnce(...args));

const deductOnce = async (
  items: { productId: string; quantity: number }[],
  operationId: string,
  warehouseId?: string,
): Promise<{ success: boolean; insufficientItems: Array<{ productId: string; productName: string; requested: number; available: number }> }> => {
  if (!operationId) throw new Error('Missing local stock operation id');
  if (recentlyConfirmedDeductions.has(operationId) ||
      (await getPendingStockDeductions()).some(p => p.operationId === operationId)) {
    return { success: true, insufficientItems: [] };
  }
  const products = productsCache || await loadFromLocalCache() || [];
  const requestedByProduct = new Map<string, number>();
  for (const item of items) {
    const quantity = Math.round(Number(item.quantity) * 1000) / 1000;
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return {
        success: false,
        insufficientItems: [{ productId: item.productId, productName: item.productId, requested: item.quantity, available: 0 }],
      };
    }
    requestedByProduct.set(item.productId, round8((requestedByProduct.get(item.productId) || 0) + quantity));
  }


  const insufficientItems: Array<{ productId: string; productName: string; requested: number; available: number }> = [];
  if (warehouseId) {
    const { adjustWarehouseStockLocalCache } = await import('./warehouses-cloud');
    const adjustment = adjustWarehouseStockLocalCache(
      warehouseId,
      Array.from(requestedByProduct, ([productId, quantity]) => ({ productId, quantity })),
      'deduct',
    );
    if (!adjustment.success) {
      return {
        success: false,
        insufficientItems: adjustment.insufficientItems.map(item => ({
          ...item,
          productName: products.find(product => product.id === item.productId)?.name || item.productId,
        })),
      };
    }
  }
  for (const [productId, requested] of requestedByProduct) {
    if (warehouseId) continue;
    const product = products.find(candidate => candidate.id === productId);
    const available = product?.quantity || 0;
    if (!product || requested <= 0 || available < requested) {
      insufficientItems.push({
        productId,
        productName: product?.name || productId,
        requested,
        available,
      });
    }
  }

  if (insufficientItems.length > 0) return { success: false, insufficientItems };

  // False means another writer already journaled this operation. Storage errors throw.
  const undoWarehouse = async () => {
    if (!warehouseId) return;
    const { adjustWarehouseStockLocalCache } = await import('./warehouses-cloud');
    adjustWarehouseStockLocalCache(warehouseId, Array.from(requestedByProduct,
      ([productId, quantity]) => ({ productId, quantity })), 'restore');
  };
  let persisted: boolean;
  try {
    persisted = await savePendingStockDeduction({
      operationId, warehouseId,
      items: Array.from(requestedByProduct, ([productId, quantity]) => ({ productId, quantity })),
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    await undoWarehouse();
    throw error;
  }
  if (!persisted) {
    await undoWarehouse();
    return { success: true, insufficientItems: [] };
  }
  if (warehouseId) {
    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    return { success: true, insufficientItems: [] };
  }

  productsCache = products.map(product => {
    const requested = requestedByProduct.get(product.id);
    if (!requested) return product;
    const quantity = round8(product.quantity - requested);
    return { ...product, quantity, status: getStatus(quantity, product.minStockLevel) };
  });
  cacheTimestamp = Date.now();
  saveToLocalCache(productsCache);
  emitEvent(EVENTS.PRODUCTS_UPDATED, productsCache);
  return { success: true, insufficientItems: [] };
};

export const confirmPendingStockDeduction = (operationId: string) => serializeStock(async () => {
  recentlyConfirmedDeductions.add(operationId);
  await removePendingStockDeduction(operationId);
});

export const rollbackPendingStockDeduction = (operationId: string) =>
  serializeStock(() => rollbackOnce(operationId));

const rollbackOnce = async (operationId: string): Promise<boolean> => {
  if (recentlyConfirmedDeductions.has(operationId)) return false;
  const pending = (await getPendingStockDeductions()).find(item => item.operationId === operationId);
  if (!pending) return false;

  if (pending.warehouseId) {
    const { adjustWarehouseStockLocalCache } = await import('./warehouses-cloud');
    adjustWarehouseStockLocalCache(pending.warehouseId, pending.items, 'restore');
    recentlyConfirmedDeductions.add(operationId);
    await removePendingStockDeduction(operationId);
    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    return true;
  }

  const products = productsCache || await loadFromLocalCache() || [];
  const restoredByProduct = new Map(pending.items.map(item => [item.productId, item.quantity]));
  productsCache = products.map(product => {
    const restored = restoredByProduct.get(product.id) || 0;
    if (restored === 0) return product;
    const quantity = round8(product.quantity + restored);
    return { ...product, quantity, status: getStatus(quantity, product.minStockLevel) };
  });
  cacheTimestamp = Date.now();
  saveToLocalCache(productsCache);
  recentlyConfirmedDeductions.add(operationId);
  await removePendingStockDeduction(operationId);
  emitEvent(EVENTS.PRODUCTS_UPDATED, productsCache);
  return true;
};

// Clear ALL product caches (memory + IDB + localStorage) — use only on sign-out / user change / manual reset
export const clearProductsLocalCache = () => {
  productsCache = null;
  cacheTimestamp = 0;
  try {
    localStorage.removeItem(LOCAL_PRODUCTS_CACHE_KEY);
    localStorage.removeItem(LAST_SYNC_TIMESTAMP_KEY);
  } catch (e) {
    console.warn('Failed to clear products local cache:', e);
  }
};

// ✅ Refresh products from cloud in background (non-blocking) + purge stale IDB entries
export const refreshProductsFromCloud = async (): Promise<Product[]> => {
  if (isGuestDemoMode() || isLocalDataMode()) return productsCache || [];
  const userId = getCurrentUserId();
  if (!userId) return productsCache || [];
  cacheTimestamp = 0; // bypass memory TTL
  try {
    // 1. جلب المنتجات من السحابة
    const freshProducts = await loadProductsCloud();

    // 2. تنظيف IndexedDB: حذف المنتجات الغائبة عن السحابة أو المعلمة كمحذوفة/مؤرشفة
    try {
      const idbResult = await loadProductsFromIDB<{ id: string; archived?: boolean; is_archived?: boolean; is_deleted?: boolean }>();
      if (idbResult && idbResult.products.length > 0) {
        const cloudIds = new Set(freshProducts.filter(p => !isProductArchivedOrDeleted(p)).map(p => p.id));
        const staleIds = idbResult.products
          .filter(p => !cloudIds.has(p.id) || isProductArchivedOrDeleted(p))
          .map(p => p.id);
        if (staleIds.length > 0) {
          console.log('[ProductsCloud] 🧹 Purging', staleIds.length, 'stale IDB products:', staleIds);
          await Promise.all(staleIds.map(id => deleteProductFromIDB(id)));
          // تحديث localStorage أيضاً
          try {
            const cached = localStorage.getItem('posflow_products_cache');
            if (cached) {
              const parsed = JSON.parse(cached);
              if (parsed && Array.isArray(parsed.products)) {
                parsed.products = parsed.products.filter((p: { id: string }) => cloudIds.has(p.id));
                parsed.timestamp = Date.now();
                localStorage.setItem('posflow_products_cache', JSON.stringify(parsed));
              }
            }
          } catch { /* noop */ }
        }
      }
    } catch (idbErr) {
      console.warn('[ProductsCloud] IDB purge check failed:', idbErr);
    }

    return freshProducts;
  } catch {
    return productsCache || [];
  }
};

/**
 * التحقق من أن جميع عناصر السلة ترتبط بمنتجات معتمدة في السحابة
 * يمنع إنشاء أو بيع فواتير لأصناف محذوفة أو وهمية تسبب خطأ "Product not found"
 */
export const validateCartProducts = async (
  items: Array<{ id: string; name: string }>
): Promise<{ isValid: boolean; invalidItems: string[] }> => {
  if (!items || items.length === 0) return { isValid: true, invalidItems: [] };

  const products = productsCache && productsCache.length > 0
    ? productsCache
    : (await loadFromLocalCache()) || [];

  const activeIdSet = new Set(
    products
      .filter(p => !isProductArchivedOrDeleted(p))
      .map(p => p.id)
  );

  const invalidItems: string[] = [];
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  for (const item of items) {
    const isUuid = uuidRegex.test(item.id);
    const exists = activeIdSet.has(item.id);
    if (!isUuid || !exists) {
      invalidItems.push(item.name || item.id || 'صنف غير معروف');
    }
  }

  return {
    isValid: invalidItems.length === 0,
    invalidItems,
  };
};

// Look up older stores' random IDs before using the shared key. Never enqueue a
// random replacement after a failed read, a lost response or a uniqueness race.
export async function resolveRestaurantFee(owner: string, barcode: string, name: string): Promise<Product> {
  const fields = { barcode, name, category: 'خدمات المطعم', itemKind: 'dish' as const, quantity: 0, salePrice: 0, costPrice: 0 };
  const saved = productsCache ?? await loadFromLocalCache() ?? [];
  const existing = saved.find(p =>
    p.barcode === barcode && !isProductArchivedOrDeleted(p));
  if (existing) return existing;
  const id = await restaurantFeeId(owner, barcode);
  if (isGuestDemoMode() || isLocalDataMode()) {
    productsCache ??= saved;
    const local = await addProductCloud(fields, id);
    if (!local) throw new Error('تعذر تجهيز بند المطعم');
    return local;
  }
  const read = async () => {
    const {data,error} = await sb.from('products').select('*').eq('user_id',owner).eq('barcode',barcode)
      .or('archived.is.null,archived.eq.false').order('created_at').order('id').limit(1).maybeSingle();
    if (error) throw error;
    return data;
  };
  let row = await read();
  if (!row) {
    const { error } = await sb.from('products').upsert(
      { ...toCloudProduct(fields), name, id, user_id: owner } as Database['public']['Tables']['products']['Insert'],
      { onConflict: 'id', ignoreDuplicates: true });
    if (error && error.code !== '23505') throw error;
    row = await read();
  }
  if (!row) throw new Error('تعذر التحقق من بند المطعم');
  const result = toProduct(row as unknown as CloudProduct);
  // The order-to-cart handoff reads the full local catalogue immediately. Invalidating
  // here would reload the old IndexedDB snapshot and hide the newly created fee.
  if (getCurrentUserId() !== owner) throw new Error('تغيّر حساب المتجر');
  productsCache = [...(productsCache ?? saved).filter(p => p.id !== result.id), result];
  cacheTimestamp = Date.now();
  saveToLocalCache(productsCache);
  emitEvent(EVENTS.PRODUCTS_UPDATED, null);
  return result;
}

export const addProductCloud = async (product: Omit<Product, 'id' | 'status'>, offlineFeeId?: string): Promise<Product | null> => {
  if (isGuestDemoMode()) {
    const tempId = `demo_prod_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const demoProduct: Product = {
      ...product,
      id: tempId,
      status: getStatus(product.quantity || 0, product.minStockLevel),
    };
    if (productsCache) {
      productsCache.unshift(demoProduct);
    } else {
      productsCache = [demoProduct];
    }
    cacheTimestamp = Date.now();
    saveToLocalCache(productsCache);
    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    return demoProduct;
  }
  // Helper لتوليد UUID قياسي متوافق مع قاعدة البيانات ودالة البيع الذرية
  const generateProductUUID = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  };

  const cloudData = toCloudProduct(product);

  // === OFFLINE SUPPORT ===
  if (isLocalDataMode()) {
    const tempId = offlineFeeId ?? generateProductUUID();
    const userId = getCurrentUserId() || 'offline';
    const now = new Date().toISOString();

    const offlineProduct: Product = {
      ...product,
      id: tempId,
      status: getStatus(product.quantity || 0, product.minStockLevel),
    };

    // Add to local cache immediately
    if (productsCache) {
      productsCache.unshift(offlineProduct);
    } else {
      productsCache = [offlineProduct];
    }
    cacheTimestamp = Date.now();
    saveToLocalCache(productsCache);

    // Queue for sync when back online
    const { addToQueue } = await import('../sync-queue');
    addToQueue('sale', {
      _operation: 'product_add',
      product: { id: tempId, ...cloudData, user_id: userId },
      tempId,
    });

    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    console.log('[addProductCloud] 📴 Saved offline with valid UUID, queued for sync:', tempId);
    return offlineProduct;
  }
  // === END OFFLINE SUPPORT ===

  // Try to upload base64 image to cloud storage before inserting
  if (cloudData.image_url && typeof cloudData.image_url === 'string' && (cloudData.image_url as string).startsWith('data:')) {
    try {
      const { uploadProductImage } = await import('../image-upload');
      const uploadedPath = await uploadProductImage(cloudData.image_url as string);
      if (uploadedPath) {
        cloudData.image_url = uploadedPath;
        console.log('[addProductCloud] ✅ Image uploaded before insert:', uploadedPath);
      }
    } catch (imgErr) {
      console.warn('[addProductCloud] Image upload failed, saving with compressed base64:', imgErr);
      // Keep the base64 as-is — it's already compressed
    }
  }

  const inserted = await insertToSupabase<CloudProduct>('products', cloudData);

  if (inserted) {
    const newProduct = toProduct(inserted);
    invalidateProductsCache();
    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    triggerAutoBackup(`منتج جديد: ${product.name}`);
    return newProduct;
  }
  // Fallback to local cache + sync-queue if direct cloud insert failed
  const tempId = generateProductUUID();
  const userId = getCurrentUserId() || 'offline';
  const offlineProduct: Product = {
    ...product,
    id: tempId,
    status: getStatus(product.quantity || 0, product.minStockLevel),
  };
  if (productsCache) {
    productsCache.unshift(offlineProduct);
  } else {
    productsCache = [offlineProduct];
  }
  cacheTimestamp = Date.now();
  saveToLocalCache(productsCache);

  const { addToQueue } = await import('../sync-queue');
  addToQueue('sale', {
    _operation: 'product_add',
    product: { id: tempId, ...cloudData, user_id: userId },
    tempId,
  });

  emitEvent(EVENTS.PRODUCTS_UPDATED, null);
  triggerAutoBackup(`منتج جديد: ${product.name}`);
  return offlineProduct;
};

/**
 * W-3: one manual stock change through adjust_stock_atomic (migration 20261207070000). The operation id makes a retry
 * apply once; with `seen` the server applies the difference to the current stock. Throws on a server refusal so the
 * caller can queue it (a negative result is refused and stays visible in the queue).
 */
export const adjustStockCloud = async (productId: string, change: StockChange, occurredAt?: string | null): Promise<boolean> => {
  const { error } = await sb.rpc('adjust_stock_atomic' as never, {
    _operation_id: change.operationId,
    _product_id: productId,
    _new_quantity: change.quantity,
    _seen_quantity: change.seen,
    _reason: null,
    _source: change.source || 'manual_adjustment',
    // W-19: a queued adjustment keeps the time it was made (sent only by the queue replay)
    ...(occurredAt ? { _occurred_at: occurredAt } : {}),
  } as never);
  if (error) throw error;
  return true;
};

/**
 * W-6: a product's prices/cost through product_update_prices_atomic (migration 20261207080000). Same permissions as the
 * old direct write (cost = store manager; other prices = products permission); an unchanged value is not a change.
 * Throws on a server refusal.
 */
export const updateProductPricesCloud = async (productId: string, prices: Record<string, number>): Promise<boolean> => {
  const { error } = await sb.rpc('product_update_prices_atomic' as never, { _product_id: productId, _fields: prices } as never);
  if (error) throw error;
  return true;
};

// Update product in cloud
export const updateProductCloud = async (id: string, data: Partial<Omit<Product, 'id' | 'status'>>): Promise<boolean> => {
  if (isGuestDemoMode()) {
    if (data.archived === true) {
      removeProductFromLocalCache(id);
    } else if (productsCache) {
      const idx = productsCache.findIndex(p => p.id === id);
      if (idx !== -1) {
        productsCache = productsCache.map(p =>
          p.id === id ? { ...p, ...data, archived: false, status: data.quantity !== undefined ? getStatus(data.quantity, p.minStockLevel) : p.status } : p
        );
      }
      cacheTimestamp = Date.now();
      saveToLocalCache(productsCache);
      updateProductInIDB(id, { ...data, archived: false }).catch(() => {});
    }
    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    return true;
  }
  const updates: Record<string, unknown> = {};

  if (data.name !== undefined) updates.name = data.name;
  if (data.barcode !== undefined) updates.barcode = data.barcode || null;
  if (data.barcode2 !== undefined) updates.barcode2 = data.barcode2 || null;
  if (data.barcode3 !== undefined) updates.barcode3 = data.barcode3 || null;
  if (data.variantLabel !== undefined) updates.variant_label = data.variantLabel || null;
  if (data.category !== undefined) updates.category = data.category || null;
  if (data.costPrice !== undefined) updates.cost_price = data.costPrice;
  if (data.salePrice !== undefined) updates.sale_price = data.salePrice;
  if (data.quantity !== undefined) updates.quantity = data.quantity;
  if (data.minStockLevel !== undefined) updates.min_stock_level = data.minStockLevel;
  if (data.expiryDate !== undefined) updates.expiry_date = data.expiryDate || null;
  // ✅ منع مسح صورة المنتج بالخطأ: نحدّث image_url فقط عند وجود قيمة فعلية.
  // لحذف الصورة عمدًا، استخدم القيمة الخاصة '__CLEAR__'.
  if (data.image !== undefined) {
    if (data.image === '__CLEAR__') {
      updates.image_url = null;
    } else if (typeof data.image === 'string' && data.image.length > 0) {
      updates.image_url = data.image;
    }
    // إن كانت فارغة، نتجاهل التحديث للحفاظ على الصورة الموجودة
  }
  // Labor cost (workshop mode)
  if (data.laborCost !== undefined) updates.labor_cost = data.laborCost;
  // Unit settings
  if (data.bulkUnit !== undefined) updates.bulk_unit = data.bulkUnit;
  if (data.smallUnit !== undefined) updates.small_unit = data.smallUnit;
  if (data.conversionFactor !== undefined) updates.conversion_factor = data.conversionFactor;
  if (data.bulkCostPrice !== undefined) updates.bulk_cost_price = data.bulkCostPrice;
  if (data.bulkSalePrice !== undefined) updates.bulk_sale_price = data.bulkSalePrice;
  if (data.trackByUnit !== undefined) updates.track_by_unit = data.trackByUnit;
  if (data.itemKind !== undefined) updates.item_kind = data.itemKind;
  if (data.archived !== undefined) updates.archived = data.archived;

  // ✅ Merge static fields (wholesalePrice, serialNumber, etc.) into custom_fields
  // These fields are stored inside custom_fields JSONB column, not as separate columns
  const mergedCustomFields: Record<string, unknown> = {
    ...(data.customFields || {}),
    ...(data.serialNumber !== undefined ? { serialNumber: data.serialNumber } : {}),
    ...(data.imei !== undefined ? { imei: data.imei } : {}),
    ...(data.batchNumber !== undefined ? { batchNumber: data.batchNumber } : {}),
    ...(data.warranty !== undefined ? { warranty: data.warranty } : {}),
    ...(data.wholesalePrice !== undefined ? { wholesalePrice: data.wholesalePrice } : {}),
    ...(data.size !== undefined ? { size: data.size } : {}),
    ...(data.color !== undefined ? { color: data.color } : {}),
    ...(data.weight !== undefined ? { weight: data.weight } : {}),
    ...(data.fabricType !== undefined ? { fabricType: data.fabricType } : {}),
    ...(data.tableNumber !== undefined ? { tableNumber: data.tableNumber } : {}),
    ...(data.orderNotes !== undefined ? { orderNotes: data.orderNotes } : {}),
    ...(data.author !== undefined ? { author: data.author } : {}),
    ...(data.publisher !== undefined ? { publisher: data.publisher } : {}),
  };

  // Only update custom_fields if there's something to merge
  if (Object.keys(mergedCustomFields).length > 0) {
    updates.custom_fields = mergedCustomFields;
  } else if (data.customFields !== undefined) {
    updates.custom_fields = data.customFields || null;
  }

  // W-3 (migration 20261207070000): the quantity is never written directly; it becomes one adjust_stock_atomic call with
  // an operation id (reused by the queue) and the quantity the user saw, so a sale made in between is kept.
  const seenQuantity = productsCache?.find(p => p.id === id)?.quantity;
  const { rest: noStock, stock: stockChange } = splitStockUpdate(updates, seenQuantity, () => crypto.randomUUID());
  // W-6 (migration 20261207080000): prices/cost are never written directly either
  const { rest: plainUpdates, prices: priceChange } = splitPriceUpdate(noStock);

  // === OFFLINE SUPPORT ===
  if (isLocalDataMode()) {
    if (data.archived === true) {
      removeProductFromLocalCache(id);
    } else if (productsCache) {
      const idx = productsCache.findIndex(p => p.id === id);
      if (idx !== -1) {
        productsCache = productsCache.map(p =>
          p.id === id ? { ...p, ...data, archived: false, status: data.quantity !== undefined ? getStatus(data.quantity, p.minStockLevel) : p.status } : p
        );
      } else {
        const restoredProduct: Product = {
          id,
          name: data.name || '',
          barcode: data.barcode || '',
          barcode2: data.barcode2,
          barcode3: data.barcode3,
          variantLabel: data.variantLabel,
          category: data.category || '',
          costPrice: data.costPrice || 0,
          salePrice: data.salePrice || 0,
          quantity: data.quantity || 0,
          minStockLevel: minStockLevelValue(data.minStockLevel, 1),
          status: getStatus(data.quantity || 0, minStockLevelValue(data.minStockLevel, 1)),
          laborCost: data.laborCost || 0,
          bulkUnit: data.bulkUnit || 'كرتونة',
          smallUnit: data.smallUnit || 'قطعة',
          conversionFactor: data.conversionFactor || 1,
          bulkCostPrice: data.bulkCostPrice || 0,
          bulkSalePrice: data.bulkSalePrice || 0,
          trackByUnit: data.trackByUnit || 'piece',
          itemKind: data.itemKind,
          image: data.image,
          expiryDate: data.expiryDate,
          customFields: data.customFields,
          archived: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        productsCache.unshift(restoredProduct);
      }
      cacheTimestamp = Date.now();
      saveToLocalCache(productsCache);
    }

    // Queue for sync when back online
    const { addToQueue } = await import('../sync-queue');
    addToQueue('sale', {
      _operation: 'product_update',
      id,
      updates: plainUpdates,
      prices: priceChange,
      stock: stockChange,
    });

    emitEvent(EVENTS.PRODUCTS_UPDATED, null);
    console.log('[updateProductCloud] 📴 Updated offline, queued for sync:', id);
    return true;
  }
  // === END OFFLINE SUPPORT ===

  let success = false;
  try {
    success = Object.keys(plainUpdates).length > 0 ? await updateInSupabase('products', id, plainUpdates) : true;
    if (success && priceChange) success = await updateProductPricesCloud(id, priceChange);
    if (success && stockChange) success = await adjustStockCloud(id, stockChange);
  } catch (err) {
    console.warn('[updateProductCloud] Direct update threw, falling back to offline queue:', err);
    success = false;
  }

  if (data.archived === true) {
    removeProductFromLocalCache(id);
  } else if (productsCache) {
    const idx = productsCache.findIndex(p => p.id === id);
    if (idx !== -1) {
      productsCache = productsCache.map(p =>
        p.id === id ? { ...p, ...data, archived: false, status: data.quantity !== undefined ? getStatus(data.quantity, p.minStockLevel) : p.status } : p
      );
    } else {
      const restoredProduct: Product = {
        id,
        name: data.name || '',
        barcode: data.barcode || '',
        barcode2: data.barcode2,
        barcode3: data.barcode3,
        variantLabel: data.variantLabel,
        category: data.category || '',
        costPrice: data.costPrice || 0,
        salePrice: data.salePrice || 0,
        quantity: data.quantity || 0,
        minStockLevel: minStockLevelValue(data.minStockLevel, 1),
        status: getStatus(data.quantity || 0, minStockLevelValue(data.minStockLevel, 1)),
        laborCost: data.laborCost || 0,
        bulkUnit: data.bulkUnit || 'كرتونة',
        smallUnit: data.smallUnit || 'قطعة',
        conversionFactor: data.conversionFactor || 1,
        bulkCostPrice: data.bulkCostPrice || 0,
        bulkSalePrice: data.bulkSalePrice || 0,
        trackByUnit: data.trackByUnit || 'piece',
        itemKind: data.itemKind,
        image: data.image,
        expiryDate: data.expiryDate,
        customFields: data.customFields,
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      productsCache.unshift(restoredProduct);
    }
    cacheTimestamp = Date.now();
    saveToLocalCache(productsCache);
    updateProductInIDB(id, { ...data, archived: false }).catch(() => {});
  }
  emitEvent(EVENTS.PRODUCTS_UPDATED, null);
  triggerAutoBackup(`تعديل منتج: ${id}`);

  if (!success) {
    const { addToQueue } = await import('../sync-queue');
    addToQueue('sale', {
      _operation: 'product_update',
      id,
      updates: plainUpdates,
      prices: priceChange,
      stock: stockChange,
    });
    console.log('[updateProductCloud] 📴 Cloud update failed, queued for background sync:', id);
  }

  return true;
};

// Load archived products from cloud (archived = true)
export const loadArchivedProductsCloud = async (): Promise<Product[]> => {
  const userId = getCurrentUserId();
  if (!userId) return [];

  if (typeof navigator !== 'undefined' && isLocalDataMode()) {
    return [];
  }

  try {
    const { withTimeout } = await import('../supabase-store');
    const query = sb
      .from('products')
      .select('*')
      .eq('archived', true)
      .order('updated_at', { ascending: false });

    const res = await withTimeout(
      Promise.resolve(query),
      5000,
      { data: null, error: new Error('Timeout fetching archived products') } as unknown as PostgrestSingleResponse<never[]>
    );

    const data = res?.data;
    if (!data || !Array.isArray(data)) {
      return [];
    }

    return (data as CloudProduct[]).map(toProduct);
  } catch (err) {
    console.error('[loadArchivedProductsCloud] Error:', err);
    return [];
  }
};

// Restore archived product with new quantity and settings
export const restoreArchivedProductCloud = async (
  id: string,
  restoredData: Partial<Omit<Product, 'id' | 'status'>>
): Promise<boolean> => {
  return updateProductCloud(id, {
    ...restoredData,
    archived: false,
  });
};

// Hard delete product atomic — حذف المنتج ومخزونه كلياً ونهائياً من السحابة والذاكرة المحلية و IndexedDB
export const deleteProductCloud = async (id: string): Promise<boolean> => {
  if (isGuestDemoMode()) {
    removeProductFromLocalCache(id);
    emitEvent(EVENTS.PRODUCT_DELETED, id);
    emitEvent(EVENTS.PRODUCTS_UPDATED, productsCache);
    return true;
  }
  const userId = getCurrentUserId();
  if (!userId) return false;

  // 1. الحذف الفوري من الكاش المحلي ومصفوفة الذاكرة و IndexedDB وبث التحديث (0ms)
  removeProductFromLocalCache(id);
  deleteProductFromIDB(id).catch(() => {});
  emitEvent(EVENTS.PRODUCT_DELETED, id);
  emitEvent(EVENTS.PRODUCTS_UPDATED, productsCache);

  // 2. إذا كان أوفلاين، نضع العملية في طابور المزامنة فوراً
  if (isLocalDataMode()) {
    const { addToQueue } = await import('../sync-queue');
    addToQueue('sale', {
      _operation: 'product_delete',
      id,
    });
    console.log('[deleteProductCloud] 📴 Deleted offline, queued for sync:', id);
    return true;
  }

  // 3. المحاولة في السحابة مع الرجوع للطابور عند الفشل
  try {
    const { error } = await supabase.rpc('hard_delete_product_atomic', { _product_id: id });

    if (error) {
      console.warn('[deleteProductCloud] Hard delete RPC failed, queuing for sync:', error.message);
      const { addToQueue } = await import('../sync-queue');
      addToQueue('sale', {
        _operation: 'product_delete',
        id,
      });
    }
    return true;
  } catch (error) {
    console.warn('[deleteProductCloud] Network error, queuing for sync:', error);
    const { addToQueue } = await import('../sync-queue');
    addToQueue('sale', {
      _operation: 'product_delete',
      id,
    });
    return true;
  }
};


// Get product by ID
export const getProductByIdCloud = async (id: string): Promise<Product | null> => {
  const products = await loadProductsCloud();
  return products.find(p => p.id === id) || null;
};

// Get product by barcode (searches all barcodes) - IDB first for instant offline lookup
const BARCODE_CLOUD_TIMEOUT_MS = 4000;
export const getProductByBarcodeCloud = async (barcode: string): Promise<Product | null> => {
  // Try IDB first for instant result (even offline)
  try {
    const idbResult = await getProductByBarcodeIDB<Product>(barcode);
    if (idbResult && !idbResult.archived) {
      console.log('[ProductsCloud] ⚡ Barcode found in IDB:', barcode);
      return idbResult;
    }
  } catch (e) {
    console.warn('[ProductsCloud] IDB barcode lookup failed:', e);
  }

  // Fallback to memory cache / cloud. The cloud is reached only when the device has no products at all; on a weak or
  // fake network that load is awaited at most 4 s (the scan then reports "not found" instead of freezing).
  const loaded = await raceNetwork(loadProductsLocalFirst(), BARCODE_CLOUD_TIMEOUT_MS);
  const products = loaded === NETWORK_TIMED_OUT ? [] : loaded;
  return products.find(p =>
    !p.archived && (
      p.barcode === barcode ||
      p.barcode2 === barcode ||
      p.barcode3 === barcode
    )
  ) || null;
};

// Get low stock products
export const getLowStockProductsCloud = async (): Promise<Product[]> => {
  const products = await loadProductsLocalFirst();
  return products.filter(p => {
    if (p.archived) return false;
    const threshold = p.minStockLevel ?? 5;
    return p.quantity <= threshold;
  });
};

// Deduct stock
export const deductStockCloud = async (productId: string, quantity: number): Promise<boolean> => {
  let product = productsCache?.find(p => p.id === productId);
  if (!product) {
    const local = await loadProductsLocalFirst();
    product = local.find(p => p.id === productId);
  }

  if (!product) return false;

  const newQuantity = Math.max(0, (product.quantity || 0) - quantity);
  updateProductQuantityInCache(productId, -quantity);
  return updateProductCloud(productId, { quantity: newQuantity });
};

// Batch deduct stock
export const deductStockBatchCloud = async (
  items: { productId: string; quantity: number }[]
): Promise<{ success: boolean; deducted: number; failed: number }> => {
  let deducted = 0;
  let failed = 0;

  // تحديث محلي فوري للكاش
  updateProductsQuantitiesInCache(
    items.map(it => ({ productId: it.productId, deltaQuantity: -it.quantity }))
  );

  for (const item of items) {
    const success = await deductStockCloud(item.productId, item.quantity);
    if (success) deducted++;
    else failed++;
  }

  return { success: failed === 0, deducted, failed };
};

// Restore stock for refunds
export const restoreStockCloud = async (productId: string, quantity: number): Promise<boolean> => {
  let product = productsCache?.find(p => p.id === productId);
  if (!product) {
    const local = await loadProductsLocalFirst();
    product = local.find(p => p.id === productId);
  }

  if (!product) return false;

  const newQuantity = (product.quantity || 0) + quantity;
  updateProductQuantityInCache(productId, quantity);
  return updateProductCloud(productId, { quantity: newQuantity });
};

// Batch restore stock for refunds
export const restoreStockBatchCloud = async (
  items: { productId: string; quantity: number }[]
): Promise<{ success: boolean; restored: number; failed: number }> => {
  let restored = 0;
  let failed = 0;

  // تحديث محلي فوري للكاش
  updateProductsQuantitiesInCache(
    items.map(it => ({ productId: it.productId, deltaQuantity: it.quantity }))
  );

  for (const item of items) {
    const success = await restoreStockCloud(item.productId, item.quantity);
    if (success) restored++;
    else failed++;
  }

  return { success: failed === 0, restored, failed };
};

// Check stock availability
export const checkStockAvailabilityCloud = async (
  items: { productId: string; quantity: number }[]
): Promise<{ success: boolean; insufficientItems: Array<{ productId: string; productName: string; requested: number; available: number }> }> => {
  const products = await loadProductsCloud();
  const insufficientItems: Array<{ productId: string; productName: string; requested: number; available: number }> = [];

  items.forEach(({ productId, quantity }) => {
    const product = products.find(p => p.id === productId);
    if (product && product.quantity < quantity) {
      insufficientItems.push({
        productId,
        productName: product.name,
        requested: quantity,
        available: product.quantity,
      });
    }
  });

  return {
    success: insufficientItems.length === 0,
    insufficientItems,
  };
};

/**
 * ⚡ إعادة كميات المنتجات محلياً وفورياً بعد الاسترداد دون استدعاء السحابة
 * يحدث فقط الأصناف المتأثرة في الذاكرة وIndexedDB ويبث الحدث للـ POS
 */
export function restoreProductsQuantitiesLocally(items: Array<{ productId: string; quantity: number }>) {
  try {
    if (!items || items.length === 0) return;
    const itemMap = new Map(items.map(i => [i.productId, Number(i.quantity) || 0]));

    // 1. تحديث الكاش الموجود بالذاكرة
    if (productsCache && productsCache.length > 0) {
      const updatedProducts: Product[] = [];
      productsCache = productsCache.map(prod => {
        const qtyToAdd = itemMap.get(prod.id);
        if (qtyToAdd && qtyToAdd > 0) {
          const updated = { ...prod, quantity: (Number(prod.quantity) || 0) + qtyToAdd };
          updatedProducts.push(updated);
          return updated;
        }
        return prod;
      });

      // حفظ الكاش السريع
      saveToLocalCache(productsCache);

      // بث المنتجات التي تغيرت فقط كـ Delta إلى شاشة POS
      emitEvent(EVENTS.PRODUCTS_UPDATED, updatedProducts);
    }
  } catch (err) {
    console.warn('[ProductsCloud] restoreProductsQuantitiesLocally failed:', err);
  }
}

