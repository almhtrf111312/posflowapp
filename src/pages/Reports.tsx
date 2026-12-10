import { useState, useMemo, useCallback, useEffect, lazy, Suspense } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useLicense } from '@/hooks/license-context';
import { SubscriptionLockNotice } from '@/components/license/SubscriptionLockNotice';
import { useDeferWhileHidden, usePageActivity } from '@/contexts/page-activity-context';
import {
  BarChart3,
  BookOpen,
  TrendingUp,
  ShoppingCart,
  Users,
  UsersRound,
  Calendar,
  Download,
  FileText,
  PieChart,
  ArrowUpRight,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  Wallet,
  Banknote,
  Receipt,
  MessageCircle,
  ClipboardList,
  Truck,
  Loader2,
  Package,
  Activity,
  PackageSearch,
  Search,
  Filter,
  Sun,
  Moon,
  Menu,
  Flame,
  X,
  FileSpreadsheet,
  Clock,
  ShoppingBag,
  Coins,
  Lock,
  UserCheck,
  ClipboardCheck,
  SlidersHorizontal,
  Sparkles,
  CreditCard,
  Undo2,
  GitCompare,
  Scale,
  DollarSign,
  AlertTriangle,
  ArrowDownUp
} from 'lucide-react';
import { toLocalDateString, isDateInRange, getDatePresetRange, getTodayLocal } from '@/lib/date-utils';
import { cn, formatNumber, formatMoney, formatReportAmount } from '@/lib/utils';
import { getReportCurrency } from '@/lib/currencies';
import { getCurrencyDef, roundForCurrency, round8 } from '@/lib/money-engine';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/sonner-bridge';
import { useTheme } from '@/hooks/theme-context';
import { loadInvoicesCloud, loadCachedInvoicesSync, Invoice, isValidActiveInvoice } from '@/lib/cloud/invoices-cloud';
import { loadProductsCloud, loadProductsLocalFirst, Product } from '@/lib/cloud/products-cloud';
import { loadCustomersCloud, loadCustomersLocally, Customer } from '@/lib/cloud/customers-cloud';
import { loadPartnersCloud, loadPartnersLocally, Partner } from '@/lib/cloud/partners-cloud';
import { loadCategoriesCloud, loadCategoriesLocally, Category } from '@/lib/cloud/categories-cloud';
import { loadExpensesCloud, loadExpensesForReportsCloud, loadExpensesLocally, Expense } from '@/lib/cloud/expenses-cloud';
import { loadDebtsCloud, loadDebtsLocally, Debt } from '@/lib/cloud/debts-cloud';
import { computeProfitSummary, realizedProfitToDate, expenseIsCounted, isCountedAsOf, type ProfitEngineInput } from '@/lib/profit-engine';
import { buildPartnerStatement } from '@/lib/partner-statement';
import { invoiceGrossSales, isSalesInvoice, ledgerByDay, ledgerTotal, invoiceReportProfit, productSalesRows, isReportDay, reportInvoiceSet, customerSalesRows, cashierPerformanceRows, dailyClosingResult, previousPeriodRange, salesGrowthPercent, matchesDebtStatusFilter, periodHasMoney, salesExportRows } from '@/lib/report-metrics';
import { invoicesLink } from '@/lib/report-links';
import { useUserRole } from '@/hooks/user-role-context';
import { loadProfitLedgerCloud, loadProfitLedgerLocally, onProfitLedgerChange, partialRefundsForEngine, withProfitSnapshots, type ProfitLedger } from '@/lib/cloud/profit-ledger-cloud';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
const PartnerProfitDetailedReport = lazy(() => import('@/components/reports/PartnerProfitDetailedReport').then(m => ({ default: m.PartnerProfitDetailedReport })));
const ProfitTrendChart = lazy(() => import('@/components/reports/ProfitTrendChart').then(m => ({ default: m.ProfitTrendChart })));
const ProductProfitReport = lazy(() => import('@/components/reports/AnalyticsReports').then(m => ({ default: m.ProductProfitReport })));
const ReceivablesAgingReport = lazy(() => import('@/components/reports/AnalyticsReports').then(m => ({ default: m.ReceivablesAgingReport })));
const ReturnsDiscountsReport = lazy(() => import('@/components/reports/AnalyticsReports').then(m => ({ default: m.ReturnsDiscountsReport })));
const TaxSummaryReport = lazy(() => import('@/components/reports/AnalyticsReports').then(m => ({ default: m.TaxSummaryReport })));
const SlowMovingStockReport = lazy(() => import('@/components/reports/AnalyticsReports').then(m => ({ default: m.SlowMovingStockReport })));
const PurchaseInvoicesReport = lazy(() => import('@/components/reports/PurchaseInvoicesReport').then(m => ({ default: m.PurchaseInvoicesReport })));
const DebtsReport = lazy(() => import('@/components/reports/DebtsReport').then(m => ({ default: m.DebtsReport })));
const CashierPerformanceReport = lazy(() => import('@/components/reports/CashierPerformanceReport').then(m => ({ default: m.CashierPerformanceReport })));
const MaintenanceReport = lazy(() => import('@/components/reports/MaintenanceReport').then(m => ({ default: m.MaintenanceReport })));
const DailyClosingReport = lazy(() => import('@/components/reports/DailyClosingReport').then(m => ({ default: m.DailyClosingReport })));
const PeriodClosingPanel = lazy(() => import('@/components/reports/PeriodClosingPanel').then(m => ({ default: m.PeriodClosingPanel })));
const DebtWriteoffsReport = lazy(() => import('@/components/reports/DebtWriteoffsReport').then(m => ({ default: m.DebtWriteoffsReport })));
const LibraryReport = lazy(() => import('@/components/reports/LibraryReport').then(m => ({ default: m.LibraryReport })));
import { downloadJSON } from '@/lib/file-download';
import { loadPurchaseInvoicesCloud, loadPurchaseInvoicesLocally, type PurchaseInvoice } from '@/lib/cloud/purchase-invoices-cloud';
import {
  exportInvoicesToExcel,
  exportProductsToExcel,
  exportExpensesToExcel,
  exportPartnersToExcel,
  exportCustomersToExcel,
  exportSalesReportToExcel,
  exportToExcel,
} from '@/lib/excel-export';
import {
  exportInvoicesToPDF,
  exportProductsToPDF,
  exportExpensesToPDF,
  exportPartnersToPDF,
  exportCustomersToPDF,
  exportToPDF,
} from '@/lib/pdf-export';
import { useLanguage } from '@/hooks/language-context';
import { EVENTS } from '@/lib/events';
import { getCurrentStoreType, getVisibleSections, isNoInventoryMode } from '@/lib/store-type-config';
import { ReportFiltersBar, ReportFilters } from '@/components/reports/ReportFiltersBar';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ProductMovementReport } from '@/components/reports/ProductMovementReport';
import { InventoryStockReport } from '@/components/reports/InventoryStockReport';
import { InventoryValueReport } from '@/components/reports/InventoryValueReport';
import { TopProductsReport } from '@/components/reports/TopProductsReport';
import { SalesDetailedReport } from '@/components/reports/SalesDetailedReport';
import { StockDiscrepancyReport } from '@/components/reports/StockDiscrepancyReport';
import { PageHeader } from '@/components/layout/PageHeader';
import { ReportCurrencyBanner } from '@/components/reports/ReportCurrencyBanner';

export type ReportDisplayMode = 'smart' | 'professional';
const REPORT_DISPLAY_MODE_KEY = 'posflow_reports_display_mode_v1';

function readReportDisplayMode(): ReportDisplayMode {
  return 'smart';
}

export interface ReportEntry {
  id: string;
  category: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  availability?: 'ready' | 'planned' | 'needs-data';
  unavailableReasonKey?: string;
}

// التجربة المجانية لا تصل إلى التقارير: نعرض رسالة الاشتراك بدل المحتوى
export default function Reports() {
  const { isTrial, role } = useLicense();
  const { isRTL } = useLanguage();
  if (isTrial && role !== 'boss') {
    return <SubscriptionLockNotice sectionName={!isRTL ? "Reports" : "التقارير"} />;
  }
  return <ReportsContent />;
}

function ReportsContent() {
  const navigate = useNavigate();
  const { isActive: isPageActive } = usePageActivity();
  const deferWhileHidden = useDeferWhileHidden();
  const { t, isRTL } = useLanguage();
  const isEn = !isRTL;
  const { isAdmin: isStoreOwnerRole, isBoss: isBossRole } = useUserRole();
  const [searchParams] = useSearchParams();
  const storeType = getCurrentStoreType();
  const noInventory = isNoInventoryMode();
  const visibleSections = getVisibleSections(storeType);

  const { mode, setMode } = useTheme();
  const [reportDisplayMode, setReportDisplayMode] = useState<ReportDisplayMode>(readReportDisplayMode);
  const [activeReport, setActiveReport] = useState('sales');

  useEffect(() => {
    try {
      localStorage.setItem(REPORT_DISPLAY_MODE_KEY, reportDisplayMode);
    } catch {
      // optional UI preference; silent catch
    }
  }, [reportDisplayMode]);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [salesViewMode, setSalesViewMode] = useState<'summary' | 'detailed'>('summary');
  const [viewTab, setViewTab] = useState<'summary' | 'detailed' | 'comprehensive'>('summary');
  const [datePreset, setDatePreset] = useState<'today' | 'yesterday' | 'week' | 'month' | 'custom'>('month');
  const [isAllReportsModalOpen, setIsAllReportsModalOpen] = useState(false);
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);
  const [showCustomDateModal, setShowCustomDateModal] = useState(false);
  const [selectedDayDate, setSelectedDayDate] = useState<string | null>(null);
  const [stockViewMode, setStockViewMode] = useState<'audit' | 'discrepancy'>('audit');
  const [isLoading, setIsLoading] = useState(true);
  const [, setCurrencyTick] = useState(0);

  useEffect(() => {
    const handleSettingsUpdated = () => setCurrencyTick(t => t + 1);
    window.addEventListener(EVENTS.SETTINGS_UPDATED, handleSettingsUpdated as EventListener);
    return () => window.removeEventListener(EVENTS.SETTINGS_UPDATED, handleSettingsUpdated as EventListener);
  }, []);

  // Unified filters state
  const [filters, setFilters] = useState<ReportFilters>({
    dateRange: getDatePresetRange('last30'),
    search: '',
    status: 'all',
    cashierId: 'all',
    warehouseId: 'all',
    category: 'all',
    paymentType: 'all',
  });

  const dateRange = filters.dateRange;
  // Review of 1.5.307 (Gemini D): a day picked in another period no longer sticks to the daily closing card; the card and
  // the daily closing report below share ONE day (the picked day, else the last day of the range)
  useEffect(() => { setSelectedDayDate(null); }, [dateRange.from, dateRange.to]);
  const closingDay = selectedDayDate || dateRange.to || getTodayLocal();

  const handleDatePreset = (preset: 'today' | 'yesterday' | 'week' | 'month' | 'custom') => {
    setDatePreset(preset);
    if (preset === 'today' || preset === 'yesterday' || preset === 'week' || preset === 'month') {
      setFilters(prev => ({ ...prev, dateRange: getDatePresetRange(preset) }));
    } else if (preset === 'custom') {
      setShowCustomDateModal(true);
    }
  };

  // Cloud data state
  const [cloudInvoices, setCloudInvoices] = useState<Invoice[]>([]);
  const [cloudProducts, setCloudProducts] = useState<Product[]>([]);
  const [cloudCustomers, setCloudCustomers] = useState<Customer[]>([]);
  const [cloudPartners, setCloudPartners] = useState<Partner[]>([]);
  const [cloudCategories, setCloudCategories] = useState<Category[]>([]);
  const [cloudExpenses, setCloudExpenses] = useState<Expense[]>([]);
  const [cloudDebts, setCloudDebts] = useState<Debt[]>([]);
  const [cloudPurchases, setCloudPurchases] = useState<PurchaseInvoice[]>([]);
  // دفعات الديون المؤرخة والديون المعدومة: يحتاجها تعريف الربح الموحّد
  const [profitLedger, setProfitLedger] = useState<ProfitLedger>(() => loadProfitLedgerLocally());

  // 🚀 ترويض استعلامات التقارير: تغذية التقارير أولاً من الكاشات المحلية المتوفرة بدون تعطيل
  const loadLocalReportsData = useCallback(async () => {
    try {
      const [
        localInvoices,
        localProducts,
        localCustomers,
        localPartners,
        localCategories,
        localExpenses,
        localDebts,
        localPurchases
      ] = await Promise.all([
        Promise.resolve(loadCachedInvoicesSync()),
        loadProductsLocalFirst().catch(() => []),
        Promise.resolve(loadCustomersLocally() || []),
        Promise.resolve(loadPartnersLocally() || []),
        Promise.resolve(loadCategoriesLocally() || []),
        Promise.resolve(loadExpensesLocally() || []),
        Promise.resolve(loadDebtsLocally() || []),
        Promise.resolve(loadPurchaseInvoicesLocally() || [])
      ]);

      if (localInvoices && localInvoices.length > 0) setCloudInvoices(localInvoices);
      if (localProducts && localProducts.length > 0) setCloudProducts(localProducts);
      if (localCustomers && localCustomers.length > 0) setCloudCustomers(localCustomers);
      if (localPartners && localPartners.length > 0) setCloudPartners(localPartners);
      if (localCategories && localCategories.length > 0) setCloudCategories(localCategories);
      if (localExpenses && localExpenses.length > 0) setCloudExpenses(localExpenses);
      if (localDebts && localDebts.length > 0) setCloudDebts(localDebts);
      if (localPurchases && localPurchases.length > 0) setCloudPurchases(localPurchases);
    } catch (e) {
      console.warn('[Reports] Error loading local caches:', e);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // السحب السحابي الذكي حسب التبويب النشط
  const [isRefreshingCloud, setIsRefreshingCloud] = useState(false);
  const loadCloudData = useCallback(async (isSilent = false) => {
    if (!isSilent) setIsRefreshingCloud(true);
    try {
      const isSalesTab = activeReport === 'sales' || activeReport === 'sales-detailed' || activeReport === 'overview' || activeReport === 'top-products' || activeReport === 'all';
      const needCustomers = activeReport === 'customers' || (!isSalesTab && !isSilent);
      const needPartners = activeReport === 'partners' || activeReport === 'partner-detailed';
      const needCategories = activeReport === 'categories' || (!isSilent && !isSalesTab);
      const needExpenses = activeReport === 'expenses' || activeReport === 'daily-closing' || activeReport === 'period-closing' || activeReport === 'profits' || activeReport === 'overview';
      const needDebts = activeReport === 'debts' || activeReport === 'daily-closing' || activeReport === 'receivables-aging';
      const needPurchases = activeReport === 'purchases';

      const results = await Promise.all([
        loadInvoicesCloud(),
        loadProductsCloud(),
        needCustomers ? loadCustomersCloud() : Promise.resolve(null),
        needPartners ? loadPartnersCloud() : Promise.resolve(null),
        needCategories ? loadCategoriesCloud() : Promise.resolve(null),
        needExpenses ? loadExpensesForReportsCloud() : Promise.resolve(null),
        needDebts ? loadDebtsCloud() : Promise.resolve(null),
        needPurchases ? loadPurchaseInvoicesCloud().catch(() => []) : Promise.resolve(null),
      ]);
      loadProfitLedgerCloud().then(setProfitLedger).catch(() => {});

      const [invoices, products, customers, partners, categories, expenses, debts, purchases] = results;
      if (invoices) setCloudInvoices(invoices);
      if (products) setCloudProducts(products);
      if (customers) setCloudCustomers(customers);
      if (partners) setCloudPartners(partners);
      if (categories) setCloudCategories(categories);
      if (expenses) setCloudExpenses(expenses);
      if (debts) setCloudDebts(debts);
      if (purchases) setCloudPurchases(purchases || []);

      if (!isSilent) {
        toast.success(isRTL ? 'تم تحديث بيانات التقارير بنجاح' : 'Reports data updated successfully');
      }
    } catch (error) {
      console.error('Error loading cloud data for reports:', error);
      if (!isSilent) toast.error(t('reports.loadError'));
    } finally {
      setIsRefreshingCloud(false);
      setIsLoading(false);
    }
  }, [t, isRTL, activeReport]);

  // A background ledger fetch (fresh, or failed → the saved copy marked) reaches the open page (audit 2026-12-08)
  useEffect(() => onProfitLedgerChange(setProfitLedger), []);

  // 🚀 المرحلة 9.1: التحميل المجزأ الهادئ حسب التبويب النشط (Lazy Tab Fetching)
  useEffect(() => {
    if (!isPageActive) return;

    // جلب الفواتير والمنتجات تلقائياً من الكاش أولاً مع إنعاش في الخلفية
    loadInvoicesCloud().then(invs => { if (invs) setCloudInvoices(invs); }).catch(() => {});
    loadProductsCloud().then(prods => { if (prods) setCloudProducts(prods); }).catch(() => {});
    loadProfitLedgerCloud().then(setProfitLedger).catch(() => {});

    // جلب جداول النطاق فقط عند تفعيل التبويب المخصص لها
    if (activeReport === 'debts' || activeReport === 'daily-closing' || activeReport === 'receivables-aging') {
      loadDebtsCloud().then(d => { if (d) setCloudDebts(d); }).catch(() => {});
    }
    if (activeReport === 'purchases') {
      loadPurchaseInvoicesCloud().then(p => { if (p) setCloudPurchases(p); }).catch(() => {});
    }
    if (activeReport === 'partners' || activeReport === 'partner-detailed') {
      loadPartnersCloud().then(p => { if (p) setCloudPartners(p); }).catch(() => {});
    }
    if (activeReport === 'expenses' || activeReport === 'daily-closing' || activeReport === 'period-closing' || activeReport === 'profits' || activeReport === 'overview') {
      loadExpensesForReportsCloud().then(e => { if (e) setCloudExpenses(e); }).catch(() => {});
    }
    if (activeReport === 'customers') {
      loadCustomersCloud().then(c => { if (c) setCloudCustomers(c); }).catch(() => {});
    }
  }, [activeReport, isPageActive]);

  useEffect(() => {
    void loadLocalReportsData();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleUpdate = () => {
      clearTimeout(timer);
      timer = setTimeout(() => deferWhileHidden('reports', () => {
        void loadLocalReportsData();
      }), 100);
    };
    window.addEventListener(EVENTS.INVOICES_UPDATED, handleUpdate);
    window.addEventListener(EVENTS.PRODUCTS_UPDATED, handleUpdate);
    window.addEventListener(EVENTS.CUSTOMERS_UPDATED, handleUpdate);
    window.addEventListener(EVENTS.PARTNERS_UPDATED, handleUpdate);
    window.addEventListener(EVENTS.CATEGORIES_UPDATED, handleUpdate);
    window.addEventListener(EVENTS.EXPENSES_UPDATED, handleUpdate);
    window.addEventListener(EVENTS.PURCHASES_UPDATED, handleUpdate);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(EVENTS.INVOICES_UPDATED, handleUpdate);
      window.removeEventListener(EVENTS.PRODUCTS_UPDATED, handleUpdate);
      window.removeEventListener(EVENTS.CUSTOMERS_UPDATED, handleUpdate);
      window.removeEventListener(EVENTS.PARTNERS_UPDATED, handleUpdate);
      window.removeEventListener(EVENTS.CATEGORIES_UPDATED, handleUpdate);
      window.removeEventListener(EVENTS.EXPENSES_UPDATED, handleUpdate);
      window.removeEventListener(EVENTS.PURCHASES_UPDATED, handleUpdate);
    };
  }, [loadLocalReportsData, deferWhileHidden]);

  const [selectedPartnerId, setSelectedPartnerId] = useState<string>('all');
  const isDistributorStore = storeType === 'phones';

  // Report Categories for modern, organized accounting navigation
  const REPORT_CATEGORIES = useMemo(() => [
    { id: 'all', label: t('reports.category.all'), icon: BarChart3 },
    { id: 'sales', label: t('reports.category.sales'), icon: ShoppingCart },
    { id: 'inventory', label: t('reports.category.inventory'), icon: Package },
    { id: 'purchases', label: t('reports.category.purchases'), icon: FileText },
    { id: 'debts', label: t('reports.category.debts'), icon: Banknote },
    { id: 'financial', label: t('reports.category.financial'), icon: TrendingUp },
    { id: 'admin', label: t('reports.category.admin'), icon: Activity },
  ], [t]);

  // التقارير التي تعتمد على بطاقات أعلى الصفحة؛ البقية لها بطاقاتها الخاصة داخل التقرير،
  // فإظهار بطاقات الصفحة معها يكرر الأرقام نفسها (مثل الصيانة والإغلاق اليومي والديون)
  const SUMMARY_CARD_REPORTS = useMemo(() => new Set([
    'sales', 'profits', 'inventory', 'products', 'customers', 'partners', 'expenses',
    'top-products', 'inventory-stock', 'stock-discrepancy',
  ]), []);

  // All available reports categorized and refined
  const allReports: ReportEntry[] = useMemo(() => [
    { id: 'sales', category: 'sales', label: t('reports.sales'), icon: ShoppingCart, availability: 'ready' },
    { id: 'partner-detailed', category: 'sales', label: t('reports.partnerDetailedReport'), icon: ClipboardList, availability: 'ready' },
    { id: 'returns-discounts', category: 'sales', label: t('reports.returnsDiscounts'), icon: Undo2, availability: 'ready' },

    ...(!noInventory ? [
      { id: 'inventory', category: 'inventory', label: t('reports.inventoryValueCost'), icon: Package, availability: 'ready' as const },
      { id: 'product-movement', category: 'inventory', label: t('reports.productMovement'), icon: Activity, availability: 'ready' as const },
      { id: 'inventory-stock', category: 'inventory', label: t('reports.inventoryStockDiscrepancy'), icon: PackageSearch, availability: 'ready' as const },
      { id: 'top-products', category: 'inventory', label: t('reports.topProducts'), icon: TrendingUp, availability: 'ready' as const },
      { id: 'product-profit', category: 'inventory', label: t('reports.productProfitability'), icon: DollarSign, availability: 'ready' as const },
      { id: 'slow-moving-stock', category: 'inventory', label: t('reports.slowMovingStock'), icon: AlertTriangle, availability: 'ready' as const },
    ] : []),

    { id: 'purchases', category: 'purchases', label: t('reports.purchasesInvoices'), icon: FileText, availability: 'ready' },
    { id: 'expenses', category: 'purchases', label: t('reports.expenses'), icon: Receipt, availability: 'ready' },

    { id: 'debts', category: 'debts', label: t('reports.debtsDeferredSale'), icon: Banknote, availability: 'ready' },
    { id: 'customers', category: 'debts', label: t('reports.customers'), icon: Users, availability: 'ready' },
    { id: 'partners', category: 'debts', label: t('reports.partners'), icon: UsersRound, availability: 'ready' },
    { id: 'debt-writeoffs', category: 'debts', label: t('reports.debtWriteoffs'), icon: Undo2, availability: 'ready' },
    { id: 'receivables-aging', category: 'debts', label: t('reports.receivablesAging'), icon: Clock, availability: 'ready' },

    { id: 'profits', category: 'financial', label: t('reports.profitLoss'), icon: TrendingUp, availability: 'ready' },
    { id: 'tax-summary', category: 'financial', label: t('reports.taxSummary'), icon: Receipt, availability: 'ready' },

    { id: 'daily-closing', category: 'admin', label: t('reports.dailyClosing'), icon: Calendar, availability: 'ready' },
    { id: 'period-closing', category: 'admin', label: t('reports.periodClosing'), icon: Lock, availability: 'ready' },
    { id: 'cashier-performance', category: 'admin', label: t('reports.cashierPerformance'), icon: Users, availability: 'ready' },
    ...(visibleSections.maintenance ? [{ id: 'maintenance', category: 'admin', label: t('reports.maintenanceServices'), icon: ClipboardList, availability: 'ready' as const }] : []),
    ...(storeType === 'bookstore' ? [{ id: 'library', category: 'admin', label: t('reports.libraryReport'), icon: BookOpen, availability: 'ready' as const }] : []),
  ], [noInventory, visibleSections.maintenance, storeType, t]);

  const visibleReports = useMemo(() => {
    if (activeCategory === 'all') return allReports;
    return allReports.filter(r => r.category === activeCategory);
  }, [activeCategory, allReports]);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab) {
      if (tab === 'sales-detailed') {
        setActiveReport('sales');
        setSalesViewMode('detailed');
        setActiveCategory('sales');
      } else if (tab === 'stock-discrepancy') {
        setActiveReport('inventory-stock');
        setStockViewMode('discrepancy');
        setActiveCategory('inventory');
      } else {
        setActiveReport(tab);
        const rep = allReports.find(r => r.id === tab);
        if (rep) setActiveCategory(rep.category);
      }
    }
  }, [searchParams, allReports]);

  // Extract unique cashier names for filter
  const uniqueCashiers = useMemo(() => {
    const map = new Map<string, string>();
    cloudInvoices.forEach(inv => {
      const name = inv.cashierName || (t('reports.unspecified') || 'غير محدد');
      if (!map.has(name)) map.set(name, name);
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [cloudInvoices, t]);

  const uniqueCategories = useMemo(() => {
    return cloudCategories.map(c => ({ id: c.name, name: c.name }));
  }, [cloudCategories]);

  // Filter config per report type
  const filterConfig = useMemo(() => {
    switch (activeReport) {
      case 'sales':
      case 'sales-detailed':
        return { showStatus: true, showCashier: true, showPaymentType: true, showSearch: true, cashiers: uniqueCashiers };
      case 'profits':
        return { showCashier: true, showPaymentType: true, cashiers: uniqueCashiers };
      case 'products':
        return { showCategory: true, showSearch: true, categories: uniqueCategories };
      case 'inventory':
        return { showCategory: true, showSearch: true, categories: uniqueCategories };
      case 'stock-discrepancy':
        return { showSearch: true, showWarehouse: true, warehouses: [] };
      case 'customers':
        return { showSearch: true };
      case 'cashier-performance':
        return { showCashier: true, cashiers: uniqueCashiers };
      case 'expenses':
        return { showSearch: true };
      case 'debts':
        return { showStatus: true, showSearch: true, statusOptions: [
          { value: 'due', label: t('reports.statusDue') },
          { value: 'partially_paid', label: t('reports.statusPartiallyPaid') },
          { value: 'fully_paid', label: t('reports.statusFullyPaid') },
          { value: 'overdue', label: t('reports.statusOverdue') },
        ]};
      case 'maintenance':
        return { showPaymentType: true, showSearch: true };
      default:
        return {};
    }
  }, [activeReport, uniqueCashiers, uniqueCategories, t]);

  // ========== DATA CALCULATIONS ==========

  // Preserve the first matching catalog entry across ID, barcode and name.
  const productLookup = useMemo(() => {
    const byId = new Map<string, number>();
    const byBarcode = new Map<string, number>();
    const byName = new Map<string, number>();
    cloudProducts.forEach((product, index) => {
      if (!byId.has(product.id)) byId.set(product.id, index);
      if (product.barcode && !byBarcode.has(product.barcode)) byBarcode.set(product.barcode, index);
      if (!byName.has(product.name)) byName.set(product.name, index);
    });
    return (item: Invoice['items'][number] & { barcode?: string }) => {
      const index = Math.min(
        byId.get(item.id) ?? Infinity,
        (item.barcode ? byBarcode.get(item.barcode) : undefined) ?? Infinity,
        byName.get(item.name) ?? Infinity,
      );
      return Number.isFinite(index) ? cloudProducts[index] : undefined;
    };
  }, [cloudProducts]);

  const reportData = useMemo(() => {
    // Invoice profit with the catalog cost fallback and the discount (report-metrics.invoiceReportProfit)
    const catalogCostOf = (item: Invoice['items'][number]) => productLookup(item)?.costPrice;
    const getInvoiceCalculatedMetrics = (inv: (typeof cloudInvoices)[0]) => ({ profit: invoiceReportProfit(inv, catalogCostOf) });

    // فلاتر التقرير بدون التاريخ: تُطبَّق على الفواتير أياً كان يوم بيعها،
    // لأن ربح الفاتورة الآجلة يُسجَّل في يوم تحصيل كل دفعة وليس في يوم البيع فقط.
    // D-12: with the profit snapshots, a sale refunded after the period still belongs to it (also under a cashier filter).
    const invoicesWithSnapshots = withProfitSnapshots(cloudInvoices, profitLedger);
    const { inRange: filteredInvoices, passingIds } = reportInvoiceSet(
      invoicesWithSnapshots,
      { status: filters.status, cashierId: filters.cashierId, paymentType: filters.paymentType, search: filters.search },
      dateRange, toLocalDateString, t('reports.unspecified') || 'غير محدد');

    // 🎯 تعريف الربح الموحّد (profit-engine): نفس أرقام لوحة التحكم وإقفال الفترة
    // One engine input (no range) for this period, the previous period (growth) and the tax summary (review of 1.5.305)
    const engineBase: ProfitEngineInput = {
      invoices: invoicesWithSnapshots.map(inv => {
        return {
          id: inv.id,
          type: inv.type,
          status: inv.status,
          paymentType: inv.paymentType,
          total: Number(inv.total || 0),
          taxAmount: Number(inv.taxAmount || 0),
          taxRate: Number(inv.taxRate || 0),
          // stored profit (also 0 when the server has a snapshot), else the lines (report-metrics.invoiceReportProfit)
          profit: getInvoiceCalculatedMetrics(inv).profit,
          debtPaid: Number(inv.debtPaid || 0),
          paidAtSale: inv.paidAtSale,
          createdAt: inv.createdAt,
          updatedAt: inv.updatedAt,
          originalProfit: inv.originalProfit,
          refundedAt: inv.refundedAt,
        };
      }),
      payments: profitLedger.payments,
      writeoffs: profitLedger.writeoffs,
      // D-12 / D-38 (2): a partial refund lowers sales and profit on its own day, the sale day keeps the sale (audit 1.5.303 #2)
      partialRefunds: partialRefundsForEngine(profitLedger),
      dayOf: toLocalDateString,
      invoiceFilter: passingIds ? (inv => passingIds.has(inv.id)) : undefined,
    };
    const profitSummary = computeProfitSummary({
      ...engineBase,
      range: dateRange.from && dateRange.to ? { from: dateRange.from, to: dateRange.to } : undefined,
    });

    // المبيعات شاملة الضريبة في يوم البيع (قرار المالك)، والربح المحقق في يوم تحصيله (نقدي، دفعة أولى، أو دفعة دين لاحقة)
    const totalSales = profitSummary.salesWithTax;
    const totalProfit = profitSummary.realizedProfit;
    let totalDiscount = 0;

    const dailySalesMap: Record<string, { sales: number; profit: number; orders: number; discount: number; badDebtLoss: number }> = {};
    profitSummary.days.forEach(day => {
      if (!isReportDay(day)) return;
      dailySalesMap[day.date] = { sales: day.salesWithTax, profit: day.realizedProfit, orders: day.orders, discount: 0, badDebtLoss: day.badDebtLoss };
    });
    filteredInvoices.forEach(inv => {
      const discount = Number(inv.discount || (inv as typeof inv & { discountAmount?: number }).discountAmount || 0);
      totalDiscount += discount;
      const date = toLocalDateString(inv.createdAt);
      if (!dailySalesMap[date]) dailySalesMap[date] = { sales: 0, profit: 0, orders: 0, discount: 0, badDebtLoss: 0 };
      dailySalesMap[date].discount += discount;
    });

    // Invoice count and average from the same set as the sales figure (audit 1.5.303 #3: the count used another set)
    const totalOrders = profitSummary.orders;
    const avgOrderValue = totalOrders > 0 ? totalSales / totalOrders : 0;

    const allDailySales = Object.entries(dailySalesMap)
      .map(([date, data]) => ({ date, ...data }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const dailySales = allDailySales.slice(-7);

    // D-47: products as sold on the sale day, each partial refund taken off its products on its own day (same invoice set
    // as the profit engine: filters passed, counted as of the period end)
    const range = dateRange.from && dateRange.to ? { from: dateRange.from, to: dateRange.to } : null;
    const allProducts = productSalesRows(filteredInvoices, catalogCostOf, range ? {
      partialRefunds: profitLedger.partialRefunds,
      movements: profitLedger.refundMovements,
      range,
      dayOf: toLocalDateString,
      refundInvoices: invoicesWithSnapshots.filter(inv => (!passingIds || passingIds.has(inv.id))
        && isCountedAsOf({ ...inv, total: Number(inv.total || 0) }, range, toLocalDateString)),
      unattributedLabel: t('reports.unattributedReturns'),
    } : undefined);
    const topProducts = allProducts.slice(0, 5);

    // D-47: customers from the engine's per-invoice sales (sale day as sold, partial refunds on their day) = the sales card
    const allCustomers = customerSalesRows(profitSummary.invoiceSales, invoicesWithSnapshots, t('reports.cashCustomer'));
    const topCustomers = allCustomers.slice(0, 5);

    const topProduct = topProducts.length > 0 ? topProducts[0].name : t('common.noData');
    const topCustomer = topCustomers.length > 0 ? topCustomers[0].name : t('common.noData');

    return {
      summary: {
        totalSales, totalProfit, totalDiscount, totalOrders, avgOrderValue, topProduct, topCustomer,
        pendingProfit: profitSummary.pendingProfit,
        badDebtLoss: profitSummary.badDebtLoss,
        realizedFromCollections: profitSummary.realizedFromCollections,
      },
      dailySales, allDailySales, topProducts, allProducts, topCustomers, allCustomers, engineBase,
      invoiceSales: profitSummary.invoiceSales,
      // One row per movement on its own day (sale / refund / collection) for the export and the detailed list (audit 2026-12-08)
      invoiceMovements: profitSummary.invoiceMovements,
      // A refund-only or write-off-only day is data too (its day row and the net chart must show, audit 1.5.303 #2/#4)
      hasData: filteredInvoices.length > 0 || allDailySales.length > 0,
    };
  }, [dateRange, filters.status, filters.cashierId, filters.paymentType, filters.search, cloudInvoices, productLookup, profitLedger, t]);

  // Partner report data
  const partnerReportData = useMemo(() => {
    const partners = cloudPartners;
    const categories = cloudCategories;
    const filteredPartners = selectedPartnerId === 'all' ? partners : partners.filter(p => p.id === selectedPartnerId);

    const partnerProfitData = filteredPartners.map(partner => {
      const filteredProfitHistory = (partner.profitHistory || []).filter(record => {
        const recordDate = toLocalDateString(record.createdAt);
        return isDateInRange(recordDate, dateRange.from, dateRange.to) && !record.isDebt && !(record as typeof record & { superseded?: boolean }).superseded;
      });
      const totalProfitInPeriod = filteredProfitHistory.reduce((sum, r) => sum + r.amount, 0);

      const profitByCategory: Record<string, { categoryName: string; amount: number; count: number }> = {};
      filteredProfitHistory.forEach(record => {
        const catName = record.category || t('reports.noCategory');
        if (!profitByCategory[catName]) profitByCategory[catName] = { categoryName: catName, amount: 0, count: 0 };
        profitByCategory[catName].amount += record.amount;
        profitByCategory[catName].count += 1;
      });

      const dailyProfitMap: Record<string, number> = {};
      filteredProfitHistory.forEach(record => {
        const date = toLocalDateString(record.createdAt);
        dailyProfitMap[date] = (dailyProfitMap[date] || 0) + record.amount;
      });
      const dailyProfit = Object.entries(dailyProfitMap).map(([date, amount]) => ({ date, amount })).sort((a, b) => a.date.localeCompare(b.date));

      const filteredWithdrawals = (partner.withdrawalHistory || []).filter(w => {
        const wDate = toLocalDateString(w.date);
        return isDateInRange(wDate, dateRange.from, dateRange.to);
      });
      const totalWithdrawnInPeriod = filteredWithdrawals.reduce((sum, w) => sum + w.amount, 0);

      return {
        id: partner.id, name: partner.name, sharePercentage: partner.sharePercentage,
        accessAll: partner.accessAll, currentBalance: partner.currentBalance,
        currentCapital: partner.currentCapital, totalProfitInPeriod, totalWithdrawnInPeriod,
        profitByCategory: Object.values(profitByCategory).sort((a, b) => b.amount - a.amount),
        dailyProfit, pendingProfit: partner.pendingProfit,
        confirmedProfit: partner.confirmedProfit, totalProfitEarned: partner.totalProfitEarned,
        initialCapital: partner.initialCapital, totalWithdrawn: partner.totalWithdrawn,
        phone: partner.phone, joinedDate: partner.joinedDate, sharesExpenses: partner.sharesExpenses,
        expenseSharePercentage: partner.expenseSharePercentage, categoryShares: partner.categoryShares || [],
        pendingDetails: partner.pendingProfitDetails || [],
        // Owner 2026-12-10: per partner — profits, losses (per invoice net share), expenses, capital and withdrawals in the period
        statement: buildPartnerStatement(partner, dateRange.from, dateRange.to),
      };
    });

    const totalPartnerProfitInPeriod = partnerProfitData.reduce((sum, p) => sum + p.totalProfitInPeriod, 0);
    const totalPartnerWithdrawnInPeriod = partnerProfitData.reduce((sum, p) => sum + p.totalWithdrawnInPeriod, 0);
    const totalCurrentBalance = partnerProfitData.reduce((sum, p) => sum + p.currentBalance, 0);
    const totalPendingProfit = partnerProfitData.reduce((sum, p) => sum + p.pendingProfit, 0);

    const aggregatedCategoryProfits: Record<string, { categoryName: string; amount: number; count: number }> = {};
    partnerProfitData.forEach(partner => {
      partner.profitByCategory.forEach(cat => {
        if (!aggregatedCategoryProfits[cat.categoryName]) aggregatedCategoryProfits[cat.categoryName] = { categoryName: cat.categoryName, amount: 0, count: 0 };
        aggregatedCategoryProfits[cat.categoryName].amount += cat.amount;
        aggregatedCategoryProfits[cat.categoryName].count += cat.count;
      });
    });

    return {
      partners: partnerProfitData, allPartners: partners, categories,
      summary: { totalProfitInPeriod: totalPartnerProfitInPeriod, totalWithdrawnInPeriod: totalPartnerWithdrawnInPeriod, totalCurrentBalance, totalPendingProfit, partnersCount: filteredPartners.length },
      aggregatedCategoryProfits: Object.values(aggregatedCategoryProfits).sort((a, b) => b.amount - a.amount),
      hasData: partnerProfitData.some(p => p.totalProfitInPeriod > 0 || p.currentBalance > 0),
    };
  }, [dateRange, selectedPartnerId, cloudPartners, cloudCategories, t]);

  // Owner 2026-12-10: a ready partners statement (PDF/Excel) — per partner a summary block, then every movement of the period
  const buildPartnersStatementExport = useCallback(() => {
    const reportCurr = getReportCurrency();
    const currDef = getCurrencyDef(reportCurr.code);
    const snap = { code: reportCurr.code, name: reportCurr.name, symbol: reportCurr.symbol, rate: reportCurr.isUsd ? 1 : reportCurr.rate, decimals: currDef.decimals };
    const conv = (usd: number) => roundForCurrency((usd || 0) * snap.rate, snap.code);
    const kindLabel: Record<string, string> = { profit: 'ربح فاتورة', loss: 'خسارة فاتورة', refund_adjustment: 'تسوية مرتجع', expense: 'حصة مصروف', capital_deposit: 'إيداع رأس مال', balance_deposit: 'إيداع للرصيد', capital_withdrawal: 'سحب رأس مال', profit_withdrawal: 'سحب أرباح' };
    const fmtAt = (at: string) => {
      const d = new Date(at);
      if (isNaN(d.getTime())) return at;
      return `${toLocalDateString(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const rows: Record<string, unknown>[] = [];
    partnerReportData.partners.forEach(p => {
      const st = p.statement;
      const sumRow = (item: string, usd: number, notes = '') => rows.push({ partner: p.name, section: 'ملخص', date: '', item, ref: '', amount: conv(usd), notes });
      // Notes start with Arabic and keep numbers inside: jsPDF reorders a leading number or a trailing % (checked by render)
      const shareText = p.accessAll ? `نسبة عامة ${p.sharePercentage}%` : 'تخصصي';
      sumRow('الأرباح', st.profit, `${shareText} - عدد الفواتير ${st.profitInvoices}`);
      sumRow('الخسائر', st.loss, `عدد الفواتير ${st.lossInvoices}`);
      sumRow('صافي الأرباح', st.netProfit);
      sumRow('حصة المصاريف', -st.expenseShare);
      sumRow('أرباح مسحوبة', -st.profitWithdrawals);
      sumRow('رأس مال مودع', st.capitalDeposits);
      sumRow('رأس مال مسحوب', -st.capitalWithdrawals);
      if (st.balanceDeposits > 0) sumRow('إيداع للرصيد', st.balanceDeposits);
      sumRow('الرصيد المتاح حالياً', p.currentBalance);
      sumRow('رأس المال الحالي', p.currentCapital);
      sumRow('أرباح معلقة حالياً', p.pendingProfit);
      sumRow('إجمالي الأرباح المكتسبة لكل الفترات', p.totalProfitEarned);
      st.movements.forEach(m => rows.push({
        partner: p.name, section: 'حركة', date: fmtAt(m.at), item: kindLabel[m.kind] || m.kind,
        ref: m.ref ? `#${m.ref}` : '', amount: conv(m.amount), notes: m.notes || '',
      }));
      (p.pendingDetails || []).forEach(d => rows.push({
        partner: p.name, section: 'معلق', date: d.createdAt ? fmtAt(d.createdAt) : '', item: 'ربح بيع آجل لم يُحصَّل',
        ref: d.invoiceId ? `#${d.invoiceId}` : '', amount: conv(d.amount), notes: d.customerName || '',
      }));
    });
    const s = partnerReportData.summary;
    const totals = partnerReportData.partners.reduce((a, p) => ({
      profit: a.profit + p.statement.profit, loss: a.loss + p.statement.loss, net: a.net + p.statement.netProfit,
      exp: a.exp + p.statement.expenseShare,
    }), { profit: 0, loss: 0, net: 0, exp: 0 });
    return {
      snap,
      subtitle: `الفترة من ${dateRange.from.replace(/-/g, '/')} إلى ${dateRange.to.replace(/-/g, '/')} - العملة: ${snap.name}${selectedPartnerId === 'all' ? ' - كل الشركاء' : ''}`,
      summary: [
        { label: 'الأرباح', value: formatReportAmount(totals.profit) },
        { label: 'الخسائر', value: formatReportAmount(totals.loss) },
        { label: 'صافي أرباح الشركاء', value: formatReportAmount(totals.net) },
        { label: 'حصة المصاريف', value: formatReportAmount(totals.exp) },
        { label: 'أرصدة الشركاء الحالية', value: formatReportAmount(s.totalCurrentBalance) },
        { label: 'عدد الشركاء', value: s.partnersCount },
      ],
      columns: [
        { header: 'الشريك', key: 'partner', width: 16 },
        { header: 'القسم', key: 'section', width: 9 },
        { header: 'التاريخ', key: 'date', width: 17 },
        { header: 'البند / الحركة', key: 'item', width: 26 },
        { header: 'الفاتورة', key: 'ref', width: 18 },
        { header: `المبلغ (${snap.symbol})`, key: 'amount', width: 14, kind: 'money' as const },
        { header: 'ملاحظات', key: 'notes', width: 28 },
      ],
      data: rows,
    };
  }, [partnerReportData, dateRange, selectedPartnerId]);

  // Expense report data
  const expenseReportData = useMemo(() => {
    const allExpenses = cloudExpenses;
    const partners = cloudPartners;
    const filteredExpenses = allExpenses.filter(exp => {
      const expDate = toLocalDateString(exp.date);
      // An expense reversed after this period still counts for it (audit U6, 2026-11-24)
      return isDateInRange(expDate, dateRange.from, dateRange.to)
        && expenseIsCounted(exp, dateRange.to, toLocalDateString);
    });

    const totalExpenses = filteredExpenses.reduce((sum, exp) => sum + exp.amount, 0);

    const byType: Record<string, { type: string; amount: number; count: number }> = {};
    filteredExpenses.forEach(exp => {
      const type = exp.typeLabel;
      if (!byType[type]) byType[type] = { type, amount: 0, count: 0 };
      byType[type].amount += exp.amount;
      byType[type].count += 1;
    });

    const partnerExpenses: Record<string, { name: string; amount: number; percentage: number }> = {};
    filteredExpenses.forEach(exp => {
      exp.distributions.forEach(dist => {
        if (!partnerExpenses[dist.partnerId]) partnerExpenses[dist.partnerId] = { name: dist.partnerName, amount: 0, percentage: 0 };
        partnerExpenses[dist.partnerId].amount += dist.amount;
      });
    });
    Object.values(partnerExpenses).forEach(pe => {
      pe.percentage = totalExpenses > 0 ? (pe.amount / totalExpenses) * 100 : 0;
    });

    const dailyExpenseMap: Record<string, number> = {};
    filteredExpenses.forEach(exp => {
      dailyExpenseMap[exp.date] = (dailyExpenseMap[exp.date] || 0) + exp.amount;
    });
    const dailyExpenses = Object.entries(dailyExpenseMap).map(([date, amount]) => ({ date, amount })).sort((a, b) => a.date.localeCompare(b.date));

    return {
      expenses: filteredExpenses, totalExpenses,
      byType: Object.values(byType).sort((a, b) => b.amount - a.amount),
      partnerExpenses: Object.values(partnerExpenses).sort((a, b) => b.amount - a.amount),
      dailyExpenses, hasData: filteredExpenses.length > 0, allPartners: partners,
    };
  }, [dateRange, cloudExpenses, cloudPartners]);

  // P&L chart rows from the cloud (plan J-04): sales including tax and realized profit per day from the report data, minus the
  // day's counted expenses. The chart used to read device-local profit records, so a fresh device showed other sales than the cards.
  const profitTrendRows = useMemo(() => {
    const expByDay = new Map<string, number>();
    expenseReportData.expenses.forEach(exp => {
      const d = toLocalDateString(exp.date);
      expByDay.set(d, round8((expByDay.get(d) || 0) + Number(exp.amount || 0)));
    });
    // D-06 / F-27: each day's net matches the net-profit card (bad-debt loss out, FX difference in at the bottom)
    const fxByDay = new Map<string, number>();
    (profitLedger.fxDifferences || []).forEach(f => {
      const d = toLocalDateString(f.date);
      if (isDateInRange(d, dateRange.from, dateRange.to)) fxByDay.set(d, round8((fxByDay.get(d) || 0) + f.amountUsd));
    });
    // ACC-08: inventory valuation adjustment (purchase return/cancel/edit WAC variance) — same line the period close adds
    const invAdjByDay = ledgerByDay(profitLedger.inventoryAdjustments, dateRange.from, dateRange.to, toLocalDateString);
    const days = new Set<string>([...reportData.allDailySales.map(r => r.date), ...expByDay.keys(), ...fxByDay.keys(), ...invAdjByDay.keys()]);
    return [...days].sort().map(date => {
      const row = reportData.allDailySales.find(r => r.date === date);
      const grossProfit = row?.profit || 0;
      const expenses = expByDay.get(date) || 0;
      const netProfit = round8(grossProfit - expenses - (row?.badDebtLoss || 0) + (fxByDay.get(date) || 0) + (invAdjByDay.get(date) || 0));
      return { date, sales: row?.sales || 0, grossProfit, expenses, netProfit };
    });
  }, [reportData.allDailySales, expenseReportData.expenses, profitLedger.fxDifferences, profitLedger.inventoryAdjustments, dateRange.from, dateRange.to]);

  // Profit Margin & Sales Trend Calculations
  const profitMargin = useMemo(() => {
    if (reportData.summary.totalSales > 0) {
      return ((reportData.summary.totalProfit / reportData.summary.totalSales) * 100).toFixed(1);
    }
    return '0.0';
  }, [reportData.summary.totalProfit, reportData.summary.totalSales]);

  // حساب المبيعات للفترة السابقة المماثلة لمقارنة النمو الحقيقي
  const previousPeriodSales = useMemo(() => {
    try {
      // Same number of days right before the range (report-metrics.previousPeriodRange, tested in review-1307)
      const prev = previousPeriodRange(dateRange.from, dateRange.to);

      // نفس قاعدة الفترة الحالية ونفس الفلاتر (مراجعة 1.5.305): محرك الربح نفسه، البيع في يومه والمرتجع في يومه
      return computeProfitSummary({ ...reportData.engineBase, range: prev }).salesWithTax;
    } catch {
      return 0;
    }
  }, [dateRange, reportData.engineBase]);

  const salesTrend = useMemo(() => {
    const growth = salesGrowthPercent(reportData.summary.totalSales, previousPeriodSales);
    if (growth === null) {
      if (reportData.summary.totalSales > 0) {
        return { isUp: true, label: `${reportData.summary.totalOrders} ${t('reports.salesInPeriod') || 'مبيعات في الفترة'}` };
      }
      return { isUp: true, label: `0% ${t('reports.vsPrevPeriod') || 'عن الفترة السابقة'}` };
    }
    const diff = growth;
    const isUp = diff >= 0;
    return {
      isUp,
      label: `${isUp ? '+' : ''}${diff.toFixed(1)}% ${t('reports.vsPrevPeriod') || 'عن الفترة السابقة'}`,
    };
  }, [reportData.summary.totalSales, reportData.summary.totalOrders, previousPeriodSales, t]);

  // ========== EXPORT HANDLERS ==========

  const getStoreInfo = () => {
    try {
      const stored = localStorage.getItem('posflow_settings_v1') || localStorage.getItem('posflow_settings');
      if (stored) {
        const settings = JSON.parse(stored);
        return {
          name: settings.storeSettings?.name || settings.storeName || 'PosFlow',
          phone: settings.storeSettings?.phone || settings.storePhone,
          address: settings.storeSettings?.address || settings.storeAddress,
          logo: settings.storeSettings?.logo || settings.logoUrl
        };
      }
    } catch { /* ignore */ }
    return { name: 'PosFlow' };
  };

  // Sales/profit export rows: one row per movement from the engine (report-metrics.periodInvoiceRows) with the report's
  // filters — the sale on its day, each refund and each collection on its own day — so the rows add up to the cards and keep
  // their own dates (audit 2026-12-08; was one row per invoice with the period net and the invoice's creation date).
  const getExportInvoiceRows = useCallback(
    () => salesExportRows(reportData.invoiceMovements, cloudInvoices),
    [reportData.invoiceMovements, cloudInvoices],
  );

  const getFilteredProductsForReport = useCallback(() => {
    return cloudProducts.filter(p => {
      if (filters.category !== 'all' && (p.category || '') !== filters.category) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        if (!p.name.toLowerCase().includes(q) && !(p.barcode || '').toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [cloudProducts, filters]);

  const getFilteredCustomersForReport = useCallback(() => {
    return cloudCustomers.filter(c => {
      if (filters.search) {
        const q = filters.search.toLowerCase();
        if (!c.name.toLowerCase().includes(q) && !(c.phone || '').toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [cloudCustomers, filters]);

  const getFilteredDebtsForReport = useCallback(() => {
    return cloudDebts.filter(d => {
      if (!matchesDebtStatusFilter(d.status, filters.status)) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        if (!(d.customerName || '').toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [cloudDebts, filters]);

  const getFilteredPurchasesForReport = useCallback(() => {
    return cloudPurchases.filter(p => {
      const pDate = toLocalDateString(p.created_at || p.invoice_date);
      if (!isDateInRange(pDate, dateRange.from, dateRange.to)) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const num = (p.invoice_number || p.id || '').toLowerCase();
        const sup = (p.supplier_name || '').toLowerCase();
        if (!num.includes(q) && !sup.includes(q)) return false;
      }
      return true;
    });
  }, [cloudPurchases, dateRange, filters]);

  const getFilteredExpensesForReport = useCallback(() => {
    return expenseReportData.expenses.filter(e => {
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const label = (e.typeLabel || '').toLowerCase();
        const notes = (e.notes || '').toLowerCase();
        if (!label.includes(q) && !notes.includes(q)) return false;
      }
      return true;
    });
  }, [expenseReportData.expenses, filters]);

  // FX difference (F-27 / D-06) and inventory adjustment (ACC-08) of the range: lines of the net result, shared by the cards
  // and the export check (periodHasMoney)
  const periodAdjustments = useMemo(() => ({
    fxDifference: round8(
      (profitLedger.fxDifferences || [])
        .filter(f => isDateInRange(toLocalDateString(f.date), dateRange.from, dateRange.to))
        .reduce((sum, f) => sum + f.amountUsd, 0)
    ),
    inventoryAdjustment: ledgerTotal(profitLedger.inventoryAdjustments, dateRange.from, dateRange.to, toLocalDateString),
  }), [profitLedger.fxDifferences, profitLedger.inventoryAdjustments, dateRange.from, dateRange.to]);

  // Sales/profit export: a period with money but no invoice row (only an expense, a write-off, FX or inventory) is exported
  // with its summary (audit 2026-12-08; was refused as «no data»)
  const salesExportHasData = useCallback((rows: number) => periodHasMoney({
    rows,
    sales: reportData.summary.totalSales,
    realizedProfit: reportData.summary.totalProfit,
    orders: reportData.summary.totalOrders,
    expenses: expenseReportData.totalExpenses || 0,
    badDebtLoss: reportData.summary.badDebtLoss || 0,
    fxDifference: periodAdjustments.fxDifference,
    inventoryAdjustment: periodAdjustments.inventoryAdjustment,
  }), [reportData.summary, expenseReportData.totalExpenses, periodAdjustments]);

  // ========== DYNAMIC SUMMARY CARDS ==========
  const summaryCards = useMemo(() => {
    // فصل مجمل الربح (Gross Profit) عن صافي الربح (Net Profit) بعد خصم المصروفات التشغيلية
    // الربح المحقق (ما حُصّل فعلاً)، ثم الصافي = المحقق − المصاريف − خسارة الديون المعدومة
    const grossProfit = reportData.summary.totalProfit;
    const totalExpenses = expenseReportData.totalExpenses || 0;
    const badDebtLoss = reportData.summary.badDebtLoss || 0;
    const pendingProfit = reportData.summary.pendingProfit || 0;
    // F-27 / D-06: FX difference of foreign-currency debt payments — its own line, added at the bottom of the net result
    // ACC-08: inventory valuation adjustment — its own line, added to the net exactly like the official period close
    const { fxDifference, inventoryAdjustment } = periodAdjustments;
    const netProfit = round8(grossProfit - totalExpenses - badDebtLoss + fxDifference + inventoryAdjustment);
    const netProfitMargin = reportData.summary.totalSales > 0
      ? ((netProfit / reportData.summary.totalSales) * 100).toFixed(1)
      : '0.0';

    switch (activeReport) {
      case 'sales':
        return [
          {
            icon: Banknote,
            value: formatReportAmount(reportData.summary.totalSales),
            label: t('reports.totalSales'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: salesTrend.label,
          },
          {
            icon: TrendingUp,
            value: formatReportAmount(grossProfit),
            label: isRTL ? 'الربح المحقق' : 'Realized profit',
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: isEn ? `Net after expenses: \u2066${formatReportAmount(netProfit)}\u2069` : `الصافي بعد المصاريف: \u2066${formatReportAmount(netProfit)}\u2069`,
          },
          {
            icon: ShoppingBag,
            value: `${reportData.summary.totalOrders} ${t('reports.ordersUnit')}`,
            label: t('reports.ordersCount'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: reportData.summary.totalOrders > 0 ? `${reportData.summary.totalOrders} ${t('reports.completedOrders') || 'طلب مكتمل'}` : (t('reports.noOrdersFound') || 'لا توجد طلبات'),
          },
          {
            icon: Clock,
            value: formatReportAmount(reportData.summary.avgOrderValue),
            label: t('reports.avgOrderValue'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: reportData.allCustomers.length > 0 ? `${reportData.allCustomers.length} ${t('reports.customersInPeriod') || 'عميل بالفترة'}` : (t('reports.perRegisteredOrder') || 'لكل طلب مسجل'),
          },
        ];

      case 'profits':
        return [
          {
            icon: TrendingUp,
            value: formatReportAmount(grossProfit),
            label: isRTL ? 'الربح المحقق (المحصَّل فعلاً)' : 'Realized profit (collected)',
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: `${t('reports.profitMarginRate') || 'هامش المجمل'}: ${profitMargin}%`,
          },
          {
            icon: Clock,
            value: formatReportAmount(pendingProfit),
            label: isRTL ? 'أرباح معلّقة (ديون لم تُحصَّل)' : 'Pending profit (uncollected debts)',
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: isRTL ? 'لا تدخل في الربح حتى التحصيل' : 'Not counted until collected',
          },
          {
            icon: AlertTriangle,
            value: formatReportAmount(badDebtLoss),
            label: isRTL ? 'خسارة ديون معدومة' : 'Bad-debt loss',
            color: 'text-destructive',
            bg: 'bg-destructive/10',
            subtext: isRTL ? 'المبلغ المعدوم ناقص ربحه المعلّق' : 'Written-off amount minus its pending profit',
          },
          {
            icon: Receipt,
            value: formatReportAmount(totalExpenses),
            label: isEn ? 'Operating Expenses' : 'المصروفات التشغيلية',
            color: 'text-destructive',
            bg: 'bg-destructive/10',
            subtext: isEn ? 'Total expenses for the selected period' : 'إجمالي مصاريف الفترة المحددة',
          },
          {
            icon: Coins,
            value: formatReportAmount(netProfit),
            label: isEn ? 'Actual Net Profit' : 'صافي الربح الفعلي (Net Profit)',
            color: netProfit >= 0 ? 'text-success' : 'text-destructive',
            bg: netProfit >= 0 ? 'bg-success/10' : 'bg-destructive/10',
            subtext: isRTL ? `هامش الصافي: ${netProfitMargin}% (بعد المصاريف والديون المعدومة${fxDifference !== 0 ? ' وفرق الصرف' : ''}${inventoryAdjustment !== 0 ? ' وتسوية المخزون' : ''})` : `Net margin: ${netProfitMargin}% (after expenses and bad debts${fxDifference !== 0 ? ' and FX difference' : ''}${inventoryAdjustment !== 0 ? ' and inventory adjustment' : ''})`,
          },
          ...(fxDifference !== 0 ? [{
            icon: Coins,
            value: formatReportAmount(fxDifference),
            label: isEn ? 'FX difference on debt collection' : 'فرق الصرف على تحصيل الديون',
            color: fxDifference >= 0 ? 'text-success' : 'text-destructive',
            bg: fxDifference >= 0 ? 'bg-success/10' : 'bg-destructive/10',
            subtext: isEn ? 'Included in net profit; not sales profit and not shared with partners' : 'مُضمَّن في صافي الربح؛ ليس ربح مبيعات ولا يُوزَّع على الشركاء',
          }] : []),
          ...(inventoryAdjustment !== 0 ? [{
            icon: Coins,
            value: formatReportAmount(inventoryAdjustment),
            label: isEn ? 'Inventory valuation adjustment (purchase return/cancel/edit)' : 'تسوية تقييم المخزون (مرتجع/إلغاء/تعديل مشتريات)',
            color: inventoryAdjustment >= 0 ? 'text-success' : 'text-destructive',
            bg: inventoryAdjustment >= 0 ? 'bg-success/10' : 'bg-destructive/10',
            subtext: isEn ? 'Cost-average difference; included in net profit like the period close, not shared with partners' : 'فرق متوسط التكلفة؛ مُضمَّن في صافي الربح كما في إقفال الفترة، ولا يُوزَّع على الشركاء',
          }] : []),
          {
            icon: Banknote,
            value: formatReportAmount(reportData.summary.totalSales),
            label: t('reports.profitGeneratingSales'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: t('reports.totalSalesRevenue') || 'إجمالي إيراد المبيعات',
          },
        ];

      case 'inventory': {
        const prods = getFilteredProductsForReport();
        const costValue = prods.reduce((s, p) => s + ((p.costPrice || 0) * (p.quantity || 0)), 0);
        const saleValue = prods.reduce((s, p) => s + ((p.salePrice || 0) * (p.quantity || 0)), 0);
        const totalQty = prods.reduce((s, p) => s + (p.quantity || 0), 0);
        return [
          {
            icon: Banknote,
            value: formatReportAmount(costValue),
            label: t('reports.inventoryValueAtCost'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: t('reports.actualPurchasePrice') || 'سعر الشراء الفعلي',
          },
          {
            icon: TrendingUp,
            value: formatReportAmount(saleValue),
            label: t('reports.expectedSalesValue'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: t('reports.expectedSalesRevenue') || 'عائد البيع المتوقع',
          },
          {
            icon: Package,
            value: `${prods.length} ${t('reports.itemsUnit')}`,
            label: t('reports.totalSkuCount'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: t('reports.registeredSkus') || 'الأصناف المسجلة (SKU)',
          },
          {
            icon: ShoppingCart,
            value: `${formatNumber(totalQty)} ${t('reports.piecesUnit')}`,
            label: t('reports.totalAvailablePieces'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: t('reports.totalUnitsInStock') || 'إجمالي الوحدات بالمخزن',
          },
        ];
      }

      case 'inventory-stock':
      case 'stock-discrepancy': {
        const prods = getFilteredProductsForReport();
        const lowStock = prods.filter(p => (p.quantity || 0) <= (p.minStockLevel || 5) && (p.quantity || 0) > 0).length;
        const outStock = prods.filter(p => (p.quantity || 0) <= 0).length;
        const totalQty = prods.reduce((s, p) => s + (p.quantity || 0), 0);
        const costValue = prods.reduce((s, p) => s + ((p.costPrice || 0) * (p.quantity || 0)), 0);
        return [
          {
            icon: PackageSearch,
            value: `${prods.length} ${t('reports.itemsUnit')}`,
            label: t('reports.totalAuditedItems'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: t('reports.itemsInAudit') || 'أصناف مشمولة بالجرد',
          },
          {
            icon: Clock,
            value: `${lowStock} ${t('reports.itemsUnit')}`,
            label: t('reports.lowStockItems'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: t('reports.qtyUnderMin') || 'الكمية ≤ الحد الأدنى',
          },
          {
            icon: X,
            value: `${outStock} ${t('reports.itemsUnit')}`,
            label: t('reports.outOfStockItems'),
            color: 'text-destructive',
            bg: 'bg-destructive/10',
            subtext: t('reports.stockBalanceZero') || 'الرصيد بالمخزن = 0',
          },
          {
            icon: ShoppingBag,
            value: `${formatNumber(totalQty)} ${t('reports.piecesUnit')}`,
            label: t('reports.totalAuditQuantities'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: `${t('reports.atCostValue') || 'بالتكلفة'}: ${formatReportAmount(costValue)}`,
          },
        ];
      }

      case 'product-movement':
      case 'top-products': {
        const totalSold = reportData.allProducts.reduce((sum, p) => sum + p.sales, 0);
        const totalRev = reportData.allProducts.reduce((sum, p) => sum + p.revenue, 0);
        const topQtyProd = reportData.allProducts.slice().sort((a, b) => b.sales - a.sales)[0]?.name || (t('reports.none') || 'لا يوجد');
        const topProfitProd = reportData.allProducts.slice().sort((a, b) => b.profit - a.profit)[0]?.name || (t('reports.none') || 'لا يوجد');
        return [
          {
            icon: ShoppingBag,
            value: `${formatNumber(totalSold)} ${t('reports.piecesUnit')}`,
            label: t('reports.totalSoldPieces'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: t('reports.salesMovementInPeriod') || 'حركة المبيعات بالفترة',
          },
          {
            icon: Banknote,
            value: formatReportAmount(totalRev),
            label: t('reports.productsSalesRevenue'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: t('reports.totalItemsRevenue') || 'إجمالي إيراد الأصناف',
          },
          {
            icon: Flame,
            value: topQtyProd,
            label: t('reports.mostDemandedItem'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: t('reports.topDemandByQty') || 'الأعلى طلباً بالكمية',
          },
          {
            icon: TrendingUp,
            value: topProfitProd,
            label: t('reports.highestProfitItem'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: t('reports.topByProfit') || 'الأعلى تحقيقاً للأرباح',
          },
        ];
      }

      case 'debts': {
        const debts = getFilteredDebtsForReport();
        const remDebt = debts.reduce((s, d) => s + (d.remainingDebt ?? Math.max(0, (d.totalDebt || 0) - (d.totalPaid || 0))), 0);
        const paidDebt = debts.reduce((s, d) => s + (d.totalPaid || 0), 0);
        const origDebt = debts.reduce((s, d) => s + (d.totalDebt || 0), 0);
        const debtorCount = new Set(debts.filter(d => (d.remainingDebt ?? Math.max(0, (d.totalDebt || 0) - (d.totalPaid || 0))) > 0).map(d => d.customerId || d.customerName)).size;
        return [
          {
            icon: Banknote,
            value: formatReportAmount(remDebt),
            label: t('reports.totalOutstandingDebts'),
            color: 'text-destructive',
            bg: 'bg-destructive/10',
            subtext: t('reports.duesToCollect') || 'مستحقات واجبة التحصيل',
          },
          {
            icon: UserCheck,
            value: formatReportAmount(paidDebt),
            label: t('reports.totalPaid'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: t('reports.collectedPayments') || 'دفعات تم تحصيلها',
          },
          {
            icon: Banknote,
            value: formatReportAmount(origDebt),
            label: t('reports.totalOriginalDebt'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: t('reports.totalRecordedDebts') || 'إجمالي المديونيات المسجلة',
          },
          {
            icon: Users,
            value: `${debtorCount} ${t('reports.customersUnit')}`,
            label: t('reports.debtorCustomersCount'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: t('reports.customersWithBalance') || 'عملاء لديهم رصيد مستحق',
          },
        ];
      }

      case 'customers':
        return [
          {
            icon: Users,
            value: `${cloudCustomers.length} ${t('reports.customersUnit')}`,
            label: t('reports.totalCustomersCount'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: t('reports.registeredInDirectory') || 'مسجلين بالدليل',
          },
          {
            icon: UserCheck,
            value: `${reportData.allCustomers.length} ${t('reports.customersUnit')}`,
            label: t('reports.activeCustomersInPeriod'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: t('reports.orderedInPeriod') || 'أجروا طلبات خلال الفترة',
          },
          {
            icon: Banknote,
            value: formatReportAmount(reportData.summary.totalSales),
            label: t('reports.totalCustomerPurchases'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: t('reports.totalSalesRevenue') || 'إيراد المبيعات بالفترة',
          },
          {
            icon: Sparkles,
            value: reportData.summary.topCustomer,
            label: t('reports.topPurchasingCustomer'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: t('reports.topSpenderInPeriod') || 'الأعلى إنفاقاً بالفترة',
          },
        ];

      case 'purchases': {
        const purchs = getFilteredPurchasesForReport();
        const totalPurch = purchs.reduce((s, p) => s + (p.actual_grand_total || p.expected_grand_total || 0), 0);
        const purchCount = purchs.length;
        const suppCount = new Set(purchs.map(p => p.supplier_name || p.supplier_id || 'عام')).size;
        const avgPurch = purchCount > 0 ? totalPurch / purchCount : 0;
        return [
          {
            icon: FileText,
            value: formatReportAmount(totalPurch),
            label: t('reports.totalPurchases'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: t('reports.totalSupplyInvoices') || 'إجمالي فواتير التوريد',
          },
          {
            icon: ShoppingCart,
            value: `${purchCount} ${t('reports.invoicesUnit')}`,
            label: t('reports.purchaseInvoicesCount'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: t('reports.receivedSupplyInvoices') || 'فواتير توريد مستلمة',
          },
          {
            icon: Truck,
            value: `${suppCount} ${t('reports.suppliersUnit')}`,
            label: t('reports.suppliersCount'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: t('reports.activeSuppliersInPeriod') || 'تم التعامل معهم بالفترة',
          },
          {
            icon: Clock,
            value: formatReportAmount(avgPurch),
            label: t('reports.avgPurchaseInvoice'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: t('reports.avgSupplyCost') || 'متوسط تكلفة التوريد',
          },
        ];
      }

      case 'expenses': {
        const exps = getFilteredExpensesForReport();
        const totExp = exps.reduce((s, e) => s + (e.amount || 0), 0);
        const topExp = expenseReportData.byType[0];
        const daysBetween = Math.max(1, Math.round((new Date(dateRange.to).getTime() - new Date(dateRange.from).getTime()) / (1000 * 60 * 60 * 24)) + 1);
        const avgDailyExp = totExp / daysBetween;
        return [
          {
            icon: Receipt,
            value: formatReportAmount(totExp),
            label: t('reports.totalExpenses'),
            color: 'text-destructive',
            bg: 'bg-destructive/10',
            subtext: isEn ? 'Total period expenses' : 'إجمالي النفقات بالفترة',
          },
          {
            icon: FileText,
            value: `${exps.length} ${t('reports.vouchersUnit')}`,
            label: t('reports.expenseVouchersCount'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: isEn ? 'Recorded expense vouchers' : 'سندات صرف مسجلة',
          },
          {
            icon: TrendingUp,
            value: topExp ? topExp.type : (isEn ? 'None' : 'لا يوجد'),
            label: t('reports.largestExpenseItem'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: topExp ? (isEn ? `Amount: ${formatReportAmount(topExp.amount)}` : `بقيمة: ${formatReportAmount(topExp.amount)}`) : (isEn ? 'No expenses' : 'لا توجد مصاريف'),
          },
          {
            icon: Calendar,
            value: formatReportAmount(avgDailyExp),
            label: t('reports.avgDailyExpense'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: isEn ? 'Daily spend rate' : 'معدل الإنفاق اليومي',
          },
        ];
      }

      case 'partners':
      case 'partner-detailed':
        return [
          {
            icon: TrendingUp,
            value: formatReportAmount(partnerReportData.summary.totalProfitInPeriod),
            label: t('reports.partnersProfitInPeriod'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: isEn ? 'Net partners share' : 'صافي نصيب الشركاء',
          },
          {
            icon: Wallet,
            value: formatReportAmount(partnerReportData.summary.totalCurrentBalance),
            label: t('reports.totalDueBalance'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: isEn ? 'Current partners balances' : 'أرصدة الشركاء الحالية',
          },
          {
            icon: Banknote,
            value: formatReportAmount(partnerReportData.summary.totalWithdrawnInPeriod),
            label: t('reports.withdrawnInPeriod'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: isEn ? 'Partner withdrawals' : 'دفعات مسحوبة للشركاء',
          },
          {
            icon: UsersRound,
            value: `${partnerReportData.summary.partnersCount} ${t('reports.partnersUnit')}`,
            label: t('reports.partnersCount'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: isEn ? 'Registered partners' : 'شركاء مسجلون بالنظام',
          },
        ];

      case 'daily-closing': {
        const targetDate = closingDay;
        // Review of 1.5.307 (Gemini D): the card is computed by the SAME function and inputs as the daily closing report below
        // (report-metrics.dailyClosingResult: the whole store's day, engine net + FX difference + inventory adjustment). Was its
        // own formula on the report-filtered days, with a day that could differ from the report's.
        const closing = dailyClosingResult({
          invoices: withProfitSnapshots(cloudInvoices, profitLedger),
          payments: profitLedger.payments,
          writeoffs: profitLedger.writeoffs,
          partialRefunds: partialRefundsForEngine(profitLedger),
          expenses: cloudExpenses.map(exp => ({ amount: Number(exp.amount) || 0, date: String(exp.date), isReversed: exp.is_reversed, reversedAt: exp.reversedAt ?? null })),
          fxDifferences: profitLedger.fxDifferences,
          inventoryAdjustments: profitLedger.inventoryAdjustments,
          day: targetDate,
          dayOf: toLocalDateString,
        });
        const dSales = round8(closing.sales + closing.maintenance);
        const dProfit = closing.finalNetProfit;
        const dOrders = closing.orders;
        const dAvg = dOrders > 0 ? dSales / dOrders : 0;
        return [
          {
            icon: Banknote,
            value: formatReportAmount(dSales),
            label: t('reports.todaySales'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: isEn ? `Date: ${targetDate}` : `تاريخ: ${targetDate}`,
          },
          {
            icon: TrendingUp,
            value: formatReportAmount(dProfit),
            label: t('reports.todayNetProfit'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: dSales > 0 ? (isEn ? `Profit margin: ${Math.round((dProfit / dSales) * 100)}%` : `هامش ربح: ${Math.round((dProfit / dSales) * 100)}%`) : (isEn ? 'Today net profit' : 'صافي ربح اليوم'),
          },
          {
            icon: ShoppingBag,
            value: `${dOrders} ${t('reports.invoicesUnit')}`,
            label: t('reports.todayInvoicesCount'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: isEn ? 'Today recorded invoices' : 'فواتير اليوم المسجلة',
          },
          {
            icon: Clock,
            value: formatReportAmount(dAvg),
            label: t('reports.avgDailyInvoice'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: isEn ? 'Average daily invoice' : 'متوسط الفاتورة اليومية',
          },
        ];
      }

      case 'cashier-performance': {
        // Review of 1.5.305: the engine's per-invoice figures (sale day, refunds on their day, realized profit in the range)
        const cMap = new Map(cashierPerformanceRows(reportData.invoiceSales, cloudInvoices, isEn ? 'General Cashier' : 'كاشير عام')
          .map(r => [r.name, { count: r.invoiceCount, total: r.totalSales, profit: r.totalProfit }] as const));
        const sorted = Array.from(cMap.entries()).sort((a, b) => b[1].total - a[1].total);
        const topC = sorted[0];
        const topCName = topC ? topC[0] : (isEn ? 'None' : 'لا يوجد');
        const topCOrders = topC ? topC[1].count : 0;
        const activeCCount = sorted.length;
        const totCSales = sorted.reduce((s, c) => s + c[1].total, 0);
        const avgC = activeCCount > 0 ? totCSales / activeCCount : 0;
        return [
          {
            icon: UserCheck,
            value: topCName,
            label: t('reports.topSalesCashier'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: topC ? (isEn ? `Sales: ${formatReportAmount(topC[1].total)}` : `مبيعات: ${formatReportAmount(topC[1].total)}`) : (isEn ? 'No data' : 'لا توجد بيانات'),
          },
          {
            icon: ShoppingBag,
            value: `${topCOrders} ${t('reports.invoicesUnit')}`,
            label: t('reports.topCashierInvoices'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: isEn ? 'Top sales performance' : 'أعلى إنجاز مبيعات',
          },
          {
            icon: Users,
            value: `${activeCCount} ${t('reports.cashiersUnit')}`,
            label: t('reports.totalActiveCashiers'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: isEn ? 'Active in period' : 'باشروا البيع بالفترة',
          },
          {
            icon: Banknote,
            value: formatReportAmount(avgC),
            label: t('reports.avgSalesPerCashier'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: isEn ? 'Avg. sales per employee' : 'معدل مبيعات الموظف',
          },
        ];
      }

      case 'maintenance': {
        const maintInvs = cloudInvoices.filter(inv => inv.type === 'maintenance' && isValidActiveInvoice(inv) && isDateInRange(toLocalDateString(inv.createdAt), dateRange.from, dateRange.to));
        const mTot = maintInvs.reduce((s, inv) => s + inv.total, 0);
        const mProf = maintInvs.reduce((s, inv) => s + realizedProfitToDate(inv), 0);
        const mCount = maintInvs.length;
        const mAvg = mCount > 0 ? mTot / mCount : 0;
        return [
          {
            icon: Banknote,
            value: formatReportAmount(mTot),
            label: t('reports.totalMaintenanceServices'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: isEn ? 'Maintenance revenue in period' : 'عائد الصيانة بالفترة',
          },
          {
            icon: TrendingUp,
            value: formatReportAmount(mProf),
            label: t('reports.maintenanceNetProfit'),
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: mTot > 0 ? (isEn ? `Profit margin: ${Math.round((mProf / mTot) * 100)}%` : `هامش ربح: ${Math.round((mProf / mTot) * 100)}%`) : (isEn ? 'Maintenance profit' : 'أرباح الصيانة'),
          },
          {
            icon: ShoppingBag,
            value: `${mCount} ${t('reports.invoicesUnit')}`,
            label: t('reports.maintenanceInvoicesCount'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: isEn ? 'Devices received / repaired' : 'أجهزة مستلمة/مصلحة',
          },
          {
            icon: Clock,
            value: formatReportAmount(mAvg),
            label: t('reports.avgMaintenanceInvoice'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: isEn ? 'Average service cost' : 'متوسط تكلفة الخدمة',
          },
        ];
      }

      default:
        return [
          {
            icon: Banknote,
            value: formatReportAmount(reportData.summary.totalSales),
            label: t('reports.totalSales'),
            color: 'text-primary',
            bg: 'bg-primary/10',
            subtext: salesTrend.label,
          },
          {
            icon: TrendingUp,
            value: formatReportAmount(grossProfit),
            label: isRTL ? 'الربح المحقق' : 'Realized profit',
            color: 'text-success',
            bg: 'bg-success/10',
            subtext: isEn ? `Net after expenses: \u2066${formatReportAmount(netProfit)}\u2069` : `الصافي بعد المصاريف: \u2066${formatReportAmount(netProfit)}\u2069`,
          },
          {
            icon: ShoppingBag,
            value: `${reportData.summary.totalOrders} ${t('reports.ordersUnit')}`,
            label: t('reports.ordersCount'),
            color: 'text-info',
            bg: 'bg-info/10',
            subtext: reportData.summary.totalOrders > 0 ? (isEn ? `${reportData.summary.totalOrders} completed orders` : `${reportData.summary.totalOrders} طلب مكتمل`) : (isEn ? 'No orders' : 'لا توجد طلبات'),
          },
          {
            icon: Clock,
            value: formatReportAmount(reportData.summary.avgOrderValue),
            label: t('reports.avgOrderValue'),
            color: 'text-warning',
            bg: 'bg-warning/10',
            subtext: reportData.allCustomers.length > 0 ? (isEn ? `${reportData.allCustomers.length} customers in period` : `${reportData.allCustomers.length} عميل بالفترة`) : (isEn ? 'Per recorded order' : 'لكل طلب مسجل'),
          },
        ];
    }
  }, [
    activeReport,
    reportData,
    profitLedger,
    periodAdjustments,
    cloudExpenses,
    profitMargin,
    salesTrend,
    getFilteredProductsForReport,
    getFilteredDebtsForReport,
    cloudCustomers,
    getFilteredPurchasesForReport,
    getFilteredExpensesForReport,
    expenseReportData,
    partnerReportData,
    closingDay,
    dateRange,
    cloudInvoices,
    isEn,
    isRTL,
    t,
  ]);

  const handleExportPDF = useCallback(async () => {
    const storeInfo = getStoreInfo();
    if (isLoading) { toast.error(t('reports.waitForData')); return; }
    const currentSummary = summaryCards.map(c => ({ label: c.label, value: c.value }));
    try {
      switch (activeReport) {
        case 'sales':
        case 'profits': {
          const exportRows = getExportInvoiceRows();
          if (!salesExportHasData(exportRows.length)) { toast.error(t('reports.noDataToExport')); return; }
          await exportInvoicesToPDF(exportRows, storeInfo, { start: dateRange.from, end: dateRange.to }, currentSummary);
          break;
        }
        case 'products':
        case 'inventory': {
          const filteredProducts = getFilteredProductsForReport();
          if (filteredProducts.length === 0) { toast.error(t('reports.noProductsToExport')); return; }
          await exportProductsToPDF(filteredProducts.map(p => ({
            name: p.name, barcode: p.barcode || '', category: p.category || 'بدون تصنيف',
            costPrice: p.costPrice || 0, salePrice: p.salePrice || 0, quantity: p.quantity || 0,
            minStockLevel: p.minStockLevel || 0,
          })), storeInfo, currentSummary);
          break;
        }
        case 'inventory-stock':
        case 'stock-discrepancy': {
          const filteredProducts = getFilteredProductsForReport();
          if (filteredProducts.length === 0) { toast.error(t('reports.noProductsToExport')); return; }
          await exportToPDF({
            title: 'كشف الجرد الفعلي للمخزون',
            subtitle: `الفترة: ${dateRange.from} إلى ${dateRange.to}`,
            storeName: storeInfo.name,
            storePhone: storeInfo.phone,
            storeAddress: storeInfo.address,
            summary: currentSummary,
            columns: [
              { header: 'اسم المنتج', key: 'name' },
              { header: 'الباركود', key: 'barcode' },
              { header: 'التصنيف', key: 'category' },
              { header: 'الرصيد الدفتري', key: 'quantity' },
              { header: 'سعر التكلفة', key: 'costPrice' },
              { header: 'إجمالي القيمة', key: 'totalValue' },
            ],
            data: filteredProducts.map(p => ({
              name: p.name,
              barcode: p.barcode || '-',
              category: p.category || 'عام',
              quantity: p.quantity || 0,
              costPrice: formatReportAmount(p.costPrice || 0),
              totalValue: formatReportAmount((p.quantity || 0) * (p.costPrice || 0)),
            })),
            fileName: `inventory-audit-${dateRange.from}.pdf`,
          });
          break;
        }
        case 'purchases': {
          const filteredPurchases = getFilteredPurchasesForReport();
          if (filteredPurchases.length === 0) { toast.error(isEn ? 'No purchase invoices in the selected period to export' : 'لا توجد فواتير مشتريات في الفترة المحددة للتصدير'); return; }
          const reportCurr = getReportCurrency();
          const currDef = getCurrencyDef(reportCurr.code);
          const exportSnapshot = {
            code: reportCurr.code,
            name: reportCurr.name,
            symbol: reportCurr.symbol,
            rate: reportCurr.isUsd ? 1 : reportCurr.rate,
            decimals: currDef.decimals,
          };
          await exportToPDF({
            title: 'تقرير فواتير المشتريات',
            subtitle: `الفترة من ${dateRange.from} إلى ${dateRange.to} - العملة: ${exportSnapshot.name} (${exportSnapshot.symbol})`,
            storeName: storeInfo.name,
            storePhone: storeInfo.phone,
            storeAddress: storeInfo.address,
            currency: exportSnapshot,
            summary: currentSummary,
            columns: [
              { header: 'رقم الفاتورة', key: 'invoiceNumber' },
              { header: 'المورد', key: 'supplierName' },
              { header: 'التاريخ', key: 'date' },
              { header: `الإجمالي المتوقع (${exportSnapshot.symbol})`, key: 'expectedTotal', kind: 'money' },
              { header: `الإجمالي الفعلي (${exportSnapshot.symbol})`, key: 'actualTotal', kind: 'money' },
              { header: 'عدد الأصناف', key: 'itemsCount', kind: 'quantity' },
              { header: 'الحالة', key: 'status' },
            ],
            data: filteredPurchases.map(p => ({
              invoiceNumber: p.invoice_number || p.id,
              supplierName: p.supplier_name || 'مورد عام',
              date: toLocalDateString(p.created_at || p.invoice_date),
              expectedTotal: roundForCurrency((p.expected_grand_total || 0) * exportSnapshot.rate, exportSnapshot.code),
              actualTotal: roundForCurrency((p.actual_grand_total || p.expected_grand_total || 0) * exportSnapshot.rate, exportSnapshot.code),
              itemsCount: p.actual_items_count || p.expected_items_count || 0,
              status: p.status === 'finalized' ? 'معتمدة ومكتملة' : p.status === 'reconciled' ? 'تمت المطابقة' : 'مسودة',
            })),
            fileName: `purchases-${dateRange.from}-to-${dateRange.to}.pdf`,
          });
          break;
        }
        case 'debts': {
          const filteredDebts = getFilteredDebtsForReport();
          if (filteredDebts.length === 0) { toast.error(isEn ? 'No debts to export' : 'لا توجد ديون للتصدير'); return; }
          const reportCurr = getReportCurrency();
          const currDef = getCurrencyDef(reportCurr.code);
          const exportSnapshot = {
            code: reportCurr.code,
            name: reportCurr.name,
            symbol: reportCurr.symbol,
            rate: reportCurr.isUsd ? 1 : reportCurr.rate,
            decimals: currDef.decimals,
          };
          const totalDebtVal = filteredDebts.reduce((s, d) => s + (d.totalDebt || 0), 0);
          const totalPaidVal = filteredDebts.reduce((s, d) => s + (d.totalPaid || 0), 0);
          const remainingDebtVal = filteredDebts.reduce((s, d) => s + (d.remainingDebt ?? Math.max(0, (d.totalDebt || 0) - (d.totalPaid || 0))), 0);
          await exportToPDF({
            title: 'تقرير الديون والبيع المؤجل',
            reportType: 'تقرير الديون والبيع المؤجل',
            subtitle: `تاريخ التقرير: ${dateRange.to} - العملة: ${exportSnapshot.name} (${exportSnapshot.symbol})`,
            storeName: storeInfo.name,
            storePhone: storeInfo.phone,
            storeAddress: storeInfo.address,
            currency: exportSnapshot,
            summary: [
              { label: 'إجمالي الديون', value: formatReportAmount(totalDebtVal) },
              { label: 'إجمالي المسدد', value: formatReportAmount(totalPaidVal) },
              { label: 'المتبقي للتحصيل', value: formatReportAmount(remainingDebtVal) },
              { label: 'عدد الديون', value: filteredDebts.length },
            ],
            columns: [
              { header: 'العميل', key: 'customerName' },
              { header: `المبلغ الإجمالي (${exportSnapshot.symbol})`, key: 'totalDebt', kind: 'money' },
              { header: `المسدد (${exportSnapshot.symbol})`, key: 'totalPaid', kind: 'money' },
              { header: `المتبقي (${exportSnapshot.symbol})`, key: 'remainingDebt', kind: 'money' },
              { header: 'تاريخ الاستحقاق', key: 'dueDate' },
              { header: 'الحالة', key: 'status_label' },
            ],
            data: filteredDebts.map(d => ({
              customerName: d.customerName || 'عميل',
              totalDebt: roundForCurrency((d.totalDebt || 0) * exportSnapshot.rate, exportSnapshot.code),
              totalPaid: roundForCurrency((d.totalPaid || 0) * exportSnapshot.rate, exportSnapshot.code),
              remainingDebt: roundForCurrency((d.remainingDebt ?? Math.max(0, (d.totalDebt || 0) - (d.totalPaid || 0))) * exportSnapshot.rate, exportSnapshot.code),
              dueDate: d.dueDate || '-',
              status_label: d.status === 'fully_paid' ? 'مسدد' : d.status === 'partially_paid' ? 'مسدد جزئياً' : d.status === 'overdue' ? 'متأخر' : 'مستحق',
            })),
            totals: {
              totalDebt: roundForCurrency(totalDebtVal * exportSnapshot.rate, exportSnapshot.code),
              totalPaid: roundForCurrency(totalPaidVal * exportSnapshot.rate, exportSnapshot.code),
              remainingDebt: roundForCurrency(remainingDebtVal * exportSnapshot.rate, exportSnapshot.code),
            },
            fileName: `debts-report-${dateRange.to}.pdf`,
            orientation: 'landscape',
          });
          break;
        }
        case 'cashier-performance': {
          // Review of 1.5.305: the engine's per-invoice figures (sale day, refunds on their day, realized profit in the range)
          const cashierMap = new Map(cashierPerformanceRows(reportData.invoiceSales, cloudInvoices, isEn ? 'General Cashier' : 'كاشير عام')
            .map(r => [r.name, { count: r.invoiceCount, total: r.totalSales, profit: r.totalProfit, cash: r.cashSales, digital: r.digitalSales, debt: r.debtSales }] as const));
          if (cashierMap.size === 0) { toast.error(t('reports.noDataToExport')); return; }
          await exportToPDF({
            title: 'تقرير أداء موظفي الكاشير',
            subtitle: `الفترة من ${dateRange.from} إلى ${dateRange.to}`,
            storeName: storeInfo.name,
            storePhone: storeInfo.phone,
            storeAddress: storeInfo.address,
            summary: currentSummary,
            columns: [
              { header: 'اسم الكاشير', key: 'name' },
              { header: 'عدد الفواتير', key: 'count' },
              { header: 'إجمالي المبيعات', key: 'sales' },
              { header: 'متوسط الفاتورة', key: 'avg' },
              { header: 'إجمالي الأرباح', key: 'profit' },
              { header: 'نقدي', key: 'cash' },
              { header: 'رقمي', key: 'digital' },
              { header: 'آجل', key: 'debt' },
            ],
            data: Array.from(cashierMap.entries()).map(([name, data]) => ({
              name,
              count: data.count,
              sales: formatReportAmount(data.total),
              avg: formatReportAmount(data.count > 0 ? data.total / data.count : 0),
              profit: formatReportAmount(data.profit),
              cash: formatReportAmount(data.cash),
              digital: formatReportAmount(data.digital),
              debt: formatReportAmount(data.debt),
            })),
            fileName: `cashier-performance-${dateRange.from}.pdf`,
          });
          break;
        }
        case 'maintenance': {
          const maintInvoices = cloudInvoices.filter(inv => inv.type === 'maintenance' && isValidActiveInvoice(inv) && isDateInRange(toLocalDateString(inv.createdAt), dateRange.from, dateRange.to));
          if (maintInvoices.length === 0) { toast.error(isEn ? 'No maintenance invoices in this period' : 'لا توجد فواتير صيانة في هذه الفترة'); return; }
          await exportToPDF({
            title: 'تقرير خدمات الصيانة',
            subtitle: `الفترة من ${dateRange.from} إلى ${dateRange.to}`,
            storeName: storeInfo.name,
            storePhone: storeInfo.phone,
            storeAddress: storeInfo.address,
            summary: currentSummary,
            columns: [
              { header: 'رقم الفاتورة', key: 'id' },
              { header: 'العميل', key: 'customer' },
              { header: 'التاريخ', key: 'date' },
              { header: 'المبلغ الإجمالي', key: 'total' },
              { header: 'الربح', key: 'profit' },
              { header: 'طريقة الدفع', key: 'payment' },
            ],
            data: maintInvoices.map(inv => ({
              id: inv.id,
              customer: inv.customerName || 'عميل نقدي',
              date: toLocalDateString(inv.createdAt),
              total: formatReportAmount(inv.total),
              profit: formatReportAmount(realizedProfitToDate(inv)),
              payment: inv.paymentType,
            })),
            fileName: `maintenance-report-${dateRange.from}.pdf`,
          });
          break;
        }
        case 'top-products':
        case 'product-movement': {
          if (reportData.allProducts.length === 0) { toast.error(t('reports.noProductsSold')); return; }
          await exportToPDF({
            title: activeReport === 'product-movement' ? 'تقرير حركة المنتجات' : 'تقرير المنتجات الأكثر مبيعاً',
            subtitle: `الفترة من ${dateRange.from} إلى ${dateRange.to}`,
            storeName: storeInfo.name,
            storePhone: storeInfo.phone,
            storeAddress: storeInfo.address,
            summary: currentSummary,
            columns: [
              { header: 'الترتيب', key: 'rank' },
              { header: 'اسم المنتج', key: 'name' },
              { header: 'الكمية المباعة', key: 'sales' },
              { header: 'إجمالي الإيراد', key: 'revenue' },
              { header: 'إجمالي الأرباح', key: 'profit' },
            ],
            data: reportData.allProducts.map((p, idx) => ({
              rank: idx + 1,
              name: p.name,
              sales: `${p.sales} قطعة`,
              revenue: formatReportAmount(p.revenue),
              profit: formatReportAmount(p.profit),
            })),
            fileName: `${activeReport}-${dateRange.from}.pdf`,
          });
          break;
        }
        case 'daily-closing': {
          const salesInRange = reportData.dailySales;
          if (salesInRange.length === 0) { toast.error(t('reports.noDataToExport')); return; }
          await exportToPDF({
            title: 'تقرير الإغلاق اليومي',
            subtitle: `الفترة من ${dateRange.from} إلى ${dateRange.to}`,
            storeName: storeInfo.name,
            storePhone: storeInfo.phone,
            storeAddress: storeInfo.address,
            summary: currentSummary,
            columns: [
              { header: 'التاريخ', key: 'date' },
              { header: 'إجمالي المبيعات', key: 'sales' },
              { header: 'عدد الطلبات', key: 'orders' },
            ],
            data: salesInRange.map(d => ({
              date: d.date,
              sales: formatReportAmount(d.sales),
              orders: d.orders,
            })),
            fileName: `daily-closing-${dateRange.from}.pdf`,
          });
          break;
        }
        case 'customers': {
          const filteredCustomers = getFilteredCustomersForReport();
          if (filteredCustomers.length === 0) { toast.error(t('reports.noCustomersToExport')); return; }
          await exportCustomersToPDF(filteredCustomers.map(c => ({
            name: c.name, phone: c.phone || '', totalPurchases: c.totalPurchases || 0,
            ordersCount: c.invoiceCount || 0, balance: c.totalDebt || 0,
          })), storeInfo, currentSummary);
          break;
        }
        case 'partners': {
          if (cloudPartners.length === 0) { toast.error(t('reports.noPartnersToExport')); return; }
          const ex = buildPartnersStatementExport();
          await exportToPDF({
            title: 'كشف حساب الشركاء', reportType: 'كشف حساب الشركاء', subtitle: ex.subtitle,
            storeName: storeInfo.name, storePhone: storeInfo.phone, storeAddress: storeInfo.address,
            currency: ex.snap, summary: ex.summary, columns: ex.columns,
            // PDF only: «(200.00 SAR)» → «SAR 200.00» and no brackets, the order jsPDF's bidi prints correctly; Excel keeps the stored text
            data: ex.data.map(r => ({ ...r, notes: String(r.notes ?? '').replace(/\(?\s*(-?[\d.,]+)\s+([A-Z]{3})\s*\)?/g, '$2 $1').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim() })),
            orientation: 'landscape', fileName: `partners-statement-${dateRange.from}-to-${dateRange.to}.pdf`,
          });
          break;
        }
        case 'partner-detailed': {
          if (cloudPartners.length === 0) { toast.error(t('reports.noPartnersToExport')); return; }
          await exportPartnersToPDF(cloudPartners.map(p => ({
            name: p.name, sharePercentage: p.sharePercentage || 0, currentCapital: p.currentCapital || 0,
            totalProfit: p.totalProfitEarned || 0, totalWithdrawn: p.totalWithdrawn || 0, currentBalance: p.currentBalance || 0,
          })), storeInfo, currentSummary);
          break;
        }
        case 'expenses': {
          const filteredExpenses = getFilteredExpensesForReport();
          if (filteredExpenses.length === 0) { toast.error(t('reports.noExpensesToExport')); return; }
          await exportExpensesToPDF(filteredExpenses.map(e => ({
            id: e.id, type: e.type, typeLabel: e.typeLabel, amount: e.amount || 0,
            date: e.date, notes: e.notes || '',
          })), storeInfo, { start: dateRange.from, end: dateRange.to }, currentSummary);
          break;
        }
        default: {
          toast.info(isEn ? 'Report exported' : 'تم تصدير التقرير');
        }
      }
      toast.success(t('reports.exportSuccessPDF'));
    } catch (error) {
      console.error('PDF export error:', error);
      toast.error(t('reports.exportError'));
    }
  }, [
    dateRange,
    activeReport,
    cloudPartners,
    cloudInvoices,
    reportData,
    isLoading,
    t,
    summaryCards,
    getExportInvoiceRows,
    salesExportHasData,
    getFilteredProductsForReport,
    getFilteredCustomersForReport,
    getFilteredDebtsForReport,
    getFilteredPurchasesForReport,
    getFilteredExpensesForReport,
    buildPartnersStatementExport,
    isEn,
  ]);

  const handleExportExcel = useCallback(async () => {
    const currentSummary = summaryCards.map(c => ({ label: c.label, value: c.value }));
    try {
      switch (activeReport) {
        case 'sales':
        case 'profits': {
          const exportRows = getExportInvoiceRows();
          if (!salesExportHasData(exportRows.length)) { toast.error(t('reports.noDataToExport')); return; }
          await exportInvoicesToExcel(exportRows, { start: dateRange.from, end: dateRange.to }, currentSummary);
          break;
        }
        case 'products':
        case 'inventory': {
          const filteredProducts = getFilteredProductsForReport();
          if (filteredProducts.length === 0) { toast.error(t('reports.noProductsToExport')); return; }
          await exportProductsToExcel(filteredProducts, currentSummary);
          break;
        }
        case 'inventory-stock':
        case 'stock-discrepancy': {
          const filteredProducts = getFilteredProductsForReport();
          if (filteredProducts.length === 0) { toast.error(t('reports.noProductsToExport')); return; }
          await exportToExcel({
            title: 'كشف الجرد الفعلي للمخزون',
            sheetName: 'الجرد الفعلي',
            summary: currentSummary,
            columns: [
              { header: 'اسم المنتج', key: 'name', width: 25 },
              { header: 'الباركود', key: 'barcode', width: 18 },
              { header: 'التصنيف', key: 'category', width: 18 },
              { header: 'الرصيد الدفتري', key: 'quantity', width: 15 },
              { header: 'سعر التكلفة', key: 'costPrice', width: 15 },
              { header: 'إجمالي القيمة', key: 'totalValue', width: 18 },
            ],
            data: filteredProducts.map(p => ({
              name: p.name,
              barcode: p.barcode || '-',
              category: p.category || 'عام',
              quantity: p.quantity || 0,
              costPrice: p.costPrice || 0,
              totalValue: (p.quantity || 0) * (p.costPrice || 0),
            })),
            fileName: `inventory-audit-${dateRange.from}.xlsx`,
          });
          break;
        }
        case 'purchases': {
          const filteredPurchases = getFilteredPurchasesForReport();
          if (filteredPurchases.length === 0) { toast.error(isEn ? 'No purchase invoices to export' : 'لا توجد فواتير مشتريات للتصدير'); return; }
          const reportCurr = getReportCurrency();
          const currDef = getCurrencyDef(reportCurr.code);
          const exportSnapshot = {
            code: reportCurr.code,
            name: reportCurr.name,
            symbol: reportCurr.symbol,
            rate: reportCurr.isUsd ? 1 : reportCurr.rate,
            decimals: currDef.decimals,
          };
          await exportToExcel({
            title: 'تقرير فواتير المشتريات',
            subtitle: `الفترة من ${dateRange.from} إلى ${dateRange.to} - العملة: ${exportSnapshot.name} (${exportSnapshot.symbol})`,
            sheetName: 'المشتريات',
            currency: exportSnapshot,
            summary: currentSummary,
            columns: [
              { header: 'رقم الفاتورة', key: 'invoiceNumber', width: 18 },
              { header: 'المورد', key: 'supplierName', width: 22 },
              { header: 'التاريخ', key: 'date', width: 15 },
              { header: `الإجمالي المتوقع (${exportSnapshot.symbol})`, key: 'expectedTotal', width: 16, kind: 'money' },
              { header: `الإجمالي الفعلي (${exportSnapshot.symbol})`, key: 'actualTotal', width: 16, kind: 'money' },
              { header: 'عدد الأصناف', key: 'itemsCount', width: 14, kind: 'quantity' },
              { header: 'الحالة', key: 'status', width: 16 },
            ],
            data: filteredPurchases.map(p => ({
              invoiceNumber: p.invoice_number || p.id,
              supplierName: p.supplier_name || 'مورد عام',
              date: toLocalDateString(p.created_at || p.invoice_date),
              expectedTotal: roundForCurrency((p.expected_grand_total || 0) * exportSnapshot.rate, exportSnapshot.code),
              actualTotal: roundForCurrency((p.actual_grand_total || p.expected_grand_total || 0) * exportSnapshot.rate, exportSnapshot.code),
              itemsCount: p.actual_items_count || p.expected_items_count || 0,
              status: p.status === 'finalized' ? 'معتمدة ومكتملة' : p.status === 'reconciled' ? 'تمت المطابقة' : 'مسودة',
            })),
            fileName: `purchases-${dateRange.from}.xlsx`,
          });
          break;
        }
        case 'debts': {
          const filteredDebts = getFilteredDebtsForReport();
          if (filteredDebts.length === 0) { toast.error(isEn ? 'No debts to export' : 'لا توجد ديون للتصدير'); return; }
          const reportCurr = getReportCurrency();
          const currDef = getCurrencyDef(reportCurr.code);
          const exportSnapshot = {
            code: reportCurr.code,
            name: reportCurr.name,
            symbol: reportCurr.symbol,
            rate: reportCurr.isUsd ? 1 : reportCurr.rate,
            decimals: currDef.decimals,
          };
          const totalDebtVal = filteredDebts.reduce((s, d) => s + (d.totalDebt || 0), 0);
          const totalPaidVal = filteredDebts.reduce((s, d) => s + (d.totalPaid || 0), 0);
          const remainingDebtVal = filteredDebts.reduce((s, d) => s + (d.remainingDebt ?? Math.max(0, (d.totalDebt || 0) - (d.totalPaid || 0))), 0);
          await exportToExcel({
            title: 'تقرير الديون والبيع المؤجل',
            reportType: 'تقرير الديون والبيع المؤجل',
            subtitle: `تاريخ التقرير: ${dateRange.to} - العملة: ${exportSnapshot.name} (${exportSnapshot.symbol})`,
            sheetName: 'الديون',
            currency: exportSnapshot,
            summary: [
              { label: 'إجمالي الديون', value: formatReportAmount(totalDebtVal) },
              { label: 'إجمالي المسدد', value: formatReportAmount(totalPaidVal) },
              { label: 'المتبقي للتحصيل', value: formatReportAmount(remainingDebtVal) },
              { label: 'عدد الديون', value: filteredDebts.length },
            ],
            columns: [
              { header: 'العميل', key: 'customerName', width: 22 },
              { header: `المبلغ الإجمالي (${exportSnapshot.symbol})`, key: 'totalDebt', width: 15, kind: 'money' },
              { header: `المسدد (${exportSnapshot.symbol})`, key: 'totalPaid', width: 15, kind: 'money' },
              { header: `المتبقي (${exportSnapshot.symbol})`, key: 'remainingDebt', width: 15, kind: 'money' },
              { header: 'تاريخ الاستحقاق', key: 'dueDate', width: 15 },
              { header: 'الحالة', key: 'status_label', width: 15 },
            ],
            data: filteredDebts.map(d => ({
              customerName: d.customerName || 'عميل',
              totalDebt: roundForCurrency((d.totalDebt || 0) * exportSnapshot.rate, exportSnapshot.code),
              totalPaid: roundForCurrency((d.totalPaid || 0) * exportSnapshot.rate, exportSnapshot.code),
              remainingDebt: roundForCurrency((d.remainingDebt ?? Math.max(0, (d.totalDebt || 0) - (d.totalPaid || 0))) * exportSnapshot.rate, exportSnapshot.code),
              dueDate: d.dueDate || '-',
              status_label: d.status === 'fully_paid' ? 'مسدد' : d.status === 'partially_paid' ? 'مسدد جزئياً' : d.status === 'overdue' ? 'متأخر' : 'مستحق',
            })),
            totals: {
              totalDebt: roundForCurrency(totalDebtVal * exportSnapshot.rate, exportSnapshot.code),
              totalPaid: roundForCurrency(totalPaidVal * exportSnapshot.rate, exportSnapshot.code),
              remainingDebt: roundForCurrency(remainingDebtVal * exportSnapshot.rate, exportSnapshot.code),
            },
            fileName: `debts-${dateRange.to}.xlsx`,
          });
          break;
        }
        case 'cashier-performance': {
          // Review of 1.5.305: the engine's per-invoice figures (sale day, refunds on their day, realized profit in the range)
          const cashierMap = new Map(cashierPerformanceRows(reportData.invoiceSales, cloudInvoices, isEn ? 'General Cashier' : 'كاشير عام')
            .map(r => [r.name, { count: r.invoiceCount, total: r.totalSales, profit: r.totalProfit, cash: r.cashSales, digital: r.digitalSales, debt: r.debtSales }] as const));
          if (cashierMap.size === 0) { toast.error(t('reports.noDataToExport')); return; }
          await exportToExcel({
            title: 'تقرير أداء موظفي الكاشير',
            sheetName: 'أداء الكاشير',
            summary: currentSummary,
            columns: [
              { header: 'اسم الكاشير', key: 'name', width: 22 },
              { header: 'عدد الفواتير', key: 'count', width: 15 },
              { header: 'إجمالي المبيعات', key: 'sales', width: 18 },
              { header: 'متوسط الفاتورة', key: 'avg', width: 18 },
              { header: 'إجمالي الأرباح', key: 'profit', width: 18 },
              { header: 'نقدي', key: 'cash', width: 15 },
              { header: 'رقمي', key: 'digital', width: 15 },
              { header: 'آجل', key: 'debt', width: 15 },
            ],
            data: Array.from(cashierMap.entries()).map(([name, data]) => ({
              name,
              count: data.count,
              sales: data.total,
              avg: data.count > 0 ? data.total / data.count : 0,
              profit: data.profit,
              cash: data.cash,
              digital: data.digital,
              debt: data.debt,
            })),
            fileName: `cashier-performance-${dateRange.from}.xlsx`,
          });
          break;
        }
        case 'maintenance': {
          const maintInvoices = cloudInvoices.filter(inv => inv.type === 'maintenance' && isValidActiveInvoice(inv) && isDateInRange(toLocalDateString(inv.createdAt), dateRange.from, dateRange.to));
          if (maintInvoices.length === 0) { toast.error(isEn ? 'No maintenance invoices to export' : 'لا توجد فواتير صيانة للتصدير'); return; }
          await exportToExcel({
            title: 'تقرير خدمات الصيانة',
            sheetName: 'خدمات الصيانة',
            summary: currentSummary,
            columns: [
              { header: 'رقم الفاتورة', key: 'id', width: 18 },
              { header: 'العميل', key: 'customer', width: 22 },
              { header: 'التاريخ', key: 'date', width: 15 },
              { header: 'المبلغ الإجمالي', key: 'total', width: 15 },
              { header: 'الربح', key: 'profit', width: 15 },
              { header: 'طريقة الدفع', key: 'payment', width: 15 },
            ],
            data: maintInvoices.map(inv => ({
              id: inv.id,
              customer: inv.customerName || 'عميل نقدي',
              date: toLocalDateString(inv.createdAt),
              total: inv.total,
              profit: realizedProfitToDate(inv),
              payment: inv.paymentType,
            })),
            fileName: `maintenance-${dateRange.from}.xlsx`,
          });
          break;
        }
        case 'top-products':
        case 'product-movement': {
          if (reportData.allProducts.length === 0) { toast.error(t('reports.noProductsSold')); return; }
          await exportToExcel({
            title: activeReport === 'product-movement' ? 'حركة المنتجات' : 'المنتجات الأكثر مبيعاً',
            sheetName: 'المنتجات',
            summary: currentSummary,
            columns: [
              { header: 'الترتيب', key: 'rank', width: 10 },
              { header: 'اسم المنتج', key: 'name', width: 25 },
              { header: 'الكمية المباعة', key: 'sales', width: 15 },
              { header: 'إجمالي الإيراد', key: 'revenue', width: 18 },
              { header: 'إجمالي الأرباح', key: 'profit', width: 18 },
            ],
            data: reportData.allProducts.map((p, idx) => ({
              rank: idx + 1,
              name: p.name,
              sales: p.sales,
              revenue: p.revenue,
              profit: p.profit,
            })),
            fileName: `${activeReport}-${dateRange.from}.xlsx`,
          });
          break;
        }
        case 'daily-closing': {
          const salesInRange = reportData.dailySales;
          if (salesInRange.length === 0) { toast.error(t('reports.noDataToExport')); return; }
          await exportToExcel({
            title: 'تقرير الإغلاق اليومي',
            sheetName: 'الإغلاق اليومي',
            summary: currentSummary,
            columns: [
              { header: 'التاريخ', key: 'date', width: 15 },
              { header: 'إجمالي المبيعات', key: 'sales', width: 18 },
              { header: 'عدد الطلبات', key: 'orders', width: 15 },
            ],
            data: salesInRange.map(d => ({
              date: d.date,
              sales: d.sales,
              orders: d.orders,
            })),
            fileName: `daily-closing-${dateRange.from}.xlsx`,
          });
          break;
        }
        case 'customers': {
          const filteredCustomers = getFilteredCustomersForReport();
          if (filteredCustomers.length === 0) { toast.error(t('reports.noCustomersToExport')); return; }
          await exportCustomersToExcel(filteredCustomers.map(c => ({
            name: c.name, phone: c.phone, totalPurchases: c.totalPurchases || 0,
            ordersCount: c.invoiceCount || 0, balance: c.totalDebt || 0,
          })), currentSummary);
          break;
        }
        case 'partners': {
          if (cloudPartners.length === 0) { toast.error(t('reports.noPartnersToExport')); return; }
          const ex = buildPartnersStatementExport();
          await exportToExcel({
            title: 'كشف حساب الشركاء', sheetName: 'كشف الشركاء', subtitle: ex.subtitle,
            currency: ex.snap, summary: ex.summary, columns: ex.columns, data: ex.data,
            fileName: `partners-statement-${dateRange.from}-to-${dateRange.to}.xlsx`,
          });
          break;
        }
        case 'partner-detailed':
          await exportPartnersToExcel(cloudPartners.map(p => ({
            name: p.name, sharePercentage: p.sharePercentage, initialCapital: p.initialCapital,
            currentCapital: p.currentCapital, totalProfit: p.totalProfitEarned,
            totalWithdrawn: p.totalWithdrawn, currentBalance: p.currentBalance,
          })), currentSummary);
          break;
        case 'expenses': {
          const filteredExpenses = getFilteredExpensesForReport();
          await exportExpensesToExcel(filteredExpenses.map(e => ({
            id: e.id, type: e.type, amount: e.amount, date: e.date, notes: e.notes,
          })), { start: dateRange.from, end: dateRange.to }, currentSummary);
          break;
        }
        default: {
          toast.info(isEn ? 'Report prepared' : 'تم تجهيز التقرير');
          return;
        }
      }
      toast.success(t('reports.exportSuccessExcel'));
    } catch (error) {
      console.error('Excel export error:', error);
      toast.error(t('reports.exportError'));
    }
  }, [
    dateRange,
    activeReport,
    cloudPartners,
    cloudInvoices,
    reportData,
    t,
    summaryCards,
    getExportInvoiceRows,
    salesExportHasData,
    getFilteredProductsForReport,
    getFilteredCustomersForReport,
    getFilteredDebtsForReport,
    getFilteredPurchasesForReport,
    getFilteredExpensesForReport,
    buildPartnersStatementExport,
    isEn,
  ]);

  const handleShareExpenseReport = (partnerName: string) => {
    const partnerExpenses = expenseReportData.expenses.filter(exp =>
      exp.distributions.some(d => d.partnerName === partnerName)
    );
    const partnerTotal = partnerExpenses.reduce((sum, exp) => {
      const dist = exp.distributions.find(d => d.partnerName === partnerName);
      return sum + (dist?.amount || 0);
    }, 0);
    const reportCurr = getReportCurrency();
    const report = `📊 تقرير المصاريف - ${partnerName}\n📅 الفترة: ${dateRange.from} إلى ${dateRange.to}\n💱 عملة التقرير: ${reportCurr.name} (${reportCurr.symbol})\n\n💰 إجمالي المصاريف المشتركة: ${formatReportAmount(partnerTotal)}\n\n📋 التفاصيل:\n${partnerExpenses.map(exp => {
      const dist = exp.distributions.find(d => d.partnerName === partnerName);
      return `• ${exp.date} - ${exp.typeLabel}: ${formatReportAmount(dist?.amount || 0)}`;
    }).join('\n')}\n\n---\nتم إنشاء التقرير بواسطة PosFlow`;
    window.open(`https://wa.me/?text=${encodeURIComponent(report)}`, '_blank');
    toast.success(t('reports.shareWhatsapp'));
  };

  const maxSales = Math.max(...reportData.dailySales.map(d => d.sales), 1);

  // 7-day Bar chart data ending on dateRange.to
  const chartDays = useMemo(() => {
    let validEndDate: Date;
    if (dateRange.to) {
      const parts = dateRange.to.split('-');
      if (parts.length === 3) {
        validEndDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      } else {
        validEndDate = new Date(dateRange.to);
      }
    } else {
      validEndDate = new Date();
    }
    if (isNaN(validEndDate.getTime())) validEndDate = new Date();

    const days: { date: string; dayNum: string; sales: number; profit: number; orders: number }[] = [];

    for (let i = 6; i >= 0; i--) {
      const d = new Date(validEndDate);
      d.setDate(d.getDate() - i);
      const dateStr = toLocalDateString(d);
      const dayNum = String(d.getDate());
      const salesData = reportData.allDailySales.find(s => s.date === dateStr);
      days.push({
        date: dateStr,
        dayNum,
        sales: salesData ? salesData.sales : 0,
        profit: salesData ? salesData.profit : 0,
        orders: salesData ? salesData.orders : 0,
      });
    }
    return days;
  }, [dateRange.to, reportData.allDailySales]);

  const maxChartSales = useMemo(() => Math.max(...chartDays.map(d => d.sales), 1), [chartDays]);

  const topChartDay = useMemo(() => {
    const sorted = [...chartDays].sort((a, b) => b.sales - a.sales);
    return sorted[0] || chartDays[chartDays.length - 1];
  }, [chartDays]);

  const activeChartDay = useMemo(() => {
    if (selectedDayDate) {
      const found = chartDays.find(d => d.date === selectedDayDate);
      if (found) return found;
    }
    return topChartDay;
  }, [chartDays, selectedDayDate, topChartDay]);

  const storeInfo = getStoreInfo(); // read on every render: a memo kept the default name «متجري» from before the settings loaded

  const handleSwitchView = (tab: 'summary' | 'detailed' | 'comprehensive') => {
    setViewTab(tab);
    setSalesViewMode(tab === 'detailed' ? 'detailed' : 'summary');
  };

  const handleSelectReportFromModal = (reportId: string, _reportName?: string) => {
    setIsAllReportsModalOpen(false);
    setActiveReport(reportId);
    if (reportId === 'sales') {
      setViewTab('summary');
    }
  };

  const ALL_REPORT_SECTIONS = useMemo(() => [
    {
      category: t('reports.category.sales') || 'المبيعات والأرباح',
      items: [
        { id: 'sales', name: t('reports.sales'), icon: ShoppingCart, bg: 'bg-success/15 text-success' },
        { id: 'profits', name: t('reports.profitLoss'), icon: TrendingUp, bg: 'bg-success/15 text-success' },
        { id: 'partner-detailed', name: t('reports.partnerDetailedReport'), icon: ClipboardList, bg: 'bg-info/15 text-info' },
        { id: 'expenses', name: t('reports.expenses'), icon: Receipt, bg: 'bg-destructive/15 text-destructive' },
        { id: 'returns-discounts', name: t('reports.returnsDiscounts'), icon: Undo2, bg: 'bg-warning/15 text-warning' },
        { id: 'tax-summary', name: t('reports.taxSummary'), icon: Receipt, bg: 'bg-muted text-muted-foreground' },
      ]
    },
    {
      category: t('reports.category.inventory') || 'المخزون والمشتريات',
      items: [
        { id: 'top-products', name: t('reports.topProducts'), icon: Flame, bg: 'bg-warning/15 text-warning' },
        ...(!noInventory ? [
          { id: 'inventory', name: t('reports.inventoryValueCost'), icon: Package, bg: 'bg-warning/15 text-warning' },
          { id: 'product-movement', name: t('reports.productMovement'), icon: RefreshCw, bg: 'bg-primary/15 text-primary' },
          { id: 'inventory-stock', name: t('reports.inventoryStockDiscrepancy'), icon: ClipboardCheck, bg: 'bg-info/15 text-info' },
          { id: 'product-profit', name: t('reports.productProfitability'), icon: DollarSign, bg: 'bg-success/15 text-success' },
          { id: 'slow-moving-stock', name: t('reports.slowMovingStock'), icon: AlertTriangle, bg: 'bg-warning/15 text-warning' },
        ] : []),
        { id: 'purchases', name: t('reports.purchasesInvoices'), icon: FileText, bg: 'bg-info/15 text-info' },
      ]
    },
    {
      category: t('reports.category.debts') || 'الديون والشركاء',
      items: [
        { id: 'debts', name: t('reports.debtsDeferredSale'), icon: Banknote, bg: 'bg-destructive/15 text-destructive' },
        { id: 'customers', name: t('reports.customers'), icon: Users, bg: 'bg-primary/15 text-primary' },
        { id: 'partners', name: t('reports.partners'), icon: UsersRound, bg: 'bg-success/15 text-success' },
        { id: 'debt-writeoffs', name: t('reports.debtWriteoffs'), icon: Undo2, bg: 'bg-destructive/15 text-destructive' },
        { id: 'receivables-aging', name: t('reports.receivablesAging'), icon: Clock, bg: 'bg-destructive/15 text-destructive' },
      ]
    },
    {
      category: t('reports.category.admin') || 'الصندوق والعمليات',
      items: [
        { id: 'daily-closing', name: t('reports.dailyClosing'), icon: Lock, bg: 'bg-pink-100/70 dark:bg-pink-950/60 text-pink-600' },
        { id: 'period-closing', name: t('reports.periodClosing'), icon: Lock, bg: 'bg-muted text-muted-foreground' },
        { id: 'cashier-performance', name: t('reports.cashierPerformance'), icon: UserCheck, bg: 'bg-info/15 text-info' },
        ...(visibleSections.maintenance ? [{ id: 'maintenance', name: t('reports.maintenanceServices'), icon: ClipboardList, bg: 'bg-violet-100/70 dark:bg-violet-950/60 text-violet-600' }] : []),
        ...(storeType === 'bookstore' ? [{ id: 'library', name: t('reports.libraryReport'), icon: BookOpen, bg: 'bg-info/15 text-info' }] : []),
      ]
    }
  ], [t, noInventory, visibleSections.maintenance, storeType]);

  // ========== RENDER ==========

  return (

      <div className="p-3 sm:p-4 md:p-6 space-y-4 md:space-y-6 w-full max-w-4xl min-w-0 mx-auto overflow-x-hidden">
        <PageHeader
          title={t('reports.financialReportsTitle') || 'التقارير المالية'}
          icon={<BarChart3 className="w-5 h-5" />}
          actions={
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary shrink-0">
              <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>{t('reports.displayModeSmart') || 'الواجهة الذكية'}</span>
            </div>
          }
        />

        {/* Currency selection banner for reports (Single consolidated banner) */}
        <ReportCurrencyBanner />

        {/* مصفوفة أقسام التقارير المنظمة بدون أي تمرير أفقي (No Horizontal Scroll) */}
        <div className="bg-card rounded-2xl border border-border/70 p-3 sm:p-5 space-y-4 shadow-sm">
          {ALL_REPORT_SECTIONS.map((section, sIdx) => (
            <div key={sIdx} className="space-y-2">
              {/* عنوان القسم مع خط فاصل جمالي */}
              <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                <span className="w-1.5 h-3.5 rounded-full bg-primary" />
                <h3 className="text-xs sm:text-sm font-bold text-foreground">
                  {section.category}
                </h3>
              </div>

              {/* أزرار التقارير مصفوفة شبكياً متجاوبة دون أي سكرول */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {section.items.map((report) => {
                  const Icon = report.icon;
                  const isSelected = activeReport === report.id;

                  return (
                    <button
                      key={report.id}
                      type="button"
                      onClick={() => {
                        setActiveReport(report.id);
                        if (report.id === 'sales') {
                          setViewTab('summary');
                        }
                      }}
                      className={cn(
                        "flex items-center gap-2 p-2.5 rounded-xl text-xs font-bold transition-all border text-start select-none active:scale-98",
                        isSelected
                          ? "bg-primary text-primary-foreground border-primary shadow-xs font-black ring-2 ring-primary/20"
                          : "bg-muted/30 hover:bg-muted/70 text-foreground border-border/60"
                      )}
                    >
                      <div className={cn(
                        "w-7 h-7 rounded-lg flex items-center justify-center shrink-0",
                        isSelected ? "bg-primary-foreground/20 text-primary-foreground" : report.bg
                      )}>
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <span className="truncate">{report.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Date Filter & Search Hub */}
        <div className="bg-card rounded-2xl border border-border/70 p-3 sm:p-4 space-y-3 shadow-sm">
          {/* Preset Buttons */}
          <div className="bg-muted/40 p-1 rounded-2xl flex items-center justify-between border border-border/40 gap-1 text-xs">
            <button
              type="button"
              onClick={() => handleDatePreset('today')}
              className={cn(
                "flex-1 py-1.5 px-2 text-center rounded-xl font-medium transition-colors select-none text-xs",
                datePreset === 'today' ? "bg-primary text-primary-foreground font-bold shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t('dashboard.filterToday')}
            </button>
            <button
              type="button"
              onClick={() => handleDatePreset('yesterday')}
              className={cn(
                "flex-1 py-1.5 px-2 text-center rounded-xl font-medium transition-colors select-none text-xs",
                datePreset === 'yesterday' ? "bg-primary text-primary-foreground font-bold shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t('reports.yesterday') || (isRTL ? 'أمس' : 'Yesterday')}
            </button>
            <button
              type="button"
              onClick={() => handleDatePreset('week')}
              className={cn(
                "flex-1 py-1.5 px-2 text-center rounded-xl font-medium transition-colors select-none text-xs",
                datePreset === 'week' ? "bg-primary text-primary-foreground font-bold shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t('reports.week') || (isRTL ? 'الأسبوع' : 'Week')}
            </button>
            <button
              type="button"
              onClick={() => handleDatePreset('month')}
              className={cn(
                "flex-1 py-1.5 px-2 text-center rounded-xl font-medium transition-colors select-none text-xs",
                datePreset === 'month' ? "bg-primary text-primary-foreground font-bold shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t('dashboard.filterMonth')}
            </button>
            <button
              type="button"
              onClick={() => handleDatePreset('custom')}
              className={cn(
                "flex-1 py-1.5 px-2 text-center rounded-xl font-medium transition-colors select-none text-xs",
                datePreset === 'custom' ? "bg-primary text-primary-foreground font-bold shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t('reports.custom') || (isRTL ? 'مخصص' : 'Custom')}
            </button>
          </div>

          {/* Search & Export Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                type="text"
                value={filters.search}
                onChange={e => setFilters(prev => ({ ...prev, search: e.target.value }))}
                placeholder={t('reports.searchPlaceholder') || (isRTL ? 'بحث بالمنتج أو الرقم...' : 'Search product or number...')}
                className="ps-9 pe-9 text-xs"
              />
              {filters.search && (
                <button
                  type="button"
                  aria-label={t('common.clear') || (isRTL ? 'مسح البحث' : 'Clear search')}
                  onClick={() => setFilters(prev => ({ ...prev, search: '' }))}
                  className="absolute end-2 top-1/2 -translate-y-1/2 size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <Button
              variant="outline"
              size="icon"
              onClick={() => setShowFilterDrawer(v => !v)}
              className={cn(
                "shrink-0",
                showFilterDrawer && "border-primary bg-primary/10 text-primary"
              )}
              title={t('reports.extraFilter')}
              aria-label={t('reports.extraFilter')}
            >
              <Filter className="w-4 h-4 text-muted-foreground" />
            </Button>

            <Button
              variant="outline"
              onClick={() => loadCloudData(false)}
              disabled={isLoading || isRefreshingCloud}
              className="px-3 rounded-xl border-primary/30 bg-primary/5 hover:bg-primary/10 text-primary shrink-0 text-xs font-semibold gap-1.5"
              title={isRTL ? 'تحديث البيانات من السحابة' : 'Refresh Cloud Data'}
            >
              <RefreshCw className={cn("w-4 h-4", (isLoading || isRefreshingCloud) && "animate-spin")} />
              <span className="hidden sm:inline">{isRTL ? 'تحديث البيانات' : 'Refresh'}</span>
            </Button>

            <Button
              variant="outline"
              onClick={handleExportExcel}
              disabled={isLoading}
              className="px-3 rounded-xl border-success/40 bg-success/10 hover:bg-success/15 text-success shrink-0 text-xs font-semibold gap-1.5"
              title="Excel"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Excel</span>
            </Button>

            <Button
              variant="outline"
              onClick={handleExportPDF}
              disabled={isLoading}
              className="px-3 rounded-xl border-destructive/40 bg-destructive/10 hover:bg-destructive/15 text-destructive shrink-0 text-xs font-semibold gap-1.5"
              title="PDF"
            >
              <FileText className="w-4 h-4" />
              <span>PDF</span>
            </Button>
          </div>

          {/* Sub-bar: Dates & Auto update badge */}
          <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1 border-t border-border/40">
            <span className="font-medium text-success">
              ● {t('reports.autoUpdated')}
            </span>
            <div className="flex items-center gap-1.5 font-mono">
              <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
              <span dir="ltr" className="inline-block tabular-nums">{dateRange.from} — {dateRange.to}</span>
            </div>
          </div>
        </div>

        {/* Expandable Filter Drawer */}
        {showFilterDrawer && (
          <div className="bg-card rounded-2xl border border-border/70 p-4 space-y-3 shadow-sm animate-in fade-in duration-200">
            <div className="flex items-center justify-between pb-2 border-b border-border/40">
              <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <SlidersHorizontal className="w-4 h-4 text-primary" />
                <span>{t('reports.extraFilterData')}</span>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setShowFilterDrawer(false)} className="text-xs">
                {t('common.close')}
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground block">{t('reports.cashierFilter')}</label>
                <Select value={filters.cashierId} onValueChange={v => setFilters(prev => ({ ...prev, cashierId: v }))}>
                  <SelectTrigger className="min-h-11 sm:min-h-10 w-full text-xs rounded-[14px]">
                    <SelectValue placeholder={t('common.all')} />
                  </SelectTrigger>
                  <SelectContent className="max-h-[min(20rem,60dvh)] overflow-y-auto">
                    <SelectItem value="all">{t('reports.allCashiers')}</SelectItem>
                    {uniqueCashiers.map(c => (
                      <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground block">{t('reports.paymentMethod')}</label>
                <Select value={filters.paymentType} onValueChange={v => setFilters(prev => ({ ...prev, paymentType: v }))}>
                  <SelectTrigger className="min-h-11 sm:min-h-10 w-full text-xs rounded-[14px]">
                    <SelectValue placeholder={t('common.all')} />
                  </SelectTrigger>
                  <SelectContent className="max-h-[min(20rem,60dvh)] overflow-y-auto">
                    <SelectItem value="all">{t('reports.allMethods')}</SelectItem>
                    <SelectItem value="cash">{t('pos.cash')}</SelectItem>
                    {/* review of 1.5.307: the app records digital payments (POS), never card/transfer: those options always showed nothing */}
                    <SelectItem value="digital">{t('pos.payDigital') || 'دفع رقمي'}</SelectItem>
                    <SelectItem value="debt">{t('pos.debt')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground block">{t('reports.statusFilter')}</label>
                <Select value={filters.status} onValueChange={v => setFilters(prev => ({ ...prev, status: v }))}>
                  <SelectTrigger className="min-h-11 sm:min-h-10 w-full text-xs rounded-[14px]">
                    <SelectValue placeholder={t('common.all')} />
                  </SelectTrigger>
                  <SelectContent className="max-h-[min(20rem,60dvh)] overflow-y-auto">
                    <SelectItem value="all">{t('reports.allStatuses')}</SelectItem>
                    <SelectItem value="completed">{t('invoices.completed')}</SelectItem>
                    <SelectItem value="pending">{t('invoices.pending')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}



        {/* Dynamic Executive Metrics Cards Grid - adapts to activeReport */}
        {SUMMARY_CARD_REPORTS.has(activeReport) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          {summaryCards.map((card, idx) => {
            const Icon = card.icon;
            // النقر على البطاقة يفتح القسم المصدر بالفلاتر نفسها (الفواتير بنفس الفترة، المصاريف، العملاء، المنتجات)
            const cardTarget = (activeReport === 'sales' || activeReport === 'profits')
              ? invoicesLink({ from: dateRange.from, to: dateRange.to })
              : activeReport === 'expenses' ? '/expenses'
              : activeReport === 'customers' ? '/customers'
              : (activeReport === 'inventory' || activeReport === 'products' || activeReport === 'top-products' || activeReport === 'inventory-stock') ? '/products'
              : null;
            return (
              <div
                key={idx}
                onClick={cardTarget ? () => navigate(cardTarget) : undefined}
                className={cn(
                  cardTarget && "cursor-pointer hover:shadow-md active:scale-[0.99]",
                  "relative overflow-hidden rounded-2xl bg-card p-3.5 sm:p-4 shadow-sm flex flex-col justify-between min-h-[8.2rem] transition-[border-color,box-shadow] duration-200 border",
                  idx === 0 ? "border-2 border-primary/40 shadow-sm" : "border border-border/70 hover:border-border"
                )}
              >
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground text-xs font-semibold truncate max-w-[9.3rem]" title={card.label}>
                    {card.label}
                  </span>
                  <div className={cn("size-7 rounded-full flex items-center justify-center shrink-0", card.bg, card.color)}>
                    <Icon className="w-4 h-4" />
                  </div>
                </div>
                <div className="my-1">
                  <p className={cn("text-xl sm:text-2xl font-bold tracking-tight truncate", idx === 0 ? "text-primary" : "text-foreground")} title={String(card.value)}>
                    <span dir="ltr" className="inline-block tabular-nums">{card.value}</span>
                  </p>
                </div>
                <div className="flex items-start gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground min-w-0">
                  {idx === 0 && activeReport === 'sales' && (
                    salesTrend.isUp ? (
                      <ArrowUpRight className="w-3.5 h-3.5 text-success shrink-0" />
                    ) : (
                      <ArrowDownRight className="w-3.5 h-3.5 text-destructive shrink-0" />
                    )
                  )}
                  {card.subtext && <span className="min-w-0 break-words line-clamp-2" title={card.subtext}>{card.subtext}</span>}
                </div>
              </div>
            );
          })}
        </div>
        )}

        {/* View Mode Segmented Controls — unified capsule style */}
        <div className="bg-muted/60 p-1 rounded-2xl grid grid-cols-3 gap-1 w-full border border-border/40 shadow-xs select-none">
          <button
            type="button"
            onClick={() => {
              if (activeReport !== 'sales') setActiveReport('sales');
              handleSwitchView('summary');
            }}
            className={cn(
              "rounded-xl py-2 px-1 text-xs font-bold leading-tight transition-all duration-200 text-center select-none cursor-pointer flex items-center justify-center whitespace-normal",
              activeReport === 'sales' && viewTab === 'summary'
                ? "bg-gradient-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-card/60"
            )}
          >
            {t('reports.chartSummary')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeReport !== 'sales') setActiveReport('sales');
              handleSwitchView('detailed');
            }}
            className={cn(
              "rounded-xl py-2 px-1 text-xs font-bold leading-tight transition-all duration-200 text-center select-none cursor-pointer flex items-center justify-center whitespace-normal",
              activeReport === 'sales' && viewTab === 'detailed'
                ? "bg-gradient-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-card/60"
            )}
          >
            {t('reports.invoicesStatement')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeReport !== 'sales') setActiveReport('sales');
              handleSwitchView('comprehensive');
            }}
            className={cn(
              "rounded-xl py-2 px-1 text-xs font-bold leading-tight transition-all duration-200 text-center select-none cursor-pointer flex items-center justify-center whitespace-normal",
              activeReport === 'sales' && viewTab === 'comprehensive'
                ? "bg-gradient-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-card/60"
            )}
          >
            {t('reports.comprehensiveView')}
          </button>
        </div>

        {/* Sub-report Active Return Banner */}
        {activeReport !== 'sales' && (
          <div className="flex items-center justify-between bg-primary/10 rounded-2xl border border-primary/20 p-3 shadow-sm">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setActiveReport('sales');
                  setViewTab('summary');
                }}
                className="px-3 rounded-xl border-primary/30 bg-background text-primary font-semibold text-xs gap-1.5 shadow-sm"
              >
                <ArrowLeft className="w-4 h-4 rtl:rotate-180 text-primary" />
                <span>{t('reports.backToSummary')}</span>
              </Button>
              <span className="text-xs font-black text-foreground">
                {t('reports.displayedReport')} <span className="text-primary">{allReports.find(r => r.id === activeReport)?.label || activeReport}</span>
              </span>
            </div>
          </div>
        )}

        {/* Loading State - only shown if completely empty on initial load */}
        {isLoading && cloudInvoices.length === 0 && cloudProducts.length === 0 && (
          <div className="bg-card rounded-2xl border border-border p-8 text-center">
            <div className="w-16 h-16 mx-auto mb-3 rounded-full bg-primary/10 flex items-center justify-center">
              <Loader2 className="w-8 h-8 text-primary animate-spin" />
            </div>
            <p className="text-muted-foreground text-sm">{isEn ? "Loading data..." : "جاري تحميل البيانات..."}</p>
          </div>
        )}

        {/* ========== REPORT CONTENT ========== */}
        {/* Review of 1.5.307 (Gemini B): a ledger section that failed to load shows its last saved copy, said out loud */}
        {(profitLedger.staleSections?.length ?? 0) > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{isEn
              ? 'Some report data (refunds / inventory adjustments) could not be refreshed; the last saved copy is shown.'
              : 'تعذّر تحديث جزء من بيانات التقارير (المرتجعات / تسويات المخزون)؛ تُعرض آخر نسخة محفوظة.'}</span>
          </div>
        )}
        {/* Audit 2026-12-08: the debts / collections / write-offs of the ledger could not be read — a dated saved copy, or none */}
        {profitLedger.coreStatus === 'cached' && (
          <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{isEn
              ? `Debt collections and write-offs could not be refreshed; the copy saved on ${new Date(profitLedger.fetchedAt).toLocaleString()} is shown.`
              : `تعذّر تحديث تحصيلات الديون والشطب؛ تُعرض النسخة المحفوظة بتاريخ ${new Date(profitLedger.fetchedAt).toLocaleString('ar')}.`}</span>
          </div>
        )}
        {profitLedger.coreStatus === 'unavailable' && (
          <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{isEn
              ? 'Debt collections and write-offs could not be loaded and no saved copy exists: profit figures are INCOMPLETE until the connection returns.'
              : 'تعذّر تحميل تحصيلات الديون والشطب ولا توجد نسخة محفوظة: أرقام الربح غير مكتملة حتى يعود الاتصال.'}</span>
          </div>
        )}


        {/* Sales Report (Summary vs Detailed vs Comprehensive) */}
        {activeReport === 'sales' && (
          <div className="space-y-4">
            {viewTab === 'detailed' ? (
              <SalesDetailedReport
                invoices={cloudInvoices}
                dateRange={dateRange}
                invoiceMovements={reportData.invoiceMovements}
                hideExportToolbar={true}
                hideHeaderCard={true}
              />
            ) : viewTab === 'comprehensive' ? (
              <div className="space-y-4">
                <div className="w-full min-w-0 max-w-full overflow-hidden">
                  <Suspense fallback={<div className="h-48 flex items-center justify-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>}>
                    <ProfitTrendChart
                      days={60}
                      rows={profitTrendRows}
                      startDate={dateRange.from}
                      endDate={dateRange.to}
                      displayMode={reportDisplayMode === 'smart' ? 'chart' : 'table'}
                    />
                  </Suspense>
                </div>
                {reportData.topCustomers.length > 0 && (
                  <div className="bg-card rounded-2xl border border-border/70 p-4 shadow-sm">
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                        <Users className="w-4 h-4 text-primary" />
                        <span>{t('reports.topCustomers')}</span>
                      </h3>
                      <span className="text-xs text-muted-foreground font-mono">
                        {reportData.topCustomers.length}
                      </span>
                    </div>
                    {reportDisplayMode === 'smart' ? (
                      <div className="space-y-2">
                        {reportData.topCustomers.map((cust, idx) => (
                          <div key={idx} className="flex items-center justify-between p-2.5 rounded-xl bg-muted/20 border border-border/30">
                            <span className="text-xs font-bold text-foreground">{cust.name}</span>
                            <div className="text-end">
                              <span dir="ltr" className="inline-block tabular-nums text-xs font-bold text-primary">{formatReportAmount(cust.total)}</span>
                              <span className="text-[11px] text-muted-foreground ms-2">({cust.orders} {t('reports.orders')})</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-border/60">
                        <Table className="text-xs sm:text-sm">
                          <TableHeader>
                            <TableRow>
                              <TableHead className="text-center w-12">#</TableHead>
                              <TableHead className="text-start">{t('reports.customers')}</TableHead>
                              <TableHead className="text-end">{t('reports.orders')}</TableHead>
                              <TableHead className="text-end">{t('common.total')}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {reportData.topCustomers.map((cust, idx) => (
                              <TableRow key={idx}>
                                <TableCell className="text-center font-bold text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{idx + 1}</span></TableCell>
                                <TableCell className="text-start font-medium text-foreground">{cust.name}</TableCell>
                                <TableCell className="text-end text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{cust.orders}</span></TableCell>
                                <TableCell className="text-end font-bold text-primary"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(cust.total)}</span></TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <>
                {reportData.hasData && (
                  <>
                    {/* Daily Sales: Visual Chart in Smart Mode vs Tabular View in Professional Mode */}
                    {reportDisplayMode === 'smart' ? (
                    <div className="bg-card rounded-2xl border border-border/70 p-4 space-y-3.5 shadow-sm">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-primary shrink-0" />
                          <h3 className="text-sm font-bold text-foreground">{isEn ? "Daily Sales" : "المبيعات اليومية"}</h3>
                        </div>
                        <div className="bg-muted text-foreground border border-border/70 text-xs font-bold px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-sm">
                          <span dir="ltr" className="inline-block tabular-nums text-primary font-bold">{formatReportAmount(activeChartDay.sales)}</span>
                          <span aria-hidden="true" className="text-muted-foreground/50">|</span>
                          <span className="text-success font-bold">{isEn ? "Profit:" : "ربح:"} <span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(activeChartDay.profit)}</span></span>
                          <span aria-hidden="true" className="text-muted-foreground/50">|</span>
                          <span className="text-muted-foreground text-[11px]">{activeChartDay.orders} {isEn ? "orders" : "طلب"}</span>
                        </div>
                      </div>

                      {/* Vertical Bar Chart columns with explicit h-48 height & theme responsiveness */}
                      <div className="pt-4 pb-2">
                        <div className="grid grid-cols-7 gap-1.5 sm:gap-3 items-end h-48 min-h-[13.5rem] px-1 pb-1 border-b border-border/50">
                          {chartDays.map((day, idx) => {
                            const isSelected = day.date === activeChartDay.date;
                            const heightPct = day.sales > 0 
                              ? Math.max(14, (day.sales / maxChartSales) * 100) 
                              : 8;

                            return (
                              <div 
                                key={idx} 
                                onClick={() => setSelectedDayDate(day.date)}
                                className="flex flex-col items-center justify-end h-full gap-2 cursor-pointer group"
                              >
                                {isSelected && day.sales > 0 && (
                                  <span className="text-[11px] font-black text-primary animate-in fade-in zoom-in-95 duration-200">
                                    {formatReportAmount(Math.round(day.sales))}
                                  </span>
                                )}
                                <div className="w-full flex items-end justify-center h-full">
                                  <div 
                                    className={cn(
                                      "w-6 sm:w-9 rounded-t-xl transition-[height] duration-300",
                                      isSelected
                                        ? "bg-primary shadow-md shadow-primary/30"
                                        : day.sales > 0
                                          ? "bg-primary/40 hover:bg-primary/60"
                                          : "bg-muted/70 hover:bg-muted"
                                    )}
                                    style={{ height: `${heightPct}%` }}
                                  />
                                </div>
                                <span 
                                  className={cn(
                                    "text-[11px] sm:text-xs font-mono transition-colors",
                                    isSelected ? "text-primary font-black" : "text-muted-foreground font-medium"
                                  )}
                                >
                                  {day.dayNum}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Chart Footer */}
                      <div className="flex items-center justify-between pt-2 text-xs">
                        {activeChartDay.sales > 0 && activeChartDay.date === topChartDay.date ? (
                          <span className="text-success font-bold flex items-center gap-1">
                            <Sparkles className="w-3.5 h-3.5" />
                            {isEn ? `Top Weekly Sales (${formatReportAmount(activeChartDay.sales)})` : `أعلى مبيعات للأسبوع (${formatReportAmount(activeChartDay.sales)})`}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">{activeChartDay.orders} {isEn ? "recorded orders" : "طلبات مسجلة"}</span>
                        )}
                        <span className="text-muted-foreground font-mono text-[11px]">
                          {isEn ? "Date:" : "التاريخ:"} {activeChartDay.date}
                        </span>
                      </div>
                    </div>
                    ) : (
                      /* Tabular View in Professional Mode */
                      <div className="w-full min-w-0 overflow-x-auto rounded-2xl border border-border/70 bg-card p-4 space-y-3 shadow-sm">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-primary shrink-0" />
                            <h3 className="text-sm font-bold text-foreground">{t('reports.salesDailySummary')}</h3>
                          </div>
                          <div className="bg-muted text-foreground border border-border/70 text-xs font-bold px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-sm">
                            <span dir="ltr" className="inline-block tabular-nums text-primary font-bold">{formatReportAmount(activeChartDay.sales)}</span>
                            <span aria-hidden="true" className="text-muted-foreground/50">|</span>
                            <span className="text-success font-bold">{t('reports.profit')}: <span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(activeChartDay.profit)}</span></span>
                            <span aria-hidden="true" className="text-muted-foreground/50">|</span>
                            <span className="text-muted-foreground text-[11px]">{activeChartDay.orders} {t('reports.orders')}</span>
                          </div>
                        </div>

                        <div className="overflow-x-auto rounded-xl border border-border/60">
                          <Table className="min-w-[520px] text-xs sm:text-sm">
                            <TableHeader>
                              <TableRow>
                                <TableHead className="text-start">{t('reports.date')}</TableHead>
                                <TableHead className="text-end">{t('reports.sales')}</TableHead>
                                <TableHead className="text-end">{t('reports.profit')}</TableHead>
                                <TableHead className="text-end">{t('reports.orders')}</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {chartDays.map(day => (
                                <TableRow
                                  key={day.date}
                                  onClick={() => setSelectedDayDate(day.date)}
                                  className={cn(
                                    "cursor-pointer",
                                    day.date === activeChartDay.date && "bg-primary/5 font-semibold"
                                  )}
                                >
                                  <TableCell className="text-start font-medium text-foreground"><span dir="ltr" className="inline-block tabular-nums">{day.date}</span></TableCell>
                                  <TableCell className="text-end text-foreground font-medium"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(day.sales)}</span></TableCell>
                                  <TableCell className="text-end font-semibold text-success">
                                    <span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(day.profit)}</span>
                                  </TableCell>
                                  <TableCell className="text-end text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{day.orders}</span></TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                        <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
                          <span>{t('reports.displayedRowsCount')} {chartDays.length}</span>
                          <span className="font-mono text-[11px]">{t('reports.date')}: {activeChartDay.date}</span>
                        </div>
                      </div>
                    )}

{/* Top Products: Cards in Smart Mode vs Table in Professional Mode */}
                    {reportData.topProducts.length > 0 && (
                      <div className="bg-card rounded-2xl border border-border/70 p-4 space-y-3 shadow-sm">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-warning shrink-0" />
                            <h3 className="text-sm font-bold text-foreground">{t('reports.topProducts')}</h3>
                          </div>
                          <span className="text-xs text-muted-foreground font-medium">
                            {reportData.topProducts.length}
                          </span>
                        </div>

                        {reportDisplayMode === 'smart' ? (
                          <div className="space-y-2 pt-1">
                            {reportData.topProducts.map((product, idx) => (
                              <div 
                                key={idx} 
                                className="bg-muted/20 hover:bg-muted/40 transition-colors p-3 rounded-2xl flex items-center justify-between border border-border/40"
                              >
                                <div className="flex items-center gap-3">
                                  <span 
                                    className={cn(
                                      "w-7 h-7 rounded-xl text-xs font-black flex items-center justify-center shrink-0 shadow-sm",
                                      idx === 0 
                                        ? "bg-warning/15 text-warning border border-warning/30" 
                                        : "bg-muted text-muted-foreground border border-border/60"
                                    )}
                                  >
                                    {idx + 1}
                                  </span>
                                  <div>
                                    <p className="text-xs sm:text-sm font-bold text-foreground">{product.name}</p>
                                    <p className="text-[11px] text-muted-foreground mt-0.5">{t('reports.salesQuantity')}: {product.sales}</p>
                                  </div>
                                </div>
                                <div className="text-end">
                                  <p className="text-xs sm:text-sm font-bold text-foreground"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(product.revenue)}</span></p>
                                  <p className="text-xs font-semibold text-success mt-0.5">
                                    {t('reports.profit')}: <span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(product.profit)}</span>
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="overflow-x-auto rounded-xl border border-border/60">
                            <Table className="min-w-[500px] text-xs sm:text-sm">
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="text-center w-12">#</TableHead>
                                  <TableHead className="text-start">{t('products.productName') || 'المنتج'}</TableHead>
                                  <TableHead className="text-end">{t('reports.salesQuantity')}</TableHead>
                                  <TableHead className="text-end">{t('reports.revenueLabel') || 'الإيراد'}</TableHead>
                                  <TableHead className="text-end">{t('reports.profit')}</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {reportData.topProducts.map((product, idx) => (
                                  <TableRow key={idx}>
                                    <TableCell className="text-center font-bold text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{idx + 1}</span></TableCell>
                                    <TableCell className="text-start font-medium text-foreground">{product.name}</TableCell>
                                    <TableCell className="text-end text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{product.sales}</span></TableCell>
                                    <TableCell className="text-end font-semibold text-foreground"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(product.revenue)}</span></TableCell>
                                    <TableCell className="text-end font-bold text-success">
                                      <span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(product.profit)}</span>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        )}

                        <div className="pt-2 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveReport('top-products');
                            }}
                            className="text-xs text-muted-foreground hover:text-primary transition-colors font-medium flex items-center justify-center gap-1.5 w-full py-1.5"
                          >
                            <span>{t('reports.viewAllProductsInReport')}</span>
                            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180 ltr:rotate-0" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* All Reports Dialog */}
        <Dialog open={isAllReportsModalOpen} onOpenChange={setIsAllReportsModalOpen}>
          <DialogContent className="w-[min(calc(100vw-1.5rem),32rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px]">
            <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12">
              <DialogTitle>{t('reports.allSectionsAndReports')}</DialogTitle>
              <p className="text-xs text-muted-foreground mt-0.5">{t('reports.chooseSectionDesc')}</p>
            </DialogHeader>
            <DialogBody className="space-y-4">
              {ALL_REPORT_SECTIONS.map((section, sIdx) => (
                <div key={sIdx} className="space-y-2">
                  <h3 className="text-xs font-semibold text-muted-foreground px-1">
                    {section.category}
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5">
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      const isCurrentActive = activeReport === item.id;

                      return (
                        <button
                          type="button"
                          key={item.id}
                          onClick={() => handleSelectReportFromModal(item.id, item.name)}
                          className={cn(
                            "p-3 rounded-2xl border transition-[transform,color,background-color,border-color] duration-150 flex items-center justify-between cursor-pointer active:scale-[0.97] group text-start",
                            isCurrentActive
                              ? "bg-primary/10 border-primary ring-1 ring-primary/20 shadow-sm"
                              : "bg-muted/30 hover:bg-muted/60 border-border/50"
                          )}
                        >
                          <span className="text-xs sm:text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                            {item.name}
                          </span>
                          <div className={cn("w-9 h-9 rounded-xl flex items-center justify-center shrink-0", item.bg)}>
                            <Icon className="w-4 h-4" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </DialogBody>
          </DialogContent>
        </Dialog>

        {/* Custom Date Dialog */}
        <Dialog open={showCustomDateModal} onOpenChange={setShowCustomDateModal}>
          <DialogContent className="w-[min(calc(100vw-1.5rem),28rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden rounded-[24px]">
            <DialogHeader className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5 border-b border-border/60 text-start pe-12">
              <DialogTitle>{t('reports.selectTimePeriod')}</DialogTitle>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground font-medium block">{t('reports.fromDate')}</label>
                <Input
                  type="date"
                  value={filters.dateRange.from}
                  onChange={e => setFilters(prev => ({ ...prev, dateRange: { ...prev.dateRange, from: e.target.value } }))}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground font-medium block">{t('reports.toDate')}</label>
                <Input
                  type="date"
                  value={filters.dateRange.to}
                  onChange={e => setFilters(prev => ({ ...prev, dateRange: { ...prev.dateRange, to: e.target.value } }))}
                />
              </div>
            </DialogBody>
            <DialogFooter className="shrink-0 px-4 py-3 sm:px-6 border-t border-border/60">
              <Button variant="outline" onClick={() => setShowCustomDateModal(false)}>
                {t('common.cancel')}
              </Button>
              <Button onClick={() => setShowCustomDateModal(false)}>
                {t('reports.applyPeriod')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Sales Detailed direct fallback */}
        {activeReport === 'sales-detailed' && (
          <SalesDetailedReport
            invoices={cloudInvoices}
            dateRange={dateRange}
            invoiceMovements={reportData.invoiceMovements}
            hideExportToolbar={true}
            hideHeaderCard={true}
          />
        )}

        {/* Profit Trend */}
        {activeReport === 'profits' && (
          <div className="w-full min-w-0 max-w-full overflow-hidden">
            <Suspense fallback={<div className="h-48 flex items-center justify-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>}>
              <ProfitTrendChart
                days={60}
                rows={profitTrendRows}
                startDate={dateRange.from}
                endDate={dateRange.to}
                displayMode={reportDisplayMode === 'smart' ? 'chart' : 'table'}
              />
            </Suspense>
          </div>
        )}

        {/* Products */}
        {reportData.hasData && activeReport === 'products' && (
          <div className="bg-card rounded-2xl border border-border overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-border/50 bg-muted/30">
              <h3 className="text-base sm:text-lg font-semibold flex items-center gap-2">
                <Package className="w-4 h-4 text-primary" />
                {t('reports.bestProducts')}
              </h3>
            </div>
            <div className="p-4 sm:p-6">
              {reportData.topProducts.length > 0 ? (
                <div className="space-y-2">
                  {reportData.topProducts.map((product, idx) => (
                    <div key={idx} className="flex items-center justify-between p-2.5 sm:p-3 rounded-xl hover:bg-muted/50 transition-colors group">
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-lg bg-primary/10 text-primary text-xs font-bold flex items-center justify-center group-hover:bg-primary group-hover:text-primary-foreground transition-colors">{idx + 1}</span>
                        <span className="font-medium text-sm">{product.name}</span>
                      </div>
                      <div className="text-end">
                        <p className="font-bold text-sm text-foreground"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(product.revenue)}</span></p>
                        <p className="text-[11px] text-muted-foreground">{product.sales} {t('reports.pieces')}</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20"><Package className="w-12 h-12 text-muted-foreground/50 mb-3" /><p className="text-sm sm:text-base font-semibold text-foreground">{t('reports.noProductsSold')}</p></div>
              )}
            </div>
          </div>
        )}

        {/* Inventory */}
        {activeReport === 'inventory' && (
          <div className="bg-card rounded-2xl border border-border p-4 md:p-6">
            <h3 className="text-lg font-semibold mb-4">{isEn ? "Inventory Report" : "تقرير المخزون"}</h3>
            {cloudProducts.length > 0 ? (
              <div className="w-full max-w-full overflow-x-auto rounded-2xl border border-border bg-card">
                <Table className="min-w-[620px] text-xs">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-center">#</TableHead>
                      <TableHead className="text-start">{isEn ? "Name" : "الاسم"}</TableHead>
                      <TableHead className="text-start">{isEn ? "Barcode" : "الباركود"}</TableHead>
                      <TableHead className="text-start">{isEn ? "Category" : "التصنيف"}</TableHead>
                      <TableHead className="text-end">{isEn ? "Qty" : "الكمية"}</TableHead>
                      <TableHead className="text-end">{isEn ? "Purchase Price" : "سعر الشراء"}</TableHead>
                      <TableHead className="text-end">{isEn ? "Sale Price" : "سعر البيع"}</TableHead>
                      <TableHead className="text-end">{isEn ? "Total" : "الإجمالي"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {cloudProducts
                      .filter(p => {
                        if (filters.category !== 'all' && (p.category || '') !== filters.category) return false;
                        if (filters.search && !p.name.toLowerCase().includes(filters.search.toLowerCase()) && !(p.barcode || '').includes(filters.search)) return false;
                        return true;
                      })
                      .map((p, i) => (
                        <TableRow key={p.id}>
                          <TableCell className="text-center text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{i + 1}</span></TableCell>
                          <TableCell className="font-medium">{p.name}</TableCell>
                          <TableCell className="font-mono text-xs"><span dir="ltr" className="inline-block tabular-nums">{p.barcode || '-'}</span></TableCell>
                          <TableCell className="text-xs">{p.category || '-'}</TableCell>
                          <TableCell className="text-end"><span dir="ltr" className="inline-block tabular-nums">{p.quantity}</span></TableCell>
                          <TableCell className="text-end"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(p.costPrice || 0)}</span></TableCell>
                          <TableCell className="text-end"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(p.salePrice || 0)}</span></TableCell>
                          <TableCell className="text-end font-medium"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount((p.salePrice || 0) * (p.quantity || 0))}</span></TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20"><Package className="w-12 h-12 text-muted-foreground/50 mb-3" /><p className="text-sm sm:text-base font-semibold text-foreground">{isEn ? "No products found" : "لا توجد منتجات"}</p></div>
            )}
          </div>
        )}

        {/* Product Movement */}
        {activeReport === 'product-movement' && <ProductMovementReport dateRange={dateRange} />}

        {/* Inventory & Stock Counts / Discrepancy unified */}
        {activeReport === 'inventory-stock' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-card p-1.5 rounded-xl border border-border/70">
              <div className="text-xs font-semibold text-muted-foreground px-2">{isEn ? "Inventory Audit Type:" : "نوع التدقيق المخزني:"}</div>
              <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setStockViewMode('audit')}
                  className={cn(
                    "px-3 py-1 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 select-none",
                    stockViewMode === 'audit' ? "bg-background text-foreground shadow-sm font-bold" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <PackageSearch className="w-3.5 h-3.5" />
                  <span>{isEn ? "Physical Stocktake Sessions" : "جلسات الجرد الفعلي"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStockViewMode('discrepancy')}
                  className={cn(
                    "px-3 py-1 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 select-none",
                    stockViewMode === 'discrepancy' ? "bg-background text-foreground shadow-sm font-bold" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>{isEn ? "Shortage & Stock Variance Detector" : "كاشف العجز وفروقات المخزون"}</span>
                </button>
              </div>
            </div>

            {stockViewMode === 'audit' ? (
              <InventoryStockReport dateRange={dateRange} />
            ) : (
              <StockDiscrepancyReport search={filters.search} warehouseId={filters.warehouseId} />
            )}
          </div>
        )}

        {/* Stock Discrepancy Detector direct fallback */}
        {activeReport === 'stock-discrepancy' && <StockDiscrepancyReport search={filters.search} warehouseId={filters.warehouseId} />}

        {/* Inventory Value */}
        {activeReport === 'inventory-value' && <InventoryValueReport dateRange={dateRange} displayMode={reportDisplayMode === 'smart' ? 'chart' : 'table'} />}

        {/* Top Products */}
        {activeReport === 'top-products' && <TopProductsReport dateRange={dateRange} />}

        {/* Purchases */}
        {activeReport === 'purchases' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <PurchaseInvoicesReport dateRange={dateRange} hideInternalExport={true} />
          </Suspense>
        )}

        {/* Debts */}
        {activeReport === 'debts' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <DebtsReport dateRange={dateRange} hideInternalExport={true} />
          </Suspense>
        )}

        {/* Cashier Performance */}
        {activeReport === 'cashier-performance' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <CashierPerformanceReport
              dateRange={dateRange}
              invoices={cloudInvoices}
              invoiceSales={reportData.invoiceSales}
              isLoading={isLoading}
              hideInternalExport={true}
              displayMode={reportDisplayMode}
            />
          </Suspense>
        )}

        {/* Maintenance */}
        {activeReport === 'maintenance' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <MaintenanceReport dateRange={dateRange} invoices={cloudInvoices} isLoading={isLoading} hideInternalExport={true} />
          </Suspense>
        )}

        {/* Daily Closing */}
        {activeReport === 'daily-closing' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <DailyClosingReport invoices={cloudInvoices} expenses={cloudExpenses} debts={cloudDebts} isLoading={isLoading} dateRange={dateRange} hideInternalExport={true} profitLedger={profitLedger} selectedDate={closingDay} onSelectedDateChange={setSelectedDayDate} />
          </Suspense>
        )}

        {/* إقفال الفترة المحاسبية (لمالك المتجر) */}
        {activeReport === 'period-closing' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <PeriodClosingPanel invoices={cloudInvoices} expenses={cloudExpenses} profitLedger={profitLedger} canClose={isStoreOwnerRole || isBossRole} />
          </Suspense>
        )}

        {/* سجل الديون المشطوبة */}
        {activeReport === 'debt-writeoffs' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <DebtWriteoffsReport dateRange={dateRange} />
          </Suspense>
        )}

        {/* Library */}
        {activeReport === 'library' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <LibraryReport dateRange={dateRange} />
          </Suspense>
        )}

        {/* Customers */}
        {reportData.hasData && activeReport === 'customers' && (
          <div className="bg-card rounded-2xl border border-border overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-border/50 bg-muted/30">
              <h3 className="text-base sm:text-lg font-semibold flex items-center gap-2">
                <Users className="w-4 h-4 text-primary" />
                {t('reports.bestCustomers')}
              </h3>
            </div>
            <div className="p-4 sm:p-6">
              {reportData.topCustomers.length > 0 ? (
                <div className="space-y-2">
                  {reportData.topCustomers.map((customer, idx) => (
                    <div key={idx} className="flex items-center justify-between p-2.5 sm:p-3 rounded-xl hover:bg-muted/50 transition-colors group">
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-lg bg-primary/10 text-primary text-xs font-bold flex items-center justify-center group-hover:bg-primary group-hover:text-primary-foreground transition-colors">{idx + 1}</span>
                        <span className="font-medium text-sm">{customer.name}</span>
                      </div>
                      <div className="text-end">
                        <p className="font-bold text-sm text-foreground"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(customer.total)}</span></p>
                        <p className="text-[11px] text-muted-foreground">{customer.orders} {t('reports.order')}</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20"><Users className="w-12 h-12 text-muted-foreground/50 mb-3" /><p className="text-sm sm:text-base font-semibold text-foreground">{t('reports.noCustomers')}</p></div>
              )}
            </div>
          </div>
        )}

        {/* Partners Report */}
        {activeReport === 'partners' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
              <span className="text-sm text-muted-foreground">{t('reports.selectPartnerLabel')}</span>
              <Select value={selectedPartnerId} onValueChange={setSelectedPartnerId}>
                <SelectTrigger className="w-full sm:w-52">
                  <SelectValue placeholder={t('reports.allPartners')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('reports.allPartners')}</SelectItem>
                  {partnerReportData.allPartners.map(partner => (
                    <SelectItem key={partner.id} value={partner.id}>{partner.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {!partnerReportData.hasData && partnerReportData.allPartners.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20">
                <UsersRound className="w-12 h-12 text-muted-foreground/50 mb-3" />
                <p className="text-sm sm:text-base font-semibold text-foreground">{isEn ? "No registered partners" : "لا يوجد شركاء مسجلين"}</p>
              </div>
            ) : (
              <>
                {partnerReportData.aggregatedCategoryProfits.length > 0 && (
                  <div className="bg-card rounded-2xl border border-border p-6">
                    <h3 className="text-lg font-semibold mb-4">{isEn ? "Profit by Category" : "الأرباح حسب الصنف"}</h3>
                    <div className="space-y-3">
                      {partnerReportData.aggregatedCategoryProfits.map((cat, idx) => {
                        const maxCatProfit = Math.max(...partnerReportData.aggregatedCategoryProfits.map(c => c.amount), 1);
                        return (
                          <div key={idx} className="flex items-center gap-4">
                            <span className="text-sm font-medium w-32 truncate">{cat.categoryName}</span>
                            <div className="flex-1 h-8 bg-muted rounded-lg overflow-hidden">
                              <div className="h-full bg-gradient-to-l from-primary to-primary/60 rounded-lg transition-[width] duration-500" style={{ width: `${(cat.amount / maxCatProfit) * 100}%` }} />
                            </div>
                            <div className="text-end w-28">
                              <p className="text-sm font-semibold"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(cat.amount)}</span></p>
                              <p className="text-xs text-muted-foreground">{cat.count} {isEn ? "txns" : "عملية"}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Owner 2026-12-10: all partners side by side — profits, losses, net, expenses, capital, balance */}
                {partnerReportData.partners.length > 1 && (
                  <div className="bg-card rounded-2xl border border-border p-4 sm:p-6">
                    <h3 className="text-base sm:text-lg font-semibold mb-3">{isEn ? "Partners summary (period)" : "ملخص الشركاء (للفترة)"}</h3>
                    <div className="overflow-x-auto -mx-2 px-2">
                      <table className="w-full text-xs sm:text-sm min-w-[560px]">
                        <thead>
                          <tr className="text-muted-foreground border-b border-border">
                            <th className="text-start py-2 font-medium">{isEn ? "Partner" : "الشريك"}</th>
                            <th className="text-end py-2 font-medium">{isEn ? "Profits" : "الأرباح"}</th>
                            <th className="text-end py-2 font-medium">{isEn ? "Losses" : "الخسائر"}</th>
                            <th className="text-end py-2 font-medium">{isEn ? "Net" : "الصافي"}</th>
                            <th className="text-end py-2 font-medium">{isEn ? "Expenses" : "المصاريف"}</th>
                            <th className="text-end py-2 font-medium">{isEn ? "Capital" : "رأس المال"}</th>
                            <th className="text-end py-2 font-medium">{isEn ? "Balance" : "الرصيد"}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {partnerReportData.partners.map(p => (
                            <tr key={p.id} className="border-b border-border/60 last:border-0">
                              <td className="py-2 font-semibold">{p.name}</td>
                              <td className="py-2 text-end text-success"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(p.statement.profit)}</span></td>
                              <td className={cn("py-2 text-end", p.statement.loss < 0 ? "text-destructive font-semibold" : "text-muted-foreground")}><span dir="ltr" className="inline-block tabular-nums">{p.statement.loss < 0 ? `-${formatReportAmount(Math.abs(p.statement.loss))}` : formatReportAmount(0)}</span></td>
                              <td className={cn("py-2 text-end font-bold", p.statement.netProfit < 0 ? "text-destructive" : "text-foreground")}><span dir="ltr" className="inline-block tabular-nums">{p.statement.netProfit < 0 ? `-${formatReportAmount(Math.abs(p.statement.netProfit))}` : formatReportAmount(p.statement.netProfit)}</span></td>
                              <td className={cn("py-2 text-end", p.statement.expenseShare > 0 ? "text-destructive" : "text-muted-foreground")}><span dir="ltr" className="inline-block tabular-nums">{p.statement.expenseShare > 0 ? `-${formatReportAmount(p.statement.expenseShare)}` : formatReportAmount(0)}</span></td>
                              <td className="py-2 text-end"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(p.currentCapital)}</span></td>
                              <td className="py-2 text-end"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(p.currentBalance)}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-2">{isEn ? "Capital and balance are current values; the other columns are for the selected period." : "رأس المال والرصيد قيم حالية، وباقي الأعمدة للفترة المختارة."}</p>
                  </div>
                )}

                {partnerReportData.partners.map(partner => {
                  const st = partner.statement;
                  const signed = (v: number) => (v < 0 ? `-${formatReportAmount(Math.abs(v))}` : formatReportAmount(v));
                  const fmtAt = (at: string) => {
                    const d = new Date(at);
                    if (isNaN(d.getTime())) return at;
                    return `${toLocalDateString(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                  };
                  const kindLabel: Record<string, string> = isEn
                    ? { profit: 'Invoice profit', loss: 'Invoice loss', refund_adjustment: 'Refund adjustment', expense: 'Expense share', capital_deposit: 'Capital deposit', balance_deposit: 'Deposit to balance', capital_withdrawal: 'Capital withdrawal', profit_withdrawal: 'Profit withdrawal' }
                    : { profit: 'ربح فاتورة', loss: 'خسارة فاتورة', refund_adjustment: 'تسوية مرتجع', expense: 'حصة مصروف', capital_deposit: 'إيداع رأس مال', balance_deposit: 'إيداع للرصيد', capital_withdrawal: 'سحب رأس مال', profit_withdrawal: 'سحب أرباح' };
                  const amountColor = (k: string) => k === 'profit' ? 'text-success'
                    : (k === 'loss' || k === 'expense') ? 'text-destructive'
                    : (k === 'capital_withdrawal' || k === 'profit_withdrawal') ? 'text-warning' : 'text-info';
                  const periodItems: { label: string; value: string; cls: string }[] = [
                    { label: `${isEn ? 'Profits' : 'الأرباح'} (${st.profitInvoices} ${isEn ? 'inv.' : 'فاتورة'})`, value: formatReportAmount(st.profit), cls: 'text-success' },
                    { label: `${isEn ? 'Losses' : 'الخسائر'} (${st.lossInvoices} ${isEn ? 'inv.' : 'فاتورة'})`, value: signed(st.loss), cls: st.loss < 0 ? 'text-destructive' : 'text-muted-foreground' },
                    { label: isEn ? 'Net profit' : 'صافي الأرباح', value: signed(st.netProfit), cls: st.netProfit < 0 ? 'text-destructive' : 'text-foreground' },
                    { label: isEn ? 'Expense share' : 'حصة المصاريف', value: st.expenseShare > 0 ? signed(-st.expenseShare) : formatReportAmount(0), cls: st.expenseShare > 0 ? 'text-destructive' : 'text-muted-foreground' },
                    { label: isEn ? 'Profit withdrawn' : 'أرباح مسحوبة', value: formatReportAmount(st.profitWithdrawals), cls: 'text-warning' },
                    { label: isEn ? 'Capital deposited' : 'رأس مال مودع', value: formatReportAmount(st.capitalDeposits), cls: 'text-info' },
                    { label: isEn ? 'Capital withdrawn' : 'رأس مال مسحوب', value: formatReportAmount(st.capitalWithdrawals), cls: 'text-warning' },
                    ...(st.balanceDeposits > 0 ? [{ label: isEn ? 'Deposited to balance' : 'إيداع للرصيد', value: formatReportAmount(st.balanceDeposits), cls: 'text-info' }] : []),
                  ];
                  const nowItems: { label: string; value: string; cls: string }[] = [
                    { label: isEn ? 'Available balance' : 'الرصيد المتاح', value: signed(partner.currentBalance), cls: partner.currentBalance < 0 ? 'text-destructive' : 'text-foreground' },
                    { label: isEn ? 'Current capital' : 'رأس المال الحالي', value: formatReportAmount(partner.currentCapital), cls: 'text-foreground' },
                    { label: isEn ? 'Pending profits' : 'أرباح معلقة', value: formatReportAmount(partner.pendingProfit), cls: 'text-warning' },
                    { label: isEn ? 'Total profit earned' : 'إجمالي الأرباح المكتسبة', value: signed(partner.totalProfitEarned), cls: partner.totalProfitEarned < 0 ? 'text-destructive' : 'text-foreground' },
                    { label: isEn ? 'Total capital' : 'إجمالي رأس المال', value: formatReportAmount(partner.initialCapital || 0), cls: 'text-foreground' },
                    { label: isEn ? 'Total withdrawn' : 'إجمالي المسحوب', value: formatReportAmount(partner.totalWithdrawn || 0), cls: 'text-foreground' },
                  ];
                  const showMovements = partnerReportData.partners.length === 1;
                  const movementList = (
                    st.movements.length === 0 ? (
                      <p className="text-xs text-muted-foreground text-center py-3">{isEn ? "No movements in this period" : "لا توجد حركات في هذه الفترة"}</p>
                    ) : (
                      <div className="space-y-1.5">
                        {st.movements.map((m, idx) => (
                          <div key={idx} className={cn(
                            "p-2.5 rounded-lg border flex items-center justify-between gap-2 text-xs",
                            (m.kind === 'loss' || (m.kind === 'refund_adjustment' && m.amount < 0)) ? "bg-destructive/10 border-destructive/40" : "bg-card/60 border-border/70"
                          )}>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={cn("font-semibold", m.kind === 'loss' && "text-destructive")}>{kindLabel[m.kind]}</span>
                                {m.ref && <span dir="ltr" className="inline-block font-mono text-muted-foreground tabular-nums">#{m.ref}</span>}
                              </div>
                              <div dir="ltr" className="text-muted-foreground tabular-nums text-end sm:text-start">{fmtAt(m.at)}</div>
                              {m.notes && <p className="text-muted-foreground mt-0.5 break-words">{m.notes}</p>}
                            </div>
                            <span dir="ltr" className={cn("inline-block font-bold tabular-nums text-sm shrink-0", m.kind === 'refund_adjustment' ? (m.amount < 0 ? 'text-destructive' : 'text-success') : amountColor(m.kind))}>
                              {m.amount > 0 ? '+' : ''}{signed(m.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )
                  );
                  return (
                  <div key={partner.id} className="bg-card rounded-2xl border border-border p-4 sm:p-6">
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-primary/20 text-primary font-bold flex items-center justify-center">{partner.name.charAt(0)}</div>
                        <div>
                          <h3 className="text-lg font-semibold">{partner.name}</h3>
                          <p className="text-sm text-muted-foreground">
                            {partner.accessAll ? `${t('reports.generalShare')}: ${partner.sharePercentage}%` : t('reports.specializedPartner')}
                          </p>
                        </div>
                      </div>
                      <div className="text-end">
                        <p className={cn("text-lg font-bold", st.netProfit < 0 ? "text-destructive" : "text-success")}><span dir="ltr" className="inline-block tabular-nums">{signed(st.netProfit)}</span></p>
                        <p className="text-xs text-muted-foreground">{isEn ? "Period Profit" : "أرباح الفترة"}</p>
                      </div>
                    </div>

                    {/* Owner 2026-12-10: everything about the partner in one place — terms first */}
                    <div className="flex flex-wrap gap-1.5 mb-4 text-xs">
                      <span className="px-2.5 py-1 rounded-full bg-muted text-foreground">
                        {partner.accessAll ? `${isEn ? 'General share' : 'نسبة عامة'}: ${partner.sharePercentage}%` : (isEn ? 'Category partner' : 'شريك تخصصي')}
                      </span>
                      {partner.categoryShares.filter(c => c.enabled).map(c => (
                        <span key={c.categoryId} className="px-2.5 py-1 rounded-full bg-primary/10 text-primary">{c.categoryName}: {c.percentage}%</span>
                      ))}
                      <span className="px-2.5 py-1 rounded-full bg-muted text-foreground">
                        {partner.sharesExpenses
                          ? `${isEn ? 'Shares expenses' : 'يشارك بالمصاريف'}${partner.expenseSharePercentage ? `: ${partner.expenseSharePercentage}%` : ''}`
                          : (isEn ? 'No expense share' : 'لا يشارك بالمصاريف')}
                      </span>
                      {partner.joinedDate && (
                        <span className="px-2.5 py-1 rounded-full bg-muted text-muted-foreground">{isEn ? 'Joined' : 'منذ'} <span dir="ltr" className="inline-block tabular-nums">{toLocalDateString(partner.joinedDate)}</span></span>
                      )}
                      {partner.phone && (
                        <span className="px-2.5 py-1 rounded-full bg-muted text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{partner.phone}</span></span>
                      )}
                    </div>

                    <h4 className="text-sm font-semibold mb-2 text-muted-foreground">{isEn ? "In the selected period" : "خلال الفترة المختارة"}</h4>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3 mb-4">
                      {periodItems.map((it, i) => (
                        <div key={i} className={cn("rounded-lg p-3", it.cls === 'text-destructive' ? "bg-destructive/10" : "bg-muted")}>
                          <p className="text-xs text-muted-foreground">{it.label}</p>
                          <p className={cn("text-base sm:text-lg font-bold", it.cls)}><span dir="ltr" className="inline-block tabular-nums">{it.value}</span></p>
                        </div>
                      ))}
                    </div>

                    <h4 className="text-sm font-semibold mb-2 text-muted-foreground">{isEn ? "Now" : "الوضع الحالي"}</h4>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2 sm:gap-3 mb-4">
                      {nowItems.map((it, i) => (
                        <div key={i} className="bg-muted/60 rounded-lg p-3">
                          <p className="text-xs text-muted-foreground">{it.label}</p>
                          <p className={cn("text-base sm:text-lg font-bold", it.cls)}><span dir="ltr" className="inline-block tabular-nums">{it.value}</span></p>
                        </div>
                      ))}
                    </div>

                    {partner.profitByCategory.length > 0 && (
                      <div className="mb-4">
                        <h4 className="text-sm font-semibold mb-2 text-muted-foreground">{isEn ? "Profit Distribution by Category" : "توزيع الأرباح حسب الصنف"}</h4>
                        <div className="flex flex-wrap gap-2">
                          {partner.profitByCategory.slice(0, 5).map((cat, idx) => (
                            <span key={idx} className={cn("px-3 py-1 rounded-full text-sm", cat.amount < 0 ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>
                              {cat.categoryName}: <span dir="ltr" className="inline-block tabular-nums">{signed(cat.amount)}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {partner.dailyProfit.length > 0 && (
                      <div className="mb-4">
                        <h4 className="text-sm font-semibold mb-2 text-muted-foreground">{isEn ? "Daily Profits" : "الأرباح اليومية"}</h4>
                        <div className="space-y-2">
                          {partner.dailyProfit.slice(-5).map((day, idx) => {
                            const maxDayProfit = Math.max(...partner.dailyProfit.map(d => Math.abs(d.amount)), 1);
                            return (
                              <div key={idx} className="flex items-center gap-3">
                                <span className="text-xs text-muted-foreground w-20">{day.date}</span>
                                <div className="flex-1 h-6 bg-muted rounded overflow-hidden">
                                  <div className={cn("h-full rounded transition-[width] duration-500", day.amount < 0 ? "bg-destructive/70" : "bg-success/70")} style={{ width: `${(Math.abs(day.amount) / maxDayProfit) * 100}%` }} />
                                </div>
                                <span dir="ltr" className={cn("inline-block tabular-nums text-xs font-semibold w-20 text-end", day.amount < 0 && "text-destructive")}>{signed(day.amount)}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {partner.pendingDetails.length > 0 && (
                      <div className="mb-4">
                        <h4 className="text-sm font-semibold mb-2 text-muted-foreground">{isEn ? "Pending profits (credit sales not collected yet)" : "أرباح معلقة (مبيعات آجلة لم تُحصَّل)"} ({partner.pendingDetails.length})</h4>
                        <div className="space-y-1.5">
                          {partner.pendingDetails.map((d, idx) => (
                            <div key={idx} className="p-2.5 rounded-lg border border-warning/30 bg-warning/5 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {d.invoiceId && <span dir="ltr" className="inline-block font-mono tabular-nums">#{d.invoiceId}</span>}
                                  {d.customerName && <span className="text-muted-foreground">{d.customerName}</span>}
                                </div>
                                {d.createdAt && <div dir="ltr" className="text-muted-foreground tabular-nums text-end sm:text-start">{fmtAt(d.createdAt)}</div>}
                              </div>
                              <span dir="ltr" className="inline-block font-bold tabular-nums text-sm text-warning shrink-0">{signed(d.amount)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      {showMovements ? (
                        <>
                          <h4 className="text-sm font-semibold mb-2 text-muted-foreground">{isEn ? "Movements in the period" : "حركات الفترة"} ({st.movements.length})</h4>
                          {movementList}
                        </>
                      ) : (
                        <details className="group">
                          <summary className="cursor-pointer text-sm font-semibold text-primary select-none py-1">
                            {isEn ? "Show movements" : "عرض الحركات"} ({st.movements.length})
                          </summary>
                          <div className="mt-2">{movementList}</div>
                        </details>
                      )}
                    </div>
                  </div>
                  );
                })}
              </>
            )}
          </div>
        )}

        {/* Partner Detailed */}
        {activeReport === 'partner-detailed' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <PartnerProfitDetailedReport dateRange={dateRange} />
          </Suspense>
        )}

        {/* تقارير تحليلية مبنية من الفواتير والمنتجات والديون */}
        {activeReport === 'product-profit' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <ProductProfitReport invoices={cloudInvoices} products={cloudProducts} dateRange={dateRange} />
          </Suspense>
        )}
        {activeReport === 'slow-moving-stock' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <SlowMovingStockReport invoices={cloudInvoices} products={cloudProducts} dateRange={dateRange} />
          </Suspense>
        )}
        {activeReport === 'returns-discounts' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <ReturnsDiscountsReport invoices={cloudInvoices} dateRange={dateRange} partialRefunds={profitLedger.partialRefunds} />
          </Suspense>
        )}
        {activeReport === 'tax-summary' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <TaxSummaryReport engineInput={reportData.engineBase} dateRange={dateRange} />
          </Suspense>
        )}
        {activeReport === 'receivables-aging' && (
          <Suspense fallback={<div className="p-8 text-center text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>}>
            <ReceivablesAgingReport debts={cloudDebts} />
          </Suspense>
        )}

        {/* Informative placeholder for proposed reports requiring additional backend ledgers */}
        {(() => {
          const matched = allReports.find(r => r.id === activeReport);
          if (matched && matched.availability === 'needs-data') {
            const Icon = matched.icon;
            return (
              <div className="bg-card rounded-2xl border border-dashed border-border/80 p-6 sm:p-8 text-center space-y-4 shadow-sm animate-in fade-in duration-200">
                <div className="w-12 h-12 rounded-2xl bg-warning/10 text-warning mx-auto flex items-center justify-center">
                  <Icon className="w-6 h-6" />
                </div>
                <div className="max-w-md mx-auto space-y-2">
                  <h3 className="text-base sm:text-lg font-bold text-foreground">
                    {matched.label}
                  </h3>
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-warning/15 text-warning text-xs font-semibold">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{t('reports.reportComingSoon')} — {t('reports.reportNeedsData')}</span>
                  </div>
                  <p className="text-xs sm:text-sm text-muted-foreground pt-1 leading-relaxed">
                    {t('reports.unsupportedDataReason')}
                  </p>
                </div>
              </div>
            );
          }
          return null;
        })()}

        {/* Expenses */}
        {activeReport === 'expenses' && (
          <div className="space-y-6">
            {!expenseReportData.hasData ? (
              <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20">
                <Receipt className="w-12 h-12 text-muted-foreground/50 mb-3" />
                <p className="text-sm sm:text-base font-semibold text-foreground">{isEn ? "No expenses in the selected period" : "لا توجد مصاريف في الفترة المحددة"}</p>
              </div>
            ) : (
              <>
                <div className="bg-card rounded-2xl border border-border p-6">
                  <h3 className="text-lg font-semibold mb-4">{isEn ? "Expenses by Type" : "المصاريف حسب النوع"}</h3>
                  <div className="space-y-3">
                    {expenseReportData.byType.map((type, idx) => {
                      const maxAmount = Math.max(...expenseReportData.byType.map(t => t.amount), 1);
                      return (
                        <div key={idx} className="flex items-center gap-4">
                          <span className="text-sm font-medium w-28 truncate">{type.type}</span>
                          <div className="flex-1 h-8 bg-muted rounded-lg overflow-hidden">
                            <div className="h-full bg-gradient-to-l from-destructive to-destructive/60 rounded-lg transition-[width] duration-500" style={{ width: `${(type.amount / maxAmount) * 100}%` }} />
                          </div>
                          <div className="text-end w-28">
                            <p className="text-sm font-semibold"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(type.amount)}</span></p>
                            <p className="text-xs text-muted-foreground">{type.count} {isEn ? "expenses" : "مصروف"}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-card rounded-2xl border border-border p-6">
                  <h3 className="text-lg font-semibold mb-4">{isEn ? "Expense Distribution by Partner" : "توزيع المصاريف على الشركاء"}</h3>
                  <div className="space-y-4">
                    {expenseReportData.partnerExpenses.map((partner, idx) => (
                      <div key={idx} className="bg-muted rounded-xl p-4">
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-primary/20 text-primary font-bold flex items-center justify-center">{partner.name.charAt(0)}</div>
                            <div>
                              <h4 className="font-semibold">{partner.name}</h4>
                              <p className="text-sm text-muted-foreground">{formatNumber(Math.round(partner.percentage))}% {isEn ? "of total" : "من الإجمالي"}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <p className="text-lg font-bold text-destructive"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount(partner.amount)}</span></p>
                            <Button variant="ghost" size="icon" className="text-success hover:text-success/80" aria-label={isEn ? "Share expense report" : "مشاركة تقرير المصاريف"} onClick={() => handleShareExpenseReport(partner.name)}>
                              <MessageCircle className="w-5 h-5" />
                            </Button>
                          </div>
                        </div>
                        <div className="h-2 bg-background rounded-full overflow-hidden">
                          <div className="h-full bg-destructive/70 rounded-full transition-[width] duration-500" style={{ width: `${partner.percentage}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {expenseReportData.dailyExpenses.length > 0 && (
                  <div className="bg-card rounded-2xl border border-border p-6">
                    <h3 className="text-lg font-semibold mb-4">{isEn ? "Daily Expenses" : "المصاريف اليومية"}</h3>
                    <div className="space-y-3">
                      {expenseReportData.dailyExpenses.slice(-7).map((day, idx) => {
                        const maxDaily = Math.max(...expenseReportData.dailyExpenses.map(d => d.amount), 1);
                        return (
                          <div key={idx} className="flex items-center gap-4">
                            <span className="text-sm text-muted-foreground w-24">{day.date}</span>
                            <div className="flex-1 h-8 bg-muted rounded-lg overflow-hidden">
                              <div className="h-full bg-destructive/60 rounded-lg transition-[width] duration-500" style={{ width: `${(day.amount / maxDaily) * 100}%` }} />
                            </div>
                            <span dir="ltr" className="inline-block tabular-nums text-sm font-semibold w-24 text-end">{formatReportAmount(day.amount)}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="bg-card rounded-2xl border border-border p-6">
                  <h3 className="text-lg font-semibold mb-4">{isEn ? "Expenses List" : "قائمة المصاريف"}</h3>
                  <div className="space-y-3">
                    {expenseReportData.expenses.slice(0, 10).map((expense, idx) => (
                      <div key={idx} className="flex items-center justify-between p-3 bg-muted rounded-xl">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-destructive/10 flex items-center justify-center">
                            <Receipt className="w-5 h-5 text-destructive" />
                          </div>
                          <div>
                            <h4 className="font-medium">{expense.typeLabel}</h4>
                            <p className="text-xs text-muted-foreground">{expense.date}</p>
                          </div>
                        </div>
                        <div className="text-end">
                          <p className="font-bold text-destructive"><span dir="ltr" className="inline-block tabular-nums">-{formatReportAmount(expense.amount)}</span></p>
                          <p className="text-xs text-muted-foreground">{expense.distributions.length} {isEn ? "partners" : "شريك"}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* No Data for sales-based reports */}
        {!isLoading && !reportData.hasData && ['sales', 'profits', 'products', 'customers'].includes(activeReport) && (
          <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-2xl border border-dashed border-border/70 bg-muted/20">
            <ShoppingCart className="w-12 h-12 text-muted-foreground/50 mb-3" />
            <p className="text-sm sm:text-base font-semibold text-foreground">{t('reports.noData')}</p>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">{t('reports.tryChangeDateRange')}</p>
          </div>
        )}
      </div>

  );
}



