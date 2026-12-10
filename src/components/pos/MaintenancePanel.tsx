import { useState, useRef } from 'react';
import {
  Wrench,
  User,
  Phone,
  Calculator,
  Banknote,
  CreditCard,
  Share2,
  Send,
  Check,
  X,
  Smartphone,
  Watch,
  Laptop,
  Tablet,
  Headphones,
  Monitor,
  Package,
  Loader2
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn, formatNumber, formatCurrency, formatMoney } from '@/lib/utils';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from '@/lib/sonner-bridge';
import { buildMaintenanceOperation, maintenanceShiftRefusal } from '@/lib/cloud/maintenance-invoice-atomic';
import { addToQueueIfNotExists } from '@/lib/sync-queue';
import { emitEvent, EVENTS } from '@/lib/events';
import { addSalesToShift, getActiveShift, getCashDrawerId, isShiftRequiredForCurrentUser, resolveCashDrawerId } from '@/lib/cashbox-store';
import { cashWithoutDrawerRefusal } from '@/lib/shift-adopt';
import { isAppOffline } from '@/hooks/use-network-status';
import { assertCurrencyUsable } from '@/lib/money-engine';
import { getCurrencySymbolByCode, resolveInvoiceCurrencySymbol } from '@/lib/currencies';
import { loadCustomersCloud } from '@/lib/cloud/customers-cloud';
import { addActivityLog } from '@/lib/activity-log';
import { useAuth } from '@/hooks/auth-context';
import { printHTML, getStoreSettings, getPrintSettings } from '@/lib/print-utils';
import { shareInvoice, InvoiceShareData } from '@/lib/native-share';
import { playSaleComplete, playDebtRecorded } from '@/lib/sound-utils';
import { useLanguage } from '@/hooks/language-context';
import { deviceNowIso } from '@/lib/device-clock';

interface Currency {
  code: string;
  symbol: string;
  name: string;
  rate: number;
}

interface MaintenancePanelProps {
  currencies: Currency[];
  selectedCurrency: Currency;
  onCurrencyChange: (currency: Currency) => void;
  onClose?: () => void;
  isMobile?: boolean;
  fullWidth?: boolean;
}

export function MaintenancePanel({
  currencies,
  selectedCurrency,
  onCurrencyChange,
  onClose,
  isMobile = false,
  fullWidth = false,
}: MaintenancePanelProps) {
  const { t } = useLanguage();
  const { user, profile } = useAuth();
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [serviceType, setServiceType] = useState('');
  const [productType, setProductType] = useState('');
  const [description, setDescription] = useState('');
  const [servicePrice, setServicePrice] = useState<number>(0);
  const [partsCost, setPartsCost] = useState<number>(0);

  const [showCashDialog, setShowCashDialog] = useState(false);
  const [showDebtDialog, setShowDebtDialog] = useState(false);
  const [isNewCustomer, setIsNewCustomer] = useState(false);

  // ✅ Mutex lock to prevent duplicate saves
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);

  const profit = servicePrice - partsCost;
  const servicePriceInCurrency = servicePrice * selectedCurrency.rate;

  const effectiveCurrencySymbol = resolveInvoiceCurrencySymbol(
    selectedCurrency.code,
    selectedCurrency.symbol
  );

  const serviceTypes = [
    { value: 'repair', label: t('maintenance.serviceTypes.repair') },
    { value: 'setup', label: t('maintenance.serviceTypes.setup') },
    { value: 'account', label: t('maintenance.serviceTypes.account') },
    { value: 'unlock', label: t('maintenance.serviceTypes.unlock') },
    { value: 'software', label: t('maintenance.serviceTypes.software') },
    { value: 'data', label: t('maintenance.serviceTypes.data') },
    { value: 'cleaning', label: t('maintenance.serviceTypes.cleaning') },
    { value: 'other', label: t('maintenance.serviceTypes.other') },
  ];

  const productTypes = [
    { value: 'phone', label: t('maintenance.deviceTypes.phone'), icon: Smartphone },
    { value: 'tablet', label: t('maintenance.deviceTypes.tablet'), icon: Tablet },
    { value: 'laptop', label: t('maintenance.deviceTypes.laptop'), icon: Laptop },
    { value: 'watch', label: t('maintenance.deviceTypes.watch'), icon: Watch },
    { value: 'headphones', label: t('maintenance.deviceTypes.headphones'), icon: Headphones },
    { value: 'monitor', label: t('maintenance.deviceTypes.monitor'), icon: Monitor },
    { value: 'other', label: t('maintenance.deviceTypes.other'), icon: Package },
  ];

  const getServiceLabel = () => serviceTypes.find(s => s.value === serviceType)?.label || '';
  const getProductLabel = () => productTypes.find(p => p.value === productType)?.label || '';

  const resetForm = () => {
    setCustomerName('');
    setCustomerPhone('');
    setServiceType('');
    setProductType('');
    setDescription('');
    setServicePrice(0);
    setPartsCost(0);
  };

  const validateForm = () => {
    if (servicePrice <= 0) {
      toast.error(t('maintenance.enterAmount'));
      return false;
    }
    return true;
  };

  // Get effective customer name - default to maintenance label if empty
  const getEffectiveCustomerName = () => {
    return customerName.trim() || 'فاتورة صيانة نقدي';
  };

  // D-35: a user required to open a shift cannot post a maintenance invoice without one (cash or credit), like a POS sale.
  // A device without a local shift first adopts the one open in the cloud (2.5 s cap, never blocks offline).
  const shiftRefusal = async (): Promise<string | null> => {
    if (!getActiveShift() && !isAppOffline() && user?.id) {
      try {
        const { reconcileDrawerWithCloud } = await import('@/lib/cloud/cashbox-cloud');
        await Promise.race([reconcileDrawerWithCloud(user.id), new Promise(resolve => setTimeout(resolve, 2500))]);
      } catch { /* continue with the local state */ }
    }
    return maintenanceShiftRefusal(Boolean(getActiveShift()), isShiftRequiredForCurrentUser());
  };

  const handleCashSale = async () => {
    if (!validateForm()) return;
    const refusal = await shiftRefusal();
    if (refusal) { toast.error(refusal); return; }
    setShowCashDialog(true);
  };

  const handleDebtSale = async () => {
    if (!validateForm()) return;
    const refusal = await shiftRefusal();
    if (refusal) { toast.error(refusal); return; }

    // التحقق إذا كان العميل موجوداً في قاعدة البيانات
    const existingCustomers = await loadCustomersCloud();
    const customerExists = existingCustomers.some(c =>
      c.name.toLowerCase() === customerName.toLowerCase().trim()
    );
    setIsNewCustomer(!customerExists);

    setShowDebtDialog(true);
  };

  const confirmSale = async (paymentType: 'cash' | 'debt') => {
    // ✅ Mutex lock to prevent duplicate saves
    if (isSaving || savingRef.current) {
      console.log('[MaintenancePanel] Already saving, ignoring click');
      return;
    }

    savingRef.current = true;
    setIsSaving(true);

    try {
      // D-35: checked again at confirmation (the dialog may have been opened before the shift closed or the rule changed)
      const refusal = maintenanceShiftRefusal(Boolean(getActiveShift()), isShiftRequiredForCurrentUser());
      if (refusal) {
        toast.error(refusal);
        return;
      }
      // D-38 (owner 2026-12-07): a cash invoice with no drawer at all (no shift, no general drawer) is refused, here and on the server
      const drawerRefusal = paymentType === 'cash'
        ? cashWithoutDrawerRefusal({ cashAmount: servicePrice, drawerId: await resolveCashDrawerId() }) : null;
      if (drawerRefusal) {
        toast.error(drawerRefusal);
        return;
      }
      const effectiveName = getEffectiveCustomerName();
      const fullDescription = [
        getServiceLabel(),
        getProductLabel(),
        description
      ].filter(Boolean).join(' - ');

      const existingCustomers = await loadCustomersCloud();
      const matchedCustomer = existingCustomers.find(c =>
        c.name.toLowerCase().trim() === customerName.toLowerCase().trim()
      );

      if (customerName.trim() && !matchedCustomer) {
        if (paymentType === 'debt') {
          toast.error('العميل المحدد غير مسجل في النظام. لا يمكن تسجيل صيانة بالدين بدون عميل مسجل.');
          savingRef.current = false;
          setIsSaving(false);
          return;
        } else {
          toast.warning('العميل المدخل غير مسجل كعميل في النظام، وسيتم حفظ فاتورة الصيانة بدون معرف عميل.');
        }
      }

      // ACC-03 (migration 20261207030000): the invoice, its service line (cost = parts cost), the partners' profit, the debt
      // and the drawer movement are written by ONE server transaction (process_maintenance_invoice_atomic). Queue-first
      // like a POS sale: the client operation id makes a replay return the first result, offline or online.
      assertCurrencyUsable(selectedCurrency.code); // F-05: a currency without its rate is refused, never converted at 1
      const operationId = crypto.randomUUID();
      const drawerShiftId = paymentType === 'cash' ? getCashDrawerId() : null;
      const operation = buildMaintenanceOperation({
        paymentType,
        customerName: customerName.trim() ? effectiveName : '',
        customerPhone,
        customerId: matchedCustomer?.id,
        servicePrice,
        partsCost,
        description: fullDescription,
        serviceType: getServiceLabel(),
        productType: getProductLabel(),
        currency: selectedCurrency.code,
        currencySymbol: effectiveCurrencySymbol,
        currencyName: selectedCurrency.name,
        exchangeRate: selectedCurrency.rate,
        drawerShiftId,
        cashierId: user?.id,
        cashierName: profile?.full_name || user?.email || undefined,
      }, operationId, deviceNowIso()); // D-57: corrected device time
      addToQueueIfNotExists('maintenance_invoice', operation as unknown as Record<string, unknown>, operationId, 10);
      const invoice = { id: String(operation.bundle.invoiceNumber) };
      emitEvent(EVENTS.INVOICES_UPDATED, null);

      // ✅ تصحيح محاسبي: تكلفة القطع (partsCost) مخصومة مسبقاً من مجمل الربح (COGS)
      // ولا يتم تسجيلها كمصروف تشغيلي إضافي لمنع الخصم المزدوج وتجنب تزييف عجز/فائض الوردية النقدية

      // ✅ النقد يظهر في الوردية على الجهاز فوراً؛ الخادم يسجّل حركة الصندوق مع الفاتورة (لا حركة ثانية من الجهاز)
      if (paymentType === 'cash') {
        addSalesToShift(operation.servicePrice, profit, partsCost, selectedCurrency.code, operation.currencyAmount ?? undefined, operationId, drawerShiftId != null);
      }

      // Log activity with detailed information
      if (user) {
        addActivityLog(
          'maintenance',
          user.id,
          profile?.full_name || user.email || 'مستخدم',
          `خدمة صيانة ${paymentType === 'cash' ? 'نقدي' : 'بالدين'} بقيمة ${formatMoney(servicePrice)} للعميل ${effectiveName} - نوع الخدمة: ${getServiceLabel() || 'غير محدد'} - نوع الجهاز: ${getProductLabel() || 'غير محدد'}`,
          {
            invoiceId: invoice.id,
            total: servicePrice,
            customerName: effectiveName,
            paymentType,
            serviceType: getServiceLabel(),
            productType: getProductLabel(),
            partsCost,
            profit,
            description: fullDescription
          }
        );

        if (paymentType === 'debt') {
          addActivityLog(
            'debt_created',
            user.id,
            profile?.full_name || user.email || 'مستخدم',
            `تم إنشاء دين صيانة للعميل ${effectiveName} بقيمة ${formatMoney(servicePrice)}`,
            { invoiceId: invoice.id, amount: servicePrice, customerName: effectiveName }
          );
        }
      }

      // Play appropriate sound
      if (paymentType === 'cash') {
        playSaleComplete();
      } else {
        playDebtRecorded();
      }

      toast.success(paymentType === 'cash'
        ? t('maintenance.cashRecorded')
        : t('maintenance.debtRecorded')
      );

      setShowCashDialog(false);
      setShowDebtDialog(false);
      resetForm();
    } catch (error) {
      console.error('[MaintenancePanel] Error saving:', error);
      toast.error(error instanceof Error && error.message ? error.message : 'حدث خطأ أثناء الحفظ');
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleShareInvoiceImage = async () => {
    if (!validateForm()) return;

    const storeSettings = getStoreSettings();
    const currentDate = new Date().toLocaleDateString('ar-SA');
    const fullDescription = [getServiceLabel(), getProductLabel(), description].filter(Boolean).join(' - ');

    const shareData: InvoiceShareData = {
      id: `MNT-${Date.now().toString().slice(-6)}`,
      storeName: storeSettings.name,
      storePhone: storeSettings.phone,
      storeAddress: storeSettings.address,
      storeLogo: storeSettings.logo,
      customerName: getEffectiveCustomerName(),
      customerPhone: customerPhone || undefined,
      date: currentDate,
      items: [{
        name: fullDescription || 'خدمة صيانة',
        quantity: 1,
        unitPrice: servicePriceInCurrency,
        total: servicePriceInCurrency,
      }],
      subtotal: servicePriceInCurrency,
      total: servicePriceInCurrency,
      currencySymbol: effectiveCurrencySymbol,
      paymentType: 'cash',
      type: 'maintenance',
      serviceDescription: fullDescription,
    };

    const success = await shareInvoice(shareData);
    if (success) {
      toast.success('تم فتح نافذة المشاركة');
    }
  };

  const handleWhatsApp = () => {
    if (!validateForm()) return;

    let storeName = 'PosFlow Store';
    let storeAddress = '';
    let storePhone = '';
    let footer = 'شكراً لتعاملكم معنا!';

    try {
      const settingsRaw = localStorage.getItem('posflow_settings_v1');
      if (settingsRaw) {
        const settings = JSON.parse(settingsRaw);
        storeName = settings.storeSettings?.name || storeName;
        storeAddress = settings.storeSettings?.address || '';
        storePhone = settings.storeSettings?.phone || '';
        footer = settings.printSettings?.footer || footer;
      }
    } catch { /* intentionally empty */ }

    const currentDate = new Date().toLocaleDateString('ar-SA');
    const fullDescription = [getServiceLabel(), getProductLabel(), description].filter(Boolean).join(' - ');

    const message = `╔══════════════════╗
    *${storeName}*
${storeAddress ? `📍 ${storeAddress}` : ''}
${storePhone ? `📞 ${storePhone}` : ''}
╚══════════════════╝

🔧 *فاتورة خدمة صيانة*
📅 ${currentDate}

━━━━━━━━━━━━━━━━━━
👤 *${t('maintenance.customer')}:* ${getEffectiveCustomerName()}
${customerPhone ? `📱 *${t('maintenance.phoneNumber')}:* ${customerPhone}` : ''}
${fullDescription ? `📝 *${t('maintenance.serviceType')}:* ${fullDescription}` : ''}
━━━━━━━━━━━━━━━━━━

💰 *${t('maintenance.total')}:* ${effectiveCurrencySymbol}${formatNumber(servicePriceInCurrency)}

${footer}`;

    const phone = customerPhone?.replace(/[^\d]/g, '');
    const url = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;

    window.open(url, '_blank');
  };

  return (
    <>
      <div className={cn(
        "bg-background flex flex-col h-full shadow-2xl",
        isMobile ? "rounded-t-2xl" : fullWidth ? "" : "border-e border-border"
      )}>
        {/* Header */}
        <div className="p-4 md:p-5 border-b border-border/40 bg-card/50">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 md:w-5 md:h-5 text-primary" />
              <h2 className="font-bold text-base md:text-lg">{t('maintenance.quickService')}</h2>
            </div>
            {isMobile && onClose && (
              <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('common.close') || 'إغلاق'}>
                <X className="w-4 h-4" />
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-1">{t('maintenance.directBilling')}</p>
        </div>

        {/* Form */}
        <div className={cn(
          "flex-1 overflow-y-auto p-3 md:p-4",
          fullWidth ? "max-w-3xl mx-auto w-full" : ""
        )}>
          <div className={cn(
            "space-y-4",
            fullWidth ? "grid md:grid-cols-2 gap-6" : ""
          )}>
            {/* Left Column - Customer & Service Info */}
            <div className="space-y-4">
              {/* Customer Info */}
              <div className="space-y-3">
                <h3 className="text-sm sm:text-base font-semibold text-foreground">{t('maintenance.customerInfo')}</h3>
                <div>
                  <label className="text-sm font-medium mb-1.5 block">{t('maintenance.customerName')}</label>
                  <div className="relative">
                    <User className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      placeholder={t('maintenance.customerName')}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="ps-10 h-11 bg-background/90 border border-border/50 focus-visible:ring-2 focus-visible:ring-primary/20 rounded-[14px] transition-colors shadow-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-sm font-medium mb-1.5 block">{t('maintenance.phoneNumber')}</label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      type="tel"
                      inputMode="tel"
                      dir="ltr"
                      placeholder="+963 xxx xxx xxx"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value.replace(/[^\d+]/g, ''))}
                      className="ps-10 h-11 bg-background/90 border border-border/50 focus-visible:ring-2 focus-visible:ring-primary/20 rounded-[14px] transition-colors shadow-sm text-start tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Service Details */}
              <div className="space-y-3 pt-3 border-t border-border">
                <h3 className="text-sm sm:text-base font-semibold text-foreground">{t('maintenance.serviceDetails')}</h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div>
                    <label className="text-sm font-medium mb-1.5 block">{t('maintenance.serviceType')}</label>
                    <Select value={serviceType} onValueChange={setServiceType}>
                      <SelectTrigger className="h-11 bg-background/90 border border-border/50 focus-visible:ring-2 focus-visible:ring-primary/20 rounded-[14px] transition-colors shadow-sm">
                        <SelectValue placeholder={t('maintenance.select')} />
                      </SelectTrigger>
                      <SelectContent className="max-h-[min(20rem,60dvh)] overflow-y-auto">
                        {serviceTypes.map(type => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label className="text-sm font-medium mb-1.5 block">{t('maintenance.deviceType')}</label>
                    <Select value={productType} onValueChange={setProductType}>
                      <SelectTrigger className="h-11 bg-background/90 border border-border/50 focus-visible:ring-2 focus-visible:ring-primary/20 rounded-[14px] transition-colors shadow-sm">
                        <SelectValue placeholder={t('maintenance.select')} />
                      </SelectTrigger>
                      <SelectContent className="max-h-[min(20rem,60dvh)] overflow-y-auto">
                        {productTypes.map(type => (
                          <SelectItem key={type.value} value={type.value}>
                            <div className="flex items-center gap-2">
                              <type.icon className="w-4 h-4" />
                              {type.label}
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div>
                  <label className="text-sm font-medium mb-1.5 block">{t('maintenance.description')}</label>
                  <Textarea
                    placeholder="تفاصيل إضافية عن الخدمة..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="bg-background/90 border border-border/50 focus-visible:ring-2 focus-visible:ring-primary/20 rounded-xl transition-colors shadow-sm min-h-20 resize-none p-3"
                  />
                </div>
              </div>
            </div>

            {/* Right Column - Pricing */}
            <div className="space-y-4">
              <div className="space-y-3 pt-3 border-t border-border md:border-t-0 md:pt-0">
                <h3 className="text-sm sm:text-base font-semibold text-foreground">تفاصيل السعر</h3>

                <div>
                  <label className="text-sm font-medium mb-1.5 block">سعر الخدمة (دولار)</label>
                  <div className="relative">
                    <Banknote className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      type="number"
                      dir="ltr"
                      placeholder="0"
                      value={servicePrice || ''}
                      onChange={(e) => setServicePrice(Number(e.target.value))}
                      className="ps-10 h-12 bg-background/90 border border-border/50 focus-visible:ring-2 focus-visible:ring-primary/20 rounded-[14px] transition-colors shadow-sm text-lg font-bold tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-sm font-medium mb-1.5 block">تكلفة القطع (دولار)</label>
                  <div className="relative">
                    <Calculator className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      type="number"
                      dir="ltr"
                      placeholder="0"
                      value={partsCost || ''}
                      onChange={(e) => setPartsCost(Number(e.target.value))}
                      className="ps-10 h-11 bg-background/90 border border-border/50 focus-visible:ring-2 focus-visible:ring-primary/20 rounded-[14px] transition-colors shadow-sm tabular-nums"
                    />
                  </div>
                </div>

                {/* Profit Display */}
                <div className={cn(
                  "p-3 rounded-lg",
                  profit >= 0 ? "bg-success/10" : "bg-destructive/10"
                )}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">{t('maintenance.netProfit')}</span>
                    <span dir="ltr" className={cn(
                      "inline-block text-lg font-bold tabular-nums",
                      profit >= 0 ? "text-success" : "text-destructive"
                    )}>
                      {formatMoney(profit)}
                    </span>
                  </div>
                </div>

                {/* Currency Display */}
                <div className="bg-muted/50 p-3 rounded-lg">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm text-muted-foreground">المجموع بالعملة</span>
                    <Select
                      value={selectedCurrency.code}
                      onValueChange={(code) => {
                        const currency = currencies.find(c => c.code === code);
                        if (currency) onCurrencyChange(currency);
                      }}
                    >
                      <SelectTrigger className="w-auto min-h-11 sm:min-h-9 rounded-[14px] text-xs bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-[min(20rem,60dvh)] overflow-y-auto">
                        {currencies.map(c => (
                          <SelectItem key={c.code} value={c.code}>
                            {c.symbol} {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div dir="ltr" className="inline-block text-xl font-bold tabular-nums">
                    {effectiveCurrencySymbol}{formatNumber(servicePriceInCurrency)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="p-3 md:p-4 border-t border-border space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Button
              onClick={handleCashSale}
              className="bg-success hover:bg-success/90 text-success-foreground"
              disabled={isSaving}
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />}
              نقداً
            </Button>
            <Button
              onClick={handleDebtSale}
              variant="outline"
              className="border-warning text-warning hover:bg-warning/10"
              disabled={isSaving}
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
              بالدين
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={handleShareInvoiceImage} className="text-sm text-primary border-primary/30 hover:bg-primary/10">
              <Share2 className="w-4 h-4" />
              مشاركة الفاتورة
            </Button>
            <Button variant="outline" onClick={handleWhatsApp} className="text-sm">
              <Send className="w-4 h-4" />
              واتساب
            </Button>
          </div>
        </div>
      </div>

      {/* Cash Confirmation Dialog */}
      <Dialog open={showCashDialog} onOpenChange={setShowCashDialog}>
        <DialogContent className="w-[min(calc(100vw-1.5rem),28rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px]">
          <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12">
            <DialogTitle className="flex items-center gap-2">
              <Banknote className="w-5 h-5 text-success shrink-0" />
              تأكيد الدفع النقدي
            </DialogTitle>
            <DialogDescription>
              {`سيتم تسجيل مبلغ ${effectiveCurrencySymbol}${formatNumber(servicePriceInCurrency)} كدفع نقدي`}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="py-4">
            <div className="bg-muted p-3 rounded-xl space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('maintenance.customer')}</span>
                <span className="font-medium">{customerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">الخدمة</span>
                <span className="font-medium">{getServiceLabel() || 'غير محدد'}</span>
              </div>
              <div className="flex justify-between border-t border-border pt-2 mt-2">
                <span className="text-muted-foreground">{t('maintenance.netProfit')}</span>
                <span dir="ltr" className={cn("inline-block font-bold tabular-nums", profit >= 0 ? "text-success" : "text-destructive")}>
                  ${formatNumber(profit)}
                </span>
              </div>
            </div>
          </DialogBody>
          <DialogFooter className="shrink-0 px-4 py-3 sm:px-6 border-t border-border/60">
            <Button variant="outline" size="default" onClick={() => setShowCashDialog(false)} disabled={isSaving}>
              {t('common.cancel')}
            </Button>
            <Button
              size="default"
              onClick={() => confirmSale('cash')}
              className="bg-success hover:bg-success/90 text-success-foreground"
              disabled={isSaving}
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Check className="w-4 h-4 shrink-0" />}
              {t('common.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Debt Confirmation Dialog */}
      <Dialog open={showDebtDialog} onOpenChange={setShowDebtDialog}>
        <DialogContent className="w-[min(calc(100vw-1.5rem),28rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px]">
          <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12">
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-warning shrink-0" />
              تأكيد تسجيل الدين
            </DialogTitle>
            <DialogDescription>
              {isNewCustomer
                ? `سيتم إنشاء عميل جديد باسم ${customerName} وتسجيل دين بمبلغ ${effectiveCurrencySymbol}${formatNumber(servicePriceInCurrency)}`
                : `سيتم إضافة دين بمبلغ ${effectiveCurrencySymbol}${formatNumber(servicePriceInCurrency)} للعميل ${customerName}`
              }
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="py-4">
            <div className="bg-muted p-3 rounded-xl space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('maintenance.customer')}</span>
                <span className="font-medium">{customerName}</span>
              </div>
              {customerPhone && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">الهاتف</span>
                  <span dir="ltr" className="inline-block font-medium tabular-nums">{customerPhone}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('maintenance.debtAmount')}</span>
                <span dir="ltr" className="inline-block font-bold text-warning tabular-nums">{formatMoney(servicePrice)}</span>
              </div>
            </div>
          </DialogBody>
          <DialogFooter className="shrink-0 px-4 py-3 sm:px-6 border-t border-border/60">
            <Button variant="outline" size="default" onClick={() => setShowDebtDialog(false)} disabled={isSaving}>
              {t('common.cancel')}
            </Button>
            <Button
              size="default"
              onClick={() => confirmSale('debt')}
              className="bg-warning hover:bg-warning/90 text-warning-foreground"
              disabled={isSaving}
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Check className="w-4 h-4 shrink-0" />}
              تسجيل الدين
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
