import { capsuleOuter, capsuleOuterScroll, capsuleTrigger, capsuleItem, capsuleActive, capsuleIdle } from '@/components/ui/SegmentedCapsule';
import { PageHeader } from '@/components/layout/PageHeader';
import { CardsGridSkeleton } from '@/components/ui/page-skeleton';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Search,
  Plus,
  User,
  Phone,
  Mail,
  MapPin,
  Edit,
  Trash2,
  Eye,
  CreditCard,
  X,
  Save,
  Loader2,
  FileText,
  ShoppingCart,
  Wrench,
  Share2,
  MoreVertical
} from 'lucide-react';
import { cn, formatNumber, formatCurrency, formatDateTime } from '@/lib/utils';
import { getStoreSettings } from '@/lib/native-print';
import { shareDebtStatement } from '@/lib/native-share';
import { DebtStatementCanvasData } from '@/lib/invoice-canvas-generator';
import { loadDebtsCloud, Debt } from '@/lib/cloud/debts-cloud';
import { getEquivalentCurrencies } from '@/lib/currencies';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from '@/lib/sonner-bridge';
import {
  loadCustomersWithCashierNamesCloud,
  addCustomerCloud,
  updateCustomerCloud,
  deleteCustomerCloud,
  getCustomersStatsCloud,
  Customer
} from '@/lib/cloud/customers-cloud';
import { loadInvoicesCloud, Invoice } from '@/lib/cloud/invoices-cloud';
import {
  loadCustomersStatsMap, customerStatementTotals, invoicePaidAmount, standaloneDebts,
  getCustomerStatsFrom,
  filterCustomerInvoices,
  remainingDebtOf,
} from '@/lib/cloud/customer-stats';
import { useUserRole } from '@/hooks/user-role-context';
import { useLanguage } from '@/hooks/language-context';
import { useCurrency, formatInCurrency } from '@/hooks/use-currency';
import { useMoney } from '@/hooks/use-money';
import { ChevronDown, ChevronUp, Truck } from 'lucide-react';
import { SuppliersDialog } from '@/components/purchases/SuppliersDialog';
import { EVENTS } from '@/lib/events';
import Debts from '@/pages/Debts';
import { CustomerCreditDialog } from '@/components/customers/CustomerCreditDialog';
import { useDeferWhileHidden } from '@/contexts/page-activity-context';

export default function Customers() {
  const deferWhileHidden = useDeferWhileHidden();
  const { t, language } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  // Suppliers live here too (owner request 2026-12-01): debts = what customers owe us and what we owe suppliers.
  const tabParam = searchParams.get('tab');
  const activeTab = tabParam === 'debts' ? 'debts' : tabParam === 'suppliers' ? 'suppliers' : 'customers';

  const handleTabChange = (value: string) => {
    if (value === 'debts' || value === 'suppliers') {
      setSearchParams({ tab: value }, { replace: true });
    } else {
      searchParams.delete('tab');
      setSearchParams(searchParams, { replace: true });
    }
  };
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Dialogs
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [creditCustomer, setCreditCustomer] = useState<{ id: string; name: string } | null>(null);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showViewDialog, setShowViewDialog] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerInvoices, setCustomerInvoices] = useState<Invoice[]>([]);
  const [customerDebts, setCustomerDebts] = useState<Debt[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [expandedInvoices, setExpandedInvoices] = useState<Record<string, boolean>>({});
  const toggleInvoiceExpand = (id: string) =>
    setExpandedInvoices(prev => ({ ...prev, [id]: !prev[id] }));
  const money = useMoney();
  const currencyCode = money.activeCode;
  const exchangeRate = money.activeRate || 1;
  const isNonUsd = currencyCode !== 'USD';

  // Form state
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
  });
  const [showEmbeddedAddDebt, setShowEmbeddedAddDebt] = useState(false);

  const { role } = useUserRole();
  const isOwner = role === 'admin' || role === 'boss';

  // Load customers from cloud
  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      // ✅ للمالك: تحميل مع أسماء الكاشير
      const data = await loadCustomersWithCashierNamesCloud();

      // ✅ مصدر حقيقة واحد: الأرقام تُحسب من الفواتير النشطة
      try {
        const statsMap = await loadCustomersStatsMap();
        setCustomers(
          data.map(c => {
            const s = getCustomerStatsFrom(statsMap, { id: c.id, name: c.name });
            return { ...c, ...s };
          })
        );
      } catch {
        setCustomers(data);
      }
    } catch (error) {
      console.error('Error loading customers:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();

    // Listen for updates (مؤجلة إذا كانت الصفحة مخفية في الخلفية)
    const handleUpdate = () => deferWhileHidden('customers', loadData);
    window.addEventListener(EVENTS.CUSTOMERS_UPDATED, handleUpdate);
    window.addEventListener(EVENTS.APP_REFRESH, handleUpdate);

    return () => {
      window.removeEventListener(EVENTS.CUSTOMERS_UPDATED, handleUpdate);
      window.removeEventListener(EVENTS.APP_REFRESH, handleUpdate);
    };
  }, [loadData, deferWhileHidden]);

  // Auto-open add dialog from URL params
  useEffect(() => {
    if (searchParams.get('action') === 'new') {
      setFormData({ name: '', phone: '', email: '', address: '' });
      setShowAddDialog(true);
      searchParams.delete('action');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const [stats, setStats] = useState({ total: 0, withDebt: 0, totalDebt: 0, totalPurchases: 0 });

  useEffect(() => {
    const loadStats = async () => {
      const s = await getCustomersStatsCloud();
      setStats(s);
    };
    loadStats();
  }, [customers]);

  const filteredCustomers = customers.filter(customer =>
    customer.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    customer.phone.includes(searchQuery)
  );

  const handleAddCustomer = async () => {
    if (isSaving || savingRef.current) return;

    if (!formData.name?.trim() || !formData.phone?.trim()) {
      console.log('Validation Errors - Customers Page:', {
        name: formData.name,
        phone: formData.phone,
        nameEmpty: !formData.name?.trim(),
        phoneEmpty: !formData.phone?.trim()
      });
      toast.error(t('customers.fillRequired'));
      return;
    }

    // ✅ التحقق من عدم تكرار الاسم
    const duplicate = customers.find(c =>
      c.name.toLowerCase().trim() === formData.name.toLowerCase().trim()
    );
    if (duplicate) {
      toast.error(t('customers.nameExists'));
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    try {
      const newCustomer = await addCustomerCloud({
        name: formData.name,
        phone: formData.phone,
        email: formData.email || undefined,
        address: formData.address || undefined,
      });

      if (newCustomer) {
        setShowAddDialog(false);
        setFormData({ name: '', phone: '', email: '', address: '' });
        toast.success(t('customers.addSuccess'));
        import('@/lib/activity-log').then(({ logActivity }) => logActivity('customer_added', `إضافة زبون: ${newCustomer.name}`, { id: newCustomer.id }));
        loadData();
      } else {
        toast.error(t('customers.addFailed'));
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleEditCustomer = async () => {
    if (!selectedCustomer || !formData.name) {
      toast.error(t('customers.fillRequired'));
      return;
    }

    setIsSaving(true);
    const success = await updateCustomerCloud(selectedCustomer.id, {
      name: formData.name,
      phone: formData.phone,
      email: formData.email || undefined,
      address: formData.address || undefined,
    });
    setIsSaving(false);

    if (success) {
      setShowEditDialog(false);
      const editedName = formData.name;
      const editedId = selectedCustomer.id;
      setSelectedCustomer(null);
      toast.success(t('customers.editSuccess'));
      import('@/lib/activity-log').then(({ logActivity }) => logActivity('customer_updated', `تعديل زبون: ${editedName}`, { id: editedId }));
      loadData();
    } else {
      toast.error(t('customers.editFailed'));
    }
  };

  const handleDeleteCustomer = async () => {
    if (!selectedCustomer) return;

    // 🛡️ التحقق الصارم من رصيد الديون قبل السماح بالحذف
    let totalDebt = Number(selectedCustomer.totalDebt) || 0;
    try {
      const statsMap = await loadCustomersStatsMap();
      const stats = getCustomerStatsFrom(statsMap, { id: selectedCustomer.id, name: selectedCustomer.name });
      totalDebt = Math.max(totalDebt, stats.totalDebt || 0);
    } catch {
      toast.error('تعذر التحقق من رصيد العميل قبل الحذف');
      return;
    }

    if (totalDebt > 0) {
      toast.error(`لا يمكن حذف العميل "${selectedCustomer.name}" لوجود ذمم وديون قائمة بقيمة $${totalDebt.toFixed(2)}`);
      setShowDeleteDialog(false);
      return;
    }

    setIsSaving(true);
    const deletedName = selectedCustomer.name;
    const deletedId = selectedCustomer.id;
    const success = await deleteCustomerCloud(selectedCustomer.id);
    setIsSaving(false);

    if (success) {
      setShowDeleteDialog(false);
      setSelectedCustomer(null);
      toast.success(t('customers.deleteSuccess'));
      import('@/lib/activity-log').then(({ logActivity }) => logActivity('customer_deleted', `حذف زبون: ${deletedName}`, { id: deletedId }));
      loadData();
    } else {
      toast.error(t('customers.deleteFailed'));
    }
  };

  const openEditDialog = (customer: Customer) => {
    setSelectedCustomer(customer);
    setFormData({
      name: customer.name,
      phone: customer.phone,
      email: customer.email || '',
      address: customer.address || '',
    });
    setShowEditDialog(true);
  };

  const openViewDialog = async (customer: Customer) => {
    setSelectedCustomer(customer);
    setCustomerInvoices([]);
    setCustomerDebts([]);
    setShowViewDialog(true);

    // ✅ تحميل فواتير وديون العميل الحية (غير المستردة)
    setLoadingInvoices(true);
    try {
      const [allInvoices, allDebts] = await Promise.all([
        loadInvoicesCloud(),
        loadDebtsCloud().catch(() => []),
      ]);
      const matchedInvoices = filterCustomerInvoices(allInvoices, { id: customer.id, name: customer.name });
      const matchedDebts = allDebts.filter(d => !d.isCancelled && (
        customer.id && d.customerId ? d.customerId === customer.id :
          d.customerName ? d.customerName.trim().toLowerCase() === customer.name.trim().toLowerCase() :
            Boolean(customer.phone && d.customerPhone === customer.phone)
      ));
      setCustomerInvoices(matchedInvoices);
      setCustomerDebts(matchedDebts);
    } catch (e) {
      console.error('Error loading customer invoices and debts:', e);
    } finally {
      setLoadingInvoices(false);
    }
  };

  const handleShareStatementImage = async () => {
    if (!selectedCustomer) return;
    const store = getStoreSettings();
    const { totalPurchases, totalDebt, totalPaid } = customerStatementTotals(customerInvoices, customerDebts);

    const dateLocale = language === 'ar' ? 'ar-SA' : language === 'tr' ? 'tr-TR' : language === 'fa' ? 'fa-IR' : language === 'ku' ? 'ckb-IQ' : 'en-US';
    const statementRows = [
      ...customerInvoices.map(inv => {
        const remaining = remainingDebtOf(inv);
        const paid = invoicePaidAmount(inv);
        return {
          id: inv.id,
          date: new Date(inv.createdAt).toLocaleDateString(dateLocale),
          type: inv.status === 'written_off' ? 'دين مشطوب' : inv.paymentMethod === 'digital' && inv.paymentType === 'cash' ? 'بيع إلكتروني' : inv.paymentType === 'cash' ? 'بيع نقدي' : 'بيع آجل',
          total: inv.total,
          paid,
          remaining,
          status: inv.status === 'written_off' ? 'مشطوب' : remaining <= 0 ? 'مسدد' : (paid > 0 ? 'مسدد جزئياً' : 'مستحق'),
        };
      }),
      ...standaloneDebts(customerInvoices, customerDebts).map(d => ({
        id: d.invoiceId,
        date: new Date(d.createdAt).toLocaleDateString(dateLocale),
        type: d.isCashDebt ? 'دين نقدي (سلفة)' : 'رصيد فاتورة غير محملة',
        total: d.totalDebt,
        paid: d.totalPaid,
        remaining: d.isWrittenOff ? 0 : d.remainingDebt,
        status: d.isWrittenOff ? 'مشطوب' : d.remainingDebt <= 0 ? 'مسدد' : (d.totalPaid > 0 ? 'مسدد جزئياً' : 'مستحق'),
      }))
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const statementData: DebtStatementCanvasData = {
      customerName: selectedCustomer.name,
      customerPhone: selectedCustomer.phone,
      date: new Date().toLocaleDateString(dateLocale),
      totalPurchases,
      totalPaid,
      totalDebt,
      currencySymbol: '$',
      transactions: statementRows,
      storeName: store.name,
      storePhone: store.phone,
      storeAddress: store.address,
      storeLogo: store.logo,
    };

    await shareDebtStatement(statementData);
  };

  const openDeleteDialog = (customer: Customer) => {
    setSelectedCustomer(customer);
    setShowDeleteDialog(true);
  };

  return (
    <div className="p-3 sm:p-4 md:p-6 space-y-4 md:space-y-6">
      <PageHeader
        title={activeTab === 'suppliers' ? (language === 'en' ? 'Suppliers' : 'الموردون') : activeTab === 'debts' ? (t('customers.tabDebts' as Parameters<typeof t>[0]) || 'الديون') : (t('customers.tabCustomers' as Parameters<typeof t>[0]) || 'العملاء')}
        icon={activeTab === 'debts' ? <CreditCard className="w-5 h-5" /> : <User className="w-5 h-5" />}
        actions={
          activeTab === 'suppliers' ? undefined : activeTab === 'debts' ? (
            <Button variant="default" size="default" onClick={() => setShowEmbeddedAddDebt(true)}>
              <Plus className="w-4 h-4 shrink-0" />
              <span>{t('debts.addCashDebt')}</span>
            </Button>
          ) : (
            <Button
              variant="default"
              size="default"
              onClick={() => {
                setFormData({ name: '', phone: '', email: '', address: '' });
                setShowAddDialog(true);
              }}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{t('customers.addCustomer')}</span>
            </Button>
          )
        }
      />

      {/* Top Navigation Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full space-y-4">
        <div className="flex items-center justify-between gap-2">
          <TabsList className={capsuleOuter}>
              <TabsTrigger
                value="customers"
                className={capsuleTrigger}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                <span>{t('customers.tabCustomers' as Parameters<typeof t>[0]) || 'العملاء'}</span>
              </TabsTrigger>
              <TabsTrigger
                value="debts"
                className={capsuleTrigger}
              >
                <CreditCard className="w-3.5 h-3.5 shrink-0" />
                <span>{t('customers.tabDebts' as Parameters<typeof t>[0]) || 'الديون'}</span>
              </TabsTrigger>
              <TabsTrigger value="suppliers" className={capsuleTrigger}>
                <Truck className="w-3.5 h-3.5 shrink-0" />
                <span>{language === 'en' ? 'Suppliers' : 'الموردون'}</span>
              </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="customers" className="space-y-4 m-0">
          {/* Compact Stats Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 text-center select-none">
            <div className="bg-card py-2.5 px-2 rounded-xl border border-border shadow-xs">
              <span className="text-xs text-muted-foreground font-medium block truncate">{t('customers.total')}</span>
              <span dir="ltr" className="inline-block tabular-nums text-sm font-bold text-foreground">{stats.total}</span>
            </div>
            <div className="bg-card py-2.5 px-2 rounded-xl border border-border shadow-xs">
              <span className="text-xs text-warning font-medium block truncate">{t('customers.debtors')}</span>
              <span dir="ltr" className="inline-block tabular-nums text-sm font-bold text-warning">{stats.withDebt}</span>
            </div>
            <div className="bg-card py-2.5 px-2 rounded-xl border border-border shadow-xs">
              <span className="text-xs text-muted-foreground font-medium block truncate">{t('customers.debts')}</span>
              <span dir="ltr" className="inline-block tabular-nums text-sm font-bold text-destructive font-mono whitespace-nowrap">{formatCurrency(stats.totalDebt)}</span>
            </div>
            <div className="bg-card py-2.5 px-2 rounded-xl border border-border shadow-xs">
              <span className="text-xs text-muted-foreground font-medium block truncate">{t('customers.purchases')}</span>
              <span dir="ltr" className="inline-block tabular-nums text-sm font-bold text-success font-mono whitespace-nowrap">{formatCurrency(stats.totalPurchases)}</span>
            </div>
          </div>

          {/* Search & Counter */}
          <div className="space-y-2">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                type="text"
                placeholder={t('customers.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="ps-9 pe-3 bg-card border-border shadow-xs"
              />
            </div>
            <div className="flex items-center justify-between text-muted-foreground text-xs px-1 font-semibold">
              <span>{language === 'en' ? 'Customers list' : 'قائمة العملاء'}</span>
              <span className="font-mono"><span dir="ltr" className="inline-block tabular-nums">{filteredCustomers.length}</span> {language === 'en' ? 'customers' : 'عملاء'}</span>
            </div>
          </div>

          {/* Customers Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {isLoading && customers.length === 0 ? (
              <CardsGridSkeleton count={6} className="col-span-full" />
            ) : filteredCustomers.length === 0 ? (
              <div className="col-span-full flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20">
                <User className="w-12 h-12 text-muted-foreground/50 mb-3" />
                <p className="text-sm sm:text-base font-semibold text-foreground">لا يوجد عملاء مطابقين للبحث</p>
              </div>
            ) : (
              filteredCustomers.map((customer) => (
                <div
                  key={customer.id}
                  onClick={() => openViewDialog(customer)}
                  className="bg-card rounded-2xl p-3 border border-border shadow-xs relative hover:border-primary/40 active:scale-[0.99] transition-[border-color,transform] cursor-pointer select-none"
                >
                  {/* Top-End Options Menu */}
                  <div className="absolute start-2 top-2 z-10" onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={t('common.actions') || 'خيارات'}>
                          <MoreVertical className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-48 text-xs font-bold">
                        <DropdownMenuItem onClick={() => openViewDialog(customer)} className="justify-between cursor-pointer">
                          <span>كشف الحساب والفواتير</span>
                          <Eye className="w-4 h-4 text-muted-foreground" />
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => openEditDialog(customer)} className="justify-between cursor-pointer">
                          <span>{t('common.edit')}</span>
                          <Edit className="w-4 h-4 text-muted-foreground" />
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => {
                          setSelectedCustomer(customer);
                          handleShareStatementImage();
                        }} className="justify-between cursor-pointer">
                          <span>مشاركة كشف الحساب</span>
                          <Share2 className="w-4 h-4 text-muted-foreground" />
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setCreditCustomer({ id: customer.id, name: customer.name })} className="justify-between cursor-pointer">
                          <span>الرصيد وحد الائتمان</span>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => openDeleteDialog(customer)} className="justify-between text-destructive cursor-pointer">
                          <span>{t('common.delete')}</span>
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  {/* Header Row: Customer Name & Status Badges */}
                  <div className="flex items-center gap-2 ps-12 flex-wrap min-w-0">
                    <span className="font-bold text-foreground text-sm truncate max-w-full" title={customer.name}>{customer.name}</span>
                    {customer.totalDebt > 0 ? (
                      <Badge variant="outline" className="bg-destructive/15 text-destructive border-destructive/30">
                        {t('customers.debtor')}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="bg-success/15 text-success border-success/30">
                        {language === 'en' ? 'Settled' : 'خالص'}
                      </Badge>
                    )}
                    {isOwner && customer.cashierName && (
                      <Badge variant="secondary">
                        👤 {customer.cashierName}
                      </Badge>
                    )}
                  </div>

                  {/* Contact Meta Row */}
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs">
                    <span className="bg-muted text-muted-foreground font-mono px-1.5 py-0.5 rounded font-semibold inline-block tabular-nums" dir="ltr">
                      📞 {customer.phone}
                    </span>
                    <span className="text-muted-foreground text-xs flex items-center gap-1 font-medium">
                      <span>🛒</span>
                      <span><span dir="ltr" className="inline-block tabular-nums">{customer.invoiceCount}</span> {t('customers.invoices')}</span>
                    </span>
                    {customer.address && (
                      <span className="text-muted-foreground text-xs truncate max-w-[9.3rem]">
                        📍 {customer.address}
                      </span>
                    )}
                  </div>

                  {/* Financial Summary Box */}
                  <div className="mt-2.5 pt-2 border-t border-dashed border-border flex items-end justify-between">
                    <div className="text-xs text-muted-foreground space-y-0.5 min-w-0">
                      <div className="font-medium text-muted-foreground">
                        {t('customers.purchases')}: <span dir="ltr" className="inline-block tabular-nums font-mono font-bold text-foreground whitespace-nowrap">${Number(customer.totalPurchases || 0).toFixed(2)}</span>
                      </div>
                    </div>
                    <div className="text-end whitespace-nowrap shrink-0">
                      <span className="text-xs text-muted-foreground block font-sans">{t('customers.debts')}</span>
                      <div className="flex flex-col items-end gap-0.5">
                        {/* القيمة الأساسية الثابتة بالدولار */}
                        <span
                          dir="ltr"
                          className={cn(
                            "inline-block tabular-nums text-sm font-bold font-mono whitespace-nowrap",
                            customer.totalDebt > 0 ? "text-destructive" : "text-success"
                          )}
                        >
                          ${Number(customer.totalDebt || 0).toFixed(2)}
                        </span>
                        {/* العملات الموازية المفعلة */}
                        {customer.totalDebt > 0 && (
                          <div className="flex items-center gap-1 mt-0.5 flex-wrap justify-end">
                            {getEquivalentCurrencies(customer.totalDebt).equivalents.map(eq => (
                              <span key={eq.code} dir="ltr" className="inline-block tabular-nums text-[11px] font-mono px-1.5 py-0.5 bg-muted/80 text-muted-foreground rounded font-semibold">
                                ≈ {eq.formatted}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </TabsContent>

        <TabsContent value="debts" className="m-0 space-y-4">
          <Debts embedded onAddDebt={showEmbeddedAddDebt} onAddDebtChange={setShowEmbeddedAddDebt} />
        </TabsContent>

        <TabsContent value="suppliers" className="m-0 space-y-4">
          {activeTab === 'suppliers' && <SuppliersDialog embedded open onOpenChange={() => {}} />}
        </TabsContent>
      </Tabs>

      {/* Add Customer Dialog */}
      <CustomerCreditDialog customer={creditCustomer} isOwner={isOwner} onOpenChange={(o) => { if (!o) setCreditCustomer(null); }} />
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent
          className="w-[min(calc(100vw-1.5rem),32rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px] gap-0 bg-card border border-border shadow-2xl"
          onPointerDownOutside={(e) => { if (isSaving || formData.name || formData.phone || formData.email || formData.address) e.preventDefault(); }}
          onEscapeKeyDown={(e) => { if (isSaving || formData.name || formData.phone || formData.email || formData.address) e.preventDefault(); }}
        >
          <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12">
            <DialogTitle className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-primary shrink-0" />
              <span>{t('customers.addCustomer')}</span>
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.name')} *</label>
              <Input
                placeholder={t('customers.name')}
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.phone')} *</label>
              <Input
                type="tel"
                inputMode="tel"
                dir="ltr"
                placeholder="+963 xxx xxx xxx"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value.replace(/[^\d+]/g, '') })}
                className="text-start font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.email')}</label>
              <Input
                type="email"
                dir="ltr"
                placeholder="email@example.com"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="text-start"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.address')}</label>
              <Input
                placeholder={t('customers.address')}
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              />
            </div>
          </DialogBody>
          <DialogFooter className="shrink-0 px-4 py-3 sm:px-6 border-t border-border/60">
            <Button variant="outline" size="default" onClick={() => setShowAddDialog(false)} disabled={isSaving}>
              {t('common.cancel')}
            </Button>
            <Button variant="default" size="default" onClick={handleAddCustomer} disabled={isSaving}>
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{isSaving ? 'جاري الحفظ...' : t('common.save')}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Customer Dialog */}
      <Dialog open={showEditDialog} onOpenChange={setShowEditDialog}>
        <DialogContent
          className="w-[min(calc(100vw-1.5rem),32rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px] gap-0 bg-card border border-border shadow-2xl"
          onPointerDownOutside={(e) => { if (isSaving) e.preventDefault(); }}
          onEscapeKeyDown={(e) => { if (isSaving) e.preventDefault(); }}
        >
          <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12">
            <DialogTitle className="flex items-center gap-2">
              <Edit className="w-4 h-4 text-primary shrink-0" />
              <span>{t('customers.editCustomer')}</span>
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.name')} *</label>
              <Input
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.phone')} *</label>
              <Input
                type="tel"
                inputMode="tel"
                dir="ltr"
                placeholder="+963 xxx xxx xxx"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value.replace(/[^\d+]/g, '') })}
                className="text-start font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.email')}</label>
              <Input
                type="email"
                dir="ltr"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="text-start"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold block text-foreground">{t('customers.address')}</label>
              <Input
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              />
            </div>
          </DialogBody>
          <DialogFooter className="shrink-0 px-4 py-3 sm:px-6 border-t border-border/60">
            <Button variant="outline" size="default" onClick={() => setShowEditDialog(false)} disabled={isSaving}>
              {t('common.cancel')}
            </Button>
            <Button variant="default" size="default" onClick={handleEditCustomer} disabled={isSaving}>
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{t('common.save')}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Customer Dialog - كشف حساب تفصيلي */}
      <Dialog open={showViewDialog} onOpenChange={setShowViewDialog}>
        <DialogContent className="w-[min(calc(100vw-1.5rem),42rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px] gap-0 border border-border bg-card text-card-foreground shadow-2xl">
          <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12 bg-muted/30">
            <DialogTitle className="flex items-center gap-2">
              <User className="w-4 h-4 text-primary shrink-0" />
              <span>كشف حساب: {selectedCustomer?.name}</span>
            </DialogTitle>
          </DialogHeader>
          {selectedCustomer && (
            <DialogBody className="space-y-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 md:w-14 md:h-14 rounded-full bg-gradient-primary flex items-center justify-center flex-shrink-0">
                  <span className="text-xl font-bold text-primary-foreground">
                    {selectedCustomer.name.charAt(0)}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-semibold text-foreground">{selectedCustomer.name}</h3>
                  <div className="flex items-center gap-3 text-xs md:text-sm text-muted-foreground mt-0.5 flex-wrap">
                    <span className="flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5" />
                      <span dir="ltr" className="inline-block tabular-nums">{selectedCustomer.phone}</span>
                    </span>
                    {selectedCustomer.address && (
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5" />
                        {selectedCustomer.address}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* ✅ إحصائيات حية محسوبة من الفواتير والديون */}
              {(() => {
                const { totalPurchases, totalDebt, totalPaid } = customerStatementTotals(customerInvoices, customerDebts);

                return (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                    <div className="bg-muted rounded-xl p-3 text-center">
                      <p className="text-xs text-muted-foreground">إجمالي المشتريات</p>
                      <p className="text-base md:text-xl font-bold text-primary">
                        <span dir="ltr" className="inline-block tabular-nums">{formatCurrency(totalPurchases)}</span>
                      </p>
                    </div>
                    <div className="bg-muted rounded-xl p-3 text-center">
                      <p className="text-xs text-muted-foreground">إجمالي المسدد</p>
                      <p className="text-base md:text-xl font-bold text-success">
                        <span dir="ltr" className="inline-block tabular-nums">{formatCurrency(totalPaid)}</span>
                      </p>
                    </div>
                    <div className="bg-muted rounded-xl p-3 text-center">
                      <p className="text-xs text-muted-foreground">الديون المستحقة</p>
                      <p className={cn(
                        "text-base md:text-xl font-bold",
                        totalDebt > 0 ? "text-destructive" : "text-success"
                      )}>
                        <span dir="ltr" className="inline-block tabular-nums">{formatCurrency(totalDebt)}</span>
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* ✅ جدول كشف الحساب التفصيلي */}
              <div>
                <h4 className="text-sm font-semibold mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-primary" />
                    كشف الحساب التفصيلي (الفواتير والديون)
                  </span>
                  {loadingInvoices && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
                </h4>

                {(() => {
                  const statementItems = [
                    ...customerInvoices.map(inv => {
                      const remaining = remainingDebtOf(inv);
                      const paid = invoicePaidAmount(inv);
                      return {
                        id: inv.id,
                        date: inv.createdAt,
                        type: inv.status === 'written_off' ? 'دين مشطوب' : inv.paymentMethod === 'digital' && inv.paymentType === 'cash' ? 'بيع إلكتروني' : inv.paymentType === 'cash' ? 'بيع نقدي' : 'بيع آجل',
                        paymentType: inv.paymentType,
                        total: inv.total,
                        paid,
                        remaining,
                        status: inv.status === 'written_off' ? 'مشطوب' : remaining <= 0 ? 'fully_paid' : (paid > 0 ? 'partially_paid' : 'due'),
                        items: inv.items || [],
                      };
                    }),
                    ...standaloneDebts(customerInvoices, customerDebts).map(d => ({
                      id: d.invoiceId,
                      date: d.createdAt,
                      type: !d.isCashDebt ? 'رصيد فاتورة غير محملة' : d.isWrittenOff ? 'سلفة مشطوبة' : 'سلفة نقدية',
                      paymentType: 'cash_debt',
                      total: d.totalDebt,
                      paid: d.totalPaid,
                      remaining: d.isWrittenOff ? 0 : d.remainingDebt,
                      status: d.isWrittenOff ? 'مشطوب' : d.remainingDebt <= 0 ? 'fully_paid' : (d.totalPaid > 0 ? 'partially_paid' : 'due'),
                    }))
                  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

                  if (!loadingInvoices && statementItems.length === 0) {
                    return (
                      <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20">
                        <FileText className="w-12 h-12 text-muted-foreground/50 mb-3" />
                        <p className="text-sm sm:text-base font-semibold text-foreground">لا توجد حركات مسجلة لهذا العميل</p>
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-2 max-h-72 overflow-y-auto border rounded-xl divide-y">
                      {statementItems.map((item, idx) => {
                        const isExpanded = !!expandedInvoices[item.id];
                        const itemExt = item as typeof item & { items?: Array<{ name?: string; quantity?: number; price?: number }>; exchangeRate?: number; exchange_rate?: number; currencyCode?: string; currency_code?: string };
                        const hasItems = itemExt.items && itemExt.items.length > 0;
                        const itemRate = itemExt.exchangeRate ?? itemExt.exchange_rate ?? exchangeRate;
                        const itemCode = itemExt.currencyCode ?? itemExt.currency_code ?? currencyCode;
                        const itemIsNonUsd = itemCode !== 'USD';
                        return (
                          <div key={`${item.id}-${idx}`} className="p-3 bg-card hover:bg-muted/30 transition-colors text-xs flex flex-col gap-1.5">
                            <div 
                              className={cn("flex items-center justify-between select-none", hasItems && "cursor-pointer")}
                              onClick={() => hasItems && toggleInvoiceExpand(item.id)}
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <span dir="ltr" className="inline-block tabular-nums font-mono font-bold text-foreground">{item.id}</span>
                                <Badge
                                  variant={item.paymentType === 'cash' ? 'default' : 'destructive'}
                                >
                                  {item.type}
                                </Badge>
                                {hasItems && (
                                  <span className="text-xs text-primary flex items-center gap-0.5 font-medium">
                                    {itemExt.items?.length} أصناف
                                    {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                  </span>
                                )}
                              </div>
                              <span className="inline-block tabular-nums text-muted-foreground" dir="ltr">
                                {formatDateTime(new Date(item.date))}
                              </span>
                            </div>

                            <div className="grid grid-cols-3 gap-2 pt-1 text-center bg-muted/50 rounded-lg p-1.5">
                              <div>
                                <span className="text-xs text-muted-foreground block">الإجمالي</span>
                                <span dir="ltr" className="inline-block tabular-nums font-bold text-foreground">{formatInCurrency(item.total, itemCode, itemRate).formatted}</span>
                                {itemIsNonUsd && <span dir="ltr" className="inline-block tabular-nums text-[11px] text-muted-foreground font-mono block">{formatInCurrency(item.total, itemCode, itemRate).usdEquivalent}</span>}
                              </div>
                              <div>
                                <span className="text-xs text-muted-foreground block">المدفوع</span>
                                <span dir="ltr" className="inline-block tabular-nums font-bold text-success">{formatInCurrency(item.paid, itemCode, itemRate).formatted}</span>
                                {itemIsNonUsd && <span dir="ltr" className="inline-block tabular-nums text-[11px] text-muted-foreground font-mono block">{formatInCurrency(item.paid, itemCode, itemRate).usdEquivalent}</span>}
                              </div>
                              <div>
                                <span className="text-xs text-muted-foreground block">المتبقي</span>
                                <span dir="ltr" className={cn(
                                  "inline-block tabular-nums font-bold",
                                  item.remaining > 0 ? "text-destructive" : "text-success"
                                )}>
                                  {formatInCurrency(item.remaining, itemCode, itemRate).formatted}
                                </span>
                                {itemIsNonUsd && <span dir="ltr" className="inline-block tabular-nums text-[11px] text-muted-foreground font-mono block">{formatInCurrency(item.remaining, itemCode, itemRate).usdEquivalent}</span>}
                              </div>
                            </div>

                            {/* Accordion content: Items breakdown */}
                            {isExpanded && hasItems && (
                              <div className="mt-2 pt-2 border-t border-border/50 space-y-1.5 bg-muted/30 p-2.5 rounded-lg animate-in fade-in-50 duration-200">
                                <div className="text-xs font-semibold text-muted-foreground flex justify-between border-b border-border/40 pb-1">
                                  <span>الصنف</span>
                                  <div className="flex gap-4">
                                    <span>الكمية × السعر</span>
                                    <span>الإجمالي</span>
                                  </div>
                                </div>
                                {itemExt.items?.map((prod, pIdx: number) => (
                                  <div key={pIdx} className="text-xs flex items-center justify-between py-0.5">
                                    <span className="font-medium text-foreground">{prod.name}</span>
                                    <div className="flex items-center gap-4 font-mono text-xs">
                                      <span dir="ltr" className="inline-block tabular-nums text-muted-foreground">{prod.quantity} × {formatInCurrency(prod.price, itemCode, itemRate).formatted}</span>
                                      <span dir="ltr" className="inline-block tabular-nums font-bold text-foreground">{formatInCurrency((prod.quantity || 1) * (prod.price || 0), itemCode, itemRate).formatted}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {selectedCustomer.lastPurchase && (
                <div className="text-xs text-muted-foreground text-center pt-1">
                  آخر عملية شراء: <span dir="ltr" className="inline-block tabular-nums">{selectedCustomer.lastPurchase}</span>
                </div>
              )}
            </DialogBody>
          )}
          <DialogFooter className="shrink-0 px-4 py-3 sm:px-6 border-t border-border/60">
            <Button variant="outline" size="default" onClick={() => setShowViewDialog(false)}>
              {t('common.close') || 'إغلاق'}
            </Button>
            <Button variant="default" size="default" onClick={handleShareStatementImage}>
              <Share2 className="w-4 h-4" />
              <span>مشاركة كصورة</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>تأكيد الحذف</AlertDialogTitle>
            <AlertDialogDescription>
              هل أنت متأكد من حذف العميل "{selectedCustomer?.name}"؟ لا يمكن التراجع عن هذا الإجراء.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteCustomer}
              disabled={isSaving}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
