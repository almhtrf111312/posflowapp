import { useState, useEffect, useMemo, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { NativeCameraPreview } from '@/components/camera/NativeCameraPreview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useLanguage } from '@/hooks/language-context';
import { Plus, Camera, ScanLine, Image as ImageIcon, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/lib/sonner-bridge';
import { getEffectiveFieldsConfig } from '@/lib/product-fields-config';
import { getCategoryNamesCloud, getCategoryNamesLocalFirst } from '@/lib/cloud/categories-cloud';
import { EVENTS } from '@/lib/events';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { useImageUpload } from '@/hooks/use-image-upload';
import { minStockLevelValue, purchaseUnitCount } from '@/lib/product-units';
import { editablePriceText, preciseDivide } from '@/lib/money-engine';
import { useMoney } from '@/hooks/use-money';

interface PurchaseInvoiceItemFormProps {
  onAdd: (item: {
    product_name: string;
    barcode?: string;
    category?: string;
    quantity: number;
    cost_price: number;
    sale_price?: number;
    product_id?: string;
    serials?: string[];
    // Extended fields
    wholesale_price?: number;
    expiry_date?: string;
    serial_number?: string;
    batch_number?: string;
    warranty?: string;
    size?: string;
    color?: string;
    weight?: string;
    fabric_type?: string;
    table_number?: string;
    order_notes?: string;
    author?: string;
    publisher?: string;
    min_stock_level?: number;
    image_url?: string;
    // Dual unit fields
    track_by_unit?: string;
    bulk_unit?: string;
    small_unit?: string;
    conversion_factor?: number;
    bulk_cost_price?: number;
    bulk_sale_price?: number;
  }) => void;
  onClose: () => void;
  loading: boolean;
  /** The invoice currency chosen in step 1 (owner rule 2026-12-01): every line uses it and it cannot be changed here. */
  invoiceCurrency?: string;
}

interface ExistingProduct {
  id: string;
  name: string;
  barcode?: string;
  category?: string;
  cost_price: number;
  sale_price: number;
}

export function PurchaseInvoiceItemForm({ onAdd, onClose, loading, invoiceCurrency }: PurchaseInvoiceItemFormProps) {
  const { t } = useLanguage();
  const fieldsConfig = getEffectiveFieldsConfig();
  const m = useMoney();
  // Entry currency of the purchase prices: the one used last time (it followed the POS currency before, so prices were
  // typed in SYP by mistake and a 10 SYP cost became $0.00 — owner's phone test 2026-12-01).
  const [inputCurrency, setInputCurrencyState] = useState<string>(() => {
    if (invoiceCurrency) return invoiceCurrency;
    try {
      const last = localStorage.getItem('posflow_purchase_entry_ccy');
      if (last && (last === 'USD' || m.enabledCurrencies.some(c => c.code === last))) return last;
    } catch { /* storage unavailable */ }
    return 'USD';
  });
  const setInputCurrency = (code: string) => {
    setInputCurrencyState(code);
    try { localStorage.setItem('posflow_purchase_entry_ccy', code); } catch { /* ignore */ }
  };
  const currentDef = m.getCurrencyDef(inputCurrency);
  const currentRate = currentDef.rate;
  const currencySymbol = currentDef.symbol;

  const [productName, setProductName] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [costPrice, setCostPrice] = useState('');
  const [salePrice, setSalePrice] = useState('');

  // Dynamic fields
  const [wholesalePrice, setWholesalePrice] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [serialsText, setSerialsText] = useState('');
  const [serialScanIdx, setSerialScanIdx] = useState<number | null>(null);
  const [batchNumber, setBatchNumber] = useState('');
  const [warranty, setWarranty] = useState('');
  const [size, setSize] = useState('');
  const [color, setColor] = useState('');
  const [weight, setWeight] = useState('');
  const [fabricType, setFabricType] = useState('');
  const [tableNumber, setTableNumber] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [author, setAuthor] = useState('');
  const [publisher, setPublisher] = useState('');
  const [minStockLevel, setMinStockLevel] = useState('');

  // Dual unit fields
  const [trackByUnit, setTrackByUnit] = useState('piece');
  const [bulkUnit, setBulkUnit] = useState('كرتونة');
  const [smallUnit, setSmallUnit] = useState('قطعة');
  const [conversionFactor, setConversionFactor] = useState('1');
  const serialCount = Math.min(500, Math.max(1, (Number.parseInt(quantity) || 1) * ((trackByUnit === 'bulk' && (Number.parseInt(conversionFactor) || 1) > 1) ? (Number.parseInt(conversionFactor) || 1) : 1)));
  const [bulkCostPrice, setBulkCostPrice] = useState('');
  const [bulkSalePrice, setBulkSalePrice] = useState('');

  // Image — Offline-First: show immediately, upload in background
  const { imageValue: imageUrl, imagePreview, uploadStatus: imgStatus, handleBase64Image, handleFileInput, clearImage } = useImageUpload();

  // Barcode scanner
  const [showScanner, setShowScanner] = useState(false);

  // Categories — قراءة محلية فورية 0ms مع التحديث التلقائي بالخلفية
  const [categoryNames, setCategoryNames] = useState<string[]>(() => getCategoryNamesLocalFirst());

  const refreshCategories = useCallback(async () => {
    const local = getCategoryNamesLocalFirst();
    if (local.length > 0) {
      setCategoryNames(prev => Array.from(new Set([...prev, ...local])));
    }
    const cloud = await getCategoryNamesCloud();
    if (cloud && cloud.length > 0) {
      setCategoryNames(Array.from(new Set([...local, ...cloud])));
    }
  }, []);

  useEffect(() => {
    refreshCategories();
    window.addEventListener(EVENTS.CATEGORIES_UPDATED, refreshCategories);
    return () => window.removeEventListener(EVENTS.CATEGORIES_UPDATED, refreshCategories);
  }, [refreshCategories]);

  // Search existing products
  const [searchResults, setSearchResults] = useState<ExistingProduct[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<ExistingProduct | null>(null);
  const [showSearch, setShowSearch] = useState(false);

  useEffect(() => {
    const searchProducts = async () => {
      if (productName.length < 2 && barcode.length < 3) {
        setSearchResults([]);
        return;
      }

      const query = supabase
        .from('products')
        .select('id, name, barcode, category, cost_price, sale_price')
        .limit(5);

      if (barcode.length >= 3) {
        query.ilike('barcode', `%${barcode}%`);
      } else if (productName.length >= 2) {
        query.ilike('name', `%${productName}%`);
      }

      const { data } = await query;
      setSearchResults((data || []) as ExistingProduct[]);
      setShowSearch(true);
    };

    const debounce = setTimeout(searchProducts, 300);
    return () => clearTimeout(debounce);
  }, [productName, barcode]);

  const selectExistingProduct = (product: ExistingProduct) => {
    setSelectedProduct(product);
    setProductName(product.name);
    setBarcode(product.barcode || '');
    setCategory(product.category || '');
    setCostPrice(editablePriceText(product.cost_price, inputCurrency, currentRate));
    setSalePrice(editablePriceText(product.sale_price, inputCurrency, currentRate));
    setSearchResults([]);
    setShowSearch(false);
  };

  const handleBarcodeScan = (scannedBarcode: string) => {
    setBarcode(scannedBarcode);
    setShowScanner(false);
  };

  const [showCameraPreview, setShowCameraPreview] = useState(false);
  
  const handleCameraCapture = () => {
    setShowCameraPreview(true);
  };

  const handleCameraCaptured = (base64: string) => {
    setShowCameraPreview(false);
    handleBase64Image(base64);
  };

  const handleSubmit = () => {
    const factor = purchaseUnitCount(conversionFactor);
    const rawQty = purchaseUnitCount(quantity);
    if (!rawQty || !factor || (trackByUnit === 'bulk' && !Number.isSafeInteger(rawQty * factor))) {
      toast.error('أدخل كمية ومعامل تحويل صحيحين أكبر من صفر');
      return;
    }
    if ([costPrice, salePrice, wholesalePrice, bulkCostPrice, bulkSalePrice].some(value => !Number.isFinite(Number(value)) || Number(value) < 0)) {
      toast.error('أدخل أسعاراً صالحة أكبر من أو تساوي صفر');
      return;
    }
    const isBulk = trackByUnit === 'bulk' && factor > 1;

    const bulkCostPriceNum = bulkCostPrice ? Number.parseFloat(bulkCostPrice) : undefined;
    const bulkCostPriceUSD = bulkCostPriceNum !== undefined ? m.toUsd(bulkCostPriceNum, inputCurrency, currentRate) : undefined;

    const costPriceNum = costPrice ? Number.parseFloat(costPrice) : (isBulk && bulkCostPriceNum ? bulkCostPriceNum / factor : 0);
    const costPriceUSD = m.toUsd(costPriceNum, inputCurrency, currentRate);

    if (!productName || !quantity || (!costPrice && !(isBulk && bulkCostPrice))) return;

    const salePriceNum = salePrice ? Number.parseFloat(salePrice) : undefined;
    const salePriceUSD = salePriceNum !== undefined ? m.toUsd(salePriceNum, inputCurrency, currentRate) : undefined;

    const wholesalePriceNum = wholesalePrice ? Number.parseFloat(wholesalePrice) : undefined;
    const wholesalePriceUSD = wholesalePriceNum !== undefined ? m.toUsd(wholesalePriceNum, inputCurrency, currentRate) : undefined;

    const bulkSalePriceNum = bulkSalePrice ? Number.parseFloat(bulkSalePrice) : undefined;
    const bulkSalePriceUSD = bulkSalePriceNum !== undefined ? m.toUsd(bulkSalePriceNum, inputCurrency, currentRate) : undefined;

    // أتمتة تحويل الكمية والتكلفة إلى الوحدة الصغرى (القطع) حصراً لحماية سلامة المخزون
    const baseQuantity = isBulk ? rawQty * factor : rawQty;
    const baseCostPriceUSD = isBulk && bulkCostPriceUSD !== undefined ? preciseDivide(bulkCostPriceUSD, factor) : costPriceUSD;
    const baseSalePriceUSD = isBulk && bulkSalePriceUSD !== undefined && salePriceUSD === undefined ? preciseDivide(bulkSalePriceUSD, factor) : salePriceUSD;

    const serialsList = serialsText.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean);
    if (serialsList.length > 0) {
      if (new Set(serialsList.map(x => x.toLowerCase())).size !== serialsList.length) { toast.error('توجد أرقام تسلسلية مكررة'); return; }
      if (serialsList.length !== baseQuantity) { toast.error(`عدد الأرقام التسلسلية (${serialsList.length}) يجب أن يساوي الكمية (${baseQuantity})`); return; }
    }

    onAdd({
      serials: serialsList.length ? serialsList : undefined,
      product_name: productName,
      barcode: barcode || undefined,
      category: category || undefined,
      quantity: baseQuantity,
      cost_price: baseCostPriceUSD,
      sale_price: baseSalePriceUSD,
      product_id: selectedProduct?.id,
      wholesale_price: wholesalePriceUSD,
      expiry_date: expiryDate || undefined,
      serial_number: serialNumber || undefined,
      batch_number: batchNumber || undefined,
      warranty: warranty || undefined,
      size: size || undefined,
      color: color || undefined,
      weight: weight || undefined,
      fabric_type: fabricType || undefined,
      table_number: tableNumber || undefined,
      order_notes: orderNotes || undefined,
      author: author || undefined,
      publisher: publisher || undefined,
      min_stock_level: minStockLevel.trim() ? minStockLevelValue(minStockLevel, 5) : undefined,
      image_url: imageUrl || undefined,
      track_by_unit: trackByUnit,
      bulk_unit: bulkUnit,
      small_unit: smallUnit,
      conversion_factor: factor,
      bulk_cost_price: bulkCostPriceUSD,
      bulk_sale_price: bulkSalePriceUSD,
    });

    // Reset form
    setProductName('');
    setBarcode('');
    setCategory('');
    setQuantity('1');
    setCostPrice('');
    setSalePrice('');
    setWholesalePrice('');
    setExpiryDate('');
    setSerialNumber('');
    setSerialsText('');
    setBatchNumber('');
    setWarranty('');
    setSize('');
    setColor('');
    setWeight('');
    setFabricType('');
    setTableNumber('');
    setOrderNotes('');
    setAuthor('');
    setPublisher('');
    setMinStockLevel('');
    clearImage();
    setTrackByUnit('piece');
    setBulkUnit('كرتونة');
    setSmallUnit('قطعة');
    setConversionFactor('1');
    setBulkCostPrice('');
    setBulkSalePrice('');
    setSelectedProduct(null);
  };

  return (
    <div className="p-3 sm:p-4 border rounded-lg bg-card space-y-3 max-w-full overflow-hidden">
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-sm">
          {selectedProduct ? t('purchaseInvoice.updateStock') : t('purchaseInvoice.addNewProduct')}
        </h3>
        {selectedProduct && (
          <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded">
            {t('purchaseInvoice.existingProduct')}
          </span>
        )}
      </div>

      {/* Product Name */}
      <div className="space-y-1.5 relative">
        <Label className="text-sm">{t('products.name')} *</Label>
        <Input
          data-testid="pii-name"
          value={productName}
          onChange={(e) => {
            setProductName(e.target.value);
            setSelectedProduct(null);
          }}
          placeholder={t('products.exampleName')}
        />
        {showSearch && searchResults.length > 0 && (
          <div className="absolute z-10 top-full inset-x-0 mt-1 bg-popover border rounded-lg shadow-lg max-h-32 overflow-y-auto">
            {searchResults.map((product) => (
              <button
                key={product.id}
                type="button"
                className="w-full p-2 text-start hover:bg-muted flex items-center justify-between text-sm"
                onClick={() => selectExistingProduct(product)}
              >
                <span>{product.name}</span>
                <span dir="ltr" className="inline-block text-xs text-muted-foreground tabular-nums">{product.barcode}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Barcode with Camera Button */}
      <div className="space-y-1.5">
        <Label className="text-sm">{t('products.barcode')}</Label>
        <div className="flex gap-2">
          <Input
            value={barcode}
            onChange={(e) => {
              setBarcode(e.target.value);
              setSelectedProduct(null);
            }}
            placeholder="123..."
            className="flex-1 min-w-0"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="shrink-0"
            onClick={() => setShowScanner(true)}
            title={t('pos.scanBarcode')}
            aria-label={t('pos.scanBarcode')}
          >
            <ScanLine className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Category Dropdown */}
      <div className="space-y-1.5">
        <Label className="text-sm">{t('products.category')}</Label>
        <Select
          value={category}
          onValueChange={setCategory}
          onOpenChange={(isOpen) => {
            if (isOpen && categoryNames.length === 0) {
              refreshCategories();
            }
          }}
        >
          <SelectTrigger className="h-10 rounded-xl">
            <SelectValue placeholder={t('products.category')} />
          </SelectTrigger>
          <SelectContent className="z-[80] max-h-60">
            {categoryNames.map((cat) => (
              <SelectItem key={cat} value={cat}>{cat}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* عملة الفاتورة: تُختار في الخطوة الأولى ولا تتغيّر هنا */}
      {invoiceCurrency ? (
        <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40 border border-border/60 text-xs">
          <span className="font-bold text-foreground">عملة الفاتورة: {inputCurrency}</span>
          {inputCurrency !== 'USD' && <span dir="ltr" className="tabular-nums text-muted-foreground">1 $ = {currentRate} {inputCurrency}</span>}
        </div>
      ) : (
      <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40 border border-border/60">
        <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
          عملة إدخال الفاتورة:
        </span>
        <div className="flex items-center gap-1 bg-background p-0.5 rounded-md border border-border/60">
          {m.enabledCurrencies.map((curr) => (
            <button
              key={curr.code}
              type="button"
              onClick={() => setInputCurrency(curr.code)}
              className={cn(
                "px-2.5 py-0.5 text-xs font-bold rounded transition-all flex items-center gap-1",
                inputCurrency === curr.code
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span>{curr.symbol}</span>
              <span>{curr.code}</span>
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Quantity + Prices */}
      <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
        <div className="space-y-1 sm:space-y-1.5 min-w-0">
          <Label className="text-xs sm:text-sm truncate block">{t('products.quantity')} *</Label>
          <Input
            type="number"
            min="1"
            data-testid="pii-qty"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className="h-9 text-xs sm:text-sm px-2 font-bold"
          />
        </div>
        <div className="space-y-1 sm:space-y-1.5 min-w-0">
          <Label className="text-xs sm:text-sm truncate block">
            {t('products.costPrice')} ({currencySymbol}) *
          </Label>
          <Input
            type="number"
            step="any"
            data-testid="pii-cost"
            value={costPrice}
            onChange={(e) => setCostPrice(e.target.value)}
            className="h-9 text-xs sm:text-sm px-2 font-bold"
          />
          {inputCurrency !== 'USD' && costPrice && (
            <p className="text-[10px] text-muted-foreground font-mono mt-0.5 leading-tight">
              ≈ ${m.toUsd(Number.parseFloat(costPrice) || 0, inputCurrency, currentRate).toFixed(2)} USD
            </p>
          )}
        </div>
        <div className="space-y-1 sm:space-y-1.5 min-w-0">
          <Label className="text-xs sm:text-sm truncate block">
            {t('products.salePrice')} ({currencySymbol})
          </Label>
          <Input
            type="number"
            step="any"
            data-testid="pii-sale"
            value={salePrice}
            onChange={(e) => setSalePrice(e.target.value)}
            className="h-9 text-xs sm:text-sm px-2"
          />
          {inputCurrency !== 'USD' && salePrice && (
            <p className="text-[10px] text-muted-foreground font-mono mt-0.5 leading-tight">
              ≈ ${m.toUsd(Number.parseFloat(salePrice) || 0, inputCurrency, currentRate).toFixed(2)} USD
            </p>
          )}
        </div>
      </div>

      {/* Dual Unit Settings */}
      <div className="p-2.5 sm:p-3 bg-muted/50 rounded-lg border border-border space-y-2.5 max-w-full overflow-hidden">
        <Label className="text-xs sm:text-sm font-medium">إعدادات الوحدة</Label>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1 min-w-0">
            <Label className="text-xs text-muted-foreground truncate block">وحدة التتبع</Label>
            <Select value={trackByUnit} onValueChange={setTrackByUnit}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="piece">قطعة</SelectItem>
                <SelectItem value="bulk">كرتونة</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 min-w-0">
            <Label className="text-xs text-muted-foreground truncate block">معامل التحويل</Label>
            <Input
              type="number"
              min="1"
              data-testid="pii-factor"
              value={conversionFactor}
              onChange={(e) => setConversionFactor(e.target.value)}
              className="h-8 text-xs"
              placeholder="12"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1 min-w-0">
            <Label className="text-xs text-muted-foreground truncate block">اسم الوحدة الكبيرة</Label>
            <Input
              value={bulkUnit}
              onChange={(e) => setBulkUnit(e.target.value)}
              className="h-8 text-xs"
              placeholder="كرتونة"
            />
          </div>
          <div className="space-y-1 min-w-0">
            <Label className="text-xs text-muted-foreground truncate block">اسم الوحدة الصغيرة</Label>
            <Input
              value={smallUnit}
              onChange={(e) => setSmallUnit(e.target.value)}
              className="h-8 text-xs"
              placeholder="قطعة"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1 min-w-0">
            <Label className="text-xs text-muted-foreground truncate block">سعر تكلفة الكرتونة</Label>
            <Input
              type="number"
              step="0.01"
              value={bulkCostPrice}
              onChange={(e) => setBulkCostPrice(e.target.value)}
              className="h-8 text-xs"
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1 min-w-0">
            <Label className="text-xs text-muted-foreground truncate block">سعر بيع الكرتونة</Label>
            <Input
              type="number"
              step="0.01"
              data-testid="pii-bulk-sale"
              value={bulkSalePrice}
              onChange={(e) => setBulkSalePrice(e.target.value)}
              className="h-8 text-xs"
              placeholder="0.00"
            />
          </div>
        </div>
      </div>

      {/* Dynamic Fields Based on Settings */}
      {fieldsConfig.wholesalePrice && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.wholesalePrice')}</Label>
          <Input
            type="number"
            step="0.01"
            value={wholesalePrice}
            onChange={(e) => setWholesalePrice(e.target.value)}
            placeholder="0.00"
          />
        </div>
      )}

      {fieldsConfig.expiryDate && (
        <div className="space-y-1.5">
          <Label className="text-sm">تاريخ الصلاحية</Label>
          <Input
            type="date"
            value={expiryDate}
            onChange={(e) => setExpiryDate(e.target.value)}
          />
        </div>
      )}

      {fieldsConfig.batchNumber && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.batchNumber')}</Label>
          <Input
            value={batchNumber}
            onChange={(e) => setBatchNumber(e.target.value)}
            placeholder={t('products.batchNumber')}
          />
        </div>
      )}

      <div className="space-y-1.5">
        <Label className="text-sm">أرقام تسلسلية / IMEI (اختياري — خانة لكل قطعة)</Label>
        {(() => {
          const n = serialCount;
          const rows = serialsText.split('\n');
          while (rows.length < n) rows.push('');
          const setRow = (idx: number, v: string) => {
            const next = rows.slice(0, n); next[idx] = v.replace(/[\n,;]+/g, '').trim();
            setSerialsText(next.join('\n'));
          };
          return (
            <div className="space-y-1.5">
              {Array.from({ length: n }, (_, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="w-12 shrink-0 text-xs text-muted-foreground">جهاز {idx + 1}</span>
                  <Input dir="ltr" className="font-mono" value={rows[idx] || ''} onChange={(e) => setRow(idx, e.target.value)} placeholder="IMEI / Serial" />
                  <Button type="button" variant="outline" size="icon" className="shrink-0" aria-label={t('pos.scanBarcode')} onClick={() => setSerialScanIdx(idx)}>
                    <ScanLine className="w-4 h-4" />
                  </Button>
                </div>
              ))}
            </div>
          );
        })()}
      </div>
      <BarcodeScanner
        isOpen={serialScanIdx !== null}
        onClose={() => setSerialScanIdx(null)}
        onScan={(code) => {
          const idx = serialScanIdx; setSerialScanIdx(null);
          if (idx === null) return;
          const n = serialCount;
          const rows = serialsText.split('\n'); while (rows.length < n) rows.push('');
          rows[idx] = String(code).trim();
          setSerialsText(rows.slice(0, n).join('\n'));
        }}
      />

      {fieldsConfig.serialNumber && (
        <div className="space-y-1.5">
          <Label className="text-sm">الرقم التسلسلي</Label>
          <Input
            value={serialNumber}
            onChange={(e) => setSerialNumber(e.target.value)}
            placeholder="IMEI / ISBN"
          />
        </div>
      )}

      {fieldsConfig.warranty && (
        <div className="space-y-1.5">
          <Label className="text-sm">الضمان</Label>
          <Input
            value={warranty}
            onChange={(e) => setWarranty(e.target.value)}
            placeholder="مثال: 12 شهر"
          />
        </div>
      )}

      {fieldsConfig.sizeColor && (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-sm">المقاس</Label>
            <Input
              value={size}
              onChange={(e) => setSize(e.target.value)}
              placeholder="S / M / L / XL"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm">اللون</Label>
            <Input
              value={color}
              onChange={(e) => setColor(e.target.value)}
              placeholder="أحمر، أزرق..."
            />
          </div>
        </div>
      )}

      {fieldsConfig.weight && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.weight')}</Label>
          <Input
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            placeholder={t('products.weight')}
          />
        </div>
      )}

      {fieldsConfig.fabricType && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.fabricType')}</Label>
          <Input
            value={fabricType}
            onChange={(e) => setFabricType(e.target.value)}
            placeholder={t('products.fabricType')}
          />
        </div>
      )}

      {fieldsConfig.tableNumber && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.tableNumber')}</Label>
          <Input
            value={tableNumber}
            onChange={(e) => setTableNumber(e.target.value)}
            placeholder={t('products.tableNumber')}
          />
        </div>
      )}

      {fieldsConfig.orderNotes && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.orderNotes')}</Label>
          <Input
            value={orderNotes}
            onChange={(e) => setOrderNotes(e.target.value)}
            placeholder={t('products.orderNotes')}
          />
        </div>
      )}

      {fieldsConfig.author && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.author')}</Label>
          <Input
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder={t('products.author')}
          />
        </div>
      )}

      {fieldsConfig.publisher && (
        <div className="space-y-1.5">
          <Label className="text-sm">{t('products.publisher')}</Label>
          <Input
            value={publisher}
            onChange={(e) => setPublisher(e.target.value)}
            placeholder={t('products.publisher')}
          />
        </div>
      )}

      {fieldsConfig.minStockLevel && (
        <div className="space-y-1.5">
          <Label className="text-sm">الحد الأدنى للمخزون</Label>
          <Input
            type="number"
            min="0"
            value={minStockLevel}
            onChange={(e) => setMinStockLevel(e.target.value)}
            placeholder="5"
          />
        </div>
      )}

      {/* Product Image */}
      <div className="space-y-1.5">
        <Label className="text-sm">صورة المنتج</Label>
        <div className="flex gap-2">
          {imagePreview && (
            <div className="relative">
              <img src={imagePreview} alt="Product" loading="lazy" decoding="async" className="w-12 h-12 rounded-lg object-cover border" />
              {imgStatus === 'syncing' && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/40 rounded-lg">
                  <Loader2 className="w-3 h-3 text-white animate-spin" />
                </div>
              )}
            </div>
          )}
          <label className="flex-1">
            <div className="flex items-center gap-2 px-3 py-2 border border-dashed rounded-lg cursor-pointer hover:bg-muted/50 transition-colors text-sm text-muted-foreground">
              <ImageIcon className="w-4 h-4" />
              <span>{imgStatus === 'syncing' ? 'جاري المزامنة...' : 'اختر صورة'}</span>
            </div>
            <input type="file" accept="image/*" className="hidden" onChange={handleFileInput} />
          </label>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="shrink-0"
            onClick={handleCameraCapture}
            title="التقاط صورة"
            aria-label="التقاط صورة"
          >
            <Camera className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Buttons */}
      <div className="flex gap-2 pt-1">
        <Button variant="outline" size="default" onClick={onClose} disabled={loading} className="flex-1">
          {t('purchaseInvoice.finishAdding')}
        </Button>
        <Button data-testid="pii-submit" variant="default" size="default" onClick={handleSubmit} disabled={loading || !productName || !quantity || (!costPrice && !(trackByUnit === 'bulk' && Number(conversionFactor) > 1 && bulkCostPrice))} className="flex-1">
          <Plus className="w-4 h-4 shrink-0" />
          {loading ? t('common.loading') : t('purchaseInvoice.addAndContinue')}
        </Button>
      </div>

      {/* Barcode Scanner */}
      <BarcodeScanner
        isOpen={showScanner}
        onClose={() => setShowScanner(false)}
        onScan={handleBarcodeScan}
      />
      <NativeCameraPreview
        isOpen={showCameraPreview}
        onClose={() => setShowCameraPreview(false)}
        onCapture={handleCameraCaptured}
        maxSize={400}
        quality={40}
      />
    </div>
  );
}
