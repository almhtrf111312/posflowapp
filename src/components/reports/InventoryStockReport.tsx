import { useEffect, useMemo, useState } from 'react';
import { Boxes, ClipboardCheck, Save, X, AlertTriangle } from 'lucide-react';
import { ReportShell } from './ReportShell';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { loadProductsLocalFirst, refreshProductsFromCloud, type Product } from '@/lib/cloud/products-cloud';
import { loadWarehousesCloud, type Warehouse } from '@/lib/cloud/warehouses-cloud';
import { saveStockCount, listStockCounts, type StockCount } from '@/lib/cloud/stock-counts-cloud';
import { exportGenericToExcel, exportGenericToPDF } from '@/lib/reports/dataset-builder';
import { formatNumber, formatReportAmount, cn } from '@/lib/utils';
import { ReportCurrencyBanner } from './ReportCurrencyBanner';
import { toast } from '@/lib/sonner-bridge';
import { useLanguage } from '@/hooks/language-context';

interface Props { dateRange: { from: string; to: string } }

export function InventoryStockReport({ dateRange }: Props) {
  const { t } = useLanguage();
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [history, setHistory] = useState<StockCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Stock count session
  const [counting, setCounting] = useState(false);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [actuals, setActuals] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [p, w, h] = await Promise.all([
          loadProductsLocalFirst(),
          loadWarehousesCloud(),
          listStockCounts(),
        ]);
        if (cancelled) return;
        setProducts(p); setWarehouses(w); setHistory(h);
        refreshProductsFromCloud().then(f => { if (!cancelled) setProducts(f); }).catch(() => {});
      } catch { toast.error('تعذر تحميل المخزون'); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return products;
    return products.filter(p =>
      p.name.toLowerCase().includes(s) ||
      (p.barcode || '').toLowerCase().includes(s) ||
      (p.category || '').toLowerCase().includes(s)
    );
  }, [products, search]);

  const totalVarianceValue = useMemo(() => {
    return Object.entries(actuals).reduce((sum, [pid, actual]) => {
      const p = products.find(x => x.id === pid);
      if (!p) return sum;
      const variance = actual - (p.quantity || 0);
      return sum + variance * (p.costPrice || 0);
    }, 0);
  }, [actuals, products]);

  const handleStartCount = () => {
    setCounting(true);
    setActuals({});
    setNotes('');
  };
  const handleCancelCount = () => { setCounting(false); setActuals({}); };

  const handleSaveCount = async (status: 'draft' | 'completed') => {
    setSaving(true);
    try {
      const items = Object.entries(actuals)
        .filter(([, v]) => v !== undefined && v !== null && !Number.isNaN(v))
        .map(([pid, actual]) => {
          const p = products.find(x => x.id === pid)!;
          const expected = p.quantity || 0;
          const variance = actual - expected;
          return {
            product_id: pid,
            product_name: p.name,
            expected_qty: expected,
            actual_qty: actual,
            variance,
            unit_cost: p.costPrice || 0,
            variance_value: variance * (p.costPrice || 0),
          };
        });
      if (items.length === 0) { toast.error('أدخل قيم الجرد لمنتج واحد على الأقل'); return; }
      const id = await saveStockCount({
        warehouse_id: warehouseId,
        notes,
        status,
        items,
        applyAdjustments: status === 'completed',
      });
      if (id) {
        toast.success(status === 'completed' ? 'تم حفظ الجرد وتسوية المخزون' : 'تم حفظ الجرد كمسودة');
        setCounting(false); setActuals({});
        const [p, h] = await Promise.all([refreshProductsFromCloud(), listStockCounts()]);
        setProducts(p); setHistory(h);
      } else toast.error('تعذر حفظ الجرد');
    } finally { setSaving(false); }
  };

  const handleExport = (kind: 'pdf' | 'excel') => {
    const rows = filtered.map(p => ({
      name: p.name,
      barcode: p.barcode || '-',
      category: p.category || '-',
      quantity: p.quantity || 0,
      cost: p.costPrice || 0,
      value: (p.quantity || 0) * (p.costPrice || 0),
    }));
    const totals = {
      quantity: rows.reduce((s, r) => s + r.quantity, 0),
      value: rows.reduce((s, r) => s + r.value, 0),
    };
    const opts = {
      title: t('reports.inventoryStockDiscrepancy') || 'تقرير المخزون والجرد',
      subtitle: `${dateRange.from} ${t('reports.to') || 'إلى'} ${dateRange.to}`,
      columns: [
        { key: 'name', label: t('products.productName') || 'المنتج' },
        { key: 'barcode', label: t('products.barcode') || 'الباركود' },
        { key: 'category', label: t('products.category') || 'التصنيف' },
        { key: 'quantity', label: t('products.stock') || 'الرصيد', kind: 'quantity' as const },
        { key: 'cost', label: t('reports.costLabel') || 'تكلفة الوحدة', kind: 'money' as const },
        { key: 'value', label: t('reports.inventoryValueCost') || 'قيمة المخزون', kind: 'money' as const },
      ],
      rows, totals,
      fileName: `inventory-stock-${dateRange.to}.${kind === 'pdf' ? 'pdf' : 'xlsx'}`,
    };
    if (kind === 'pdf') exportGenericToPDF(opts); else exportGenericToExcel(opts);
  };

  return (
    <ReportShell
      icon={<Boxes className="w-5 h-5" />}
      title={t('reports.inventoryStockDiscrepancy') || 'تقرير المخزون والجرد'}
      subtitle="عرض الكميات الحالية وإجراء جرد فعلي مع تسوية تلقائية"
      onExportPDF={() => handleExport('pdf')}
      onExportExcel={() => handleExport('excel')}
      exportDisabled={loading || filtered.length === 0}
      hideExportToolbar={true}
      filters={
        <div className="space-y-2">
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالاسم، الباركود، التصنيف..." className="text-sm" />
          {warehouses.length > 0 && (
            <Select value={warehouseId || 'all'} onValueChange={v => setWarehouseId(v === 'all' ? null : v)}>
              <SelectTrigger className="min-h-11 sm:min-h-10 w-full rounded-[14px]">
                <SelectValue placeholder="كل المستودعات" />
              </SelectTrigger>
              <SelectContent className="max-h-[min(20rem,60dvh)] overflow-y-auto">
                <SelectItem value="all">كل المستودعات</SelectItem>
                {warehouses.map(w => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
      }
    >
      {/* Accounting Guide Banner */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs leading-relaxed text-foreground flex items-start gap-2.5 mb-3">
        <div className="p-1 rounded-lg bg-primary/10 text-primary shrink-0 mt-0.5">
          <Boxes className="w-4 h-4" />
        </div>
        <div>
          <span className="font-bold text-primary block mb-0.5">دليل الجرد المحاسبي وفروقات المخزون:</span>
          <span className="text-muted-foreground">
            الجرد الفعلي هو مطابقة الكميات الموجودة حقيقةً على الرفوف مع الأرصدة المسجلة بالنظام. الفروقات (عجز أو فائض) تكشف التلف، النقص، أخطاء الإدخال، أو العجز المخزني، وتساعدك على تسوية الحسابات وحماية رأس المال بدقة.
          </span>
        </div>
      </div>

      {!counting ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleStartCount} className="text-xs rounded-xl gap-1.5">
              <ClipboardCheck className="w-4 h-4" /> بدء جرد فعلي
            </Button>
            <div className="text-[11px] text-muted-foreground self-center">
              إجمالي الأصناف: {formatNumber(filtered.length)} • إجمالي القيمة: {formatReportAmount(filtered.reduce((s, p) => s + (p.quantity || 0) * (p.costPrice || 0), 0))}
            </div>
          </div>

          <Card className="w-full max-w-full overflow-hidden"><CardContent className="p-0">
            <div className="divide-y divide-border/40 max-h-[60vh] overflow-y-auto">
              {filtered.slice(0, 200).map(p => (
                <div key={p.id} className="flex items-center gap-2 p-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold truncate">{p.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{p.barcode || '—'} • {p.category || '—'}</p>
                  </div>
                  <div className="text-end shrink-0">
                    <p className={cn('text-xs font-bold', (p.quantity || 0) <= (p.minStockLevel || 0) ? 'text-destructive' : 'text-foreground')}>
                      <span dir="ltr" className="inline-block tabular-nums">{formatNumber(p.quantity || 0)}</span>
                    </p>
                    <p className="text-xs text-muted-foreground"><span dir="ltr" className="inline-block tabular-nums">{formatReportAmount((p.quantity || 0) * (p.costPrice || 0))}</span></p>
                  </div>
                </div>
              ))}
              {filtered.length > 200 && (
                <p className="text-xs text-center text-muted-foreground py-2">عرض 200 / {filtered.length} — استخدم البحث للتدقيق</p>
              )}
            </div>
          </CardContent></Card>

          {history.length > 0 && (
            <Card className="w-full max-w-full overflow-hidden"><CardContent className="p-3">
              <p className="text-xs font-bold mb-2">عمليات الجرد السابقة</p>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {history.slice(0, 20).map(h => (
                  <div key={h.id} className="flex items-center justify-between text-[11px] py-1 border-b border-border/30 last:border-0">
                    <span>{new Date(h.created_at).toLocaleDateString('en-GB')} • {h.items_count} صنف</span>
                    <span className={cn('font-semibold', h.total_variance_value >= 0 ? 'text-success' : 'text-destructive')}>
                      {h.total_variance_value >= 0 ? '+' : ''}{formatReportAmount(h.total_variance_value)}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent></Card>
          )}
        </>
      ) : (
        <>
          <Card><CardContent className="p-3 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold">جلسة جرد فعلي</p>
              <Button variant="ghost" size="sm" onClick={handleCancelCount} className="text-xs">
                <X className="w-3.5 h-3.5" /> إلغاء
              </Button>
            </div>
            <div className={cn('flex items-center gap-2 text-xs rounded-lg p-2', totalVarianceValue < 0 ? 'bg-destructive/10 text-destructive' : totalVarianceValue > 0 ? 'bg-success/10 text-success' : 'bg-muted/50 text-muted-foreground')}>
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>إجمالي قيمة الفروقات: <strong>{formatReportAmount(totalVarianceValue)}</strong></span>
            </div>
            <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="ملاحظات الجرد (اختياري)" className="h-16 text-xs" />
          </CardContent></Card>

          <Card className="w-full max-w-full overflow-hidden"><CardContent className="p-0">
            <div className="divide-y divide-border/40 max-h-[55vh] overflow-y-auto">
              {filtered.slice(0, 200).map(p => {
                const expected = p.quantity || 0;
                const actual = actuals[p.id];
                const variance = (actual ?? expected) - expected;
                return (
                  <div key={p.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-2 p-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{p.name}</p>
                      <p className="text-xs text-muted-foreground">رصيد: {formatNumber(expected)}</p>
                    </div>
                    <Input
                      type="number"
                      inputMode="numeric"
                      value={actual ?? ''}
                      onChange={e => {
                        const v = e.target.value === '' ? undefined : Number(e.target.value);
                        setActuals(prev => {
                          const next = { ...prev };
                          if (v === undefined) delete next[p.id]; else next[p.id] = v;
                          return next;
                        });
                      }}
                      placeholder={String(expected)}
                      className="w-20 text-xs text-center tabular-nums" dir="ltr"
                    />
                    <span className={cn('text-xs font-bold w-12 text-center', variance < 0 ? 'text-destructive' : variance > 0 ? 'text-success' : 'text-muted-foreground')}>
                      {actual === undefined ? '—' : (variance > 0 ? '+' : '') + formatNumber(variance)}
                    </span>
                  </div>
                );
              })}
            </div>
          </CardContent></Card>

          <div className="flex gap-2 sticky bottom-[var(--bottom-nav-offset,0px)] bg-background/95 py-2">
            <Button variant="outline" disabled={saving} onClick={() => handleSaveCount('draft')} className="flex-1 text-xs rounded-xl">
              حفظ كمسودة
            </Button>
            <Button disabled={saving} onClick={() => handleSaveCount('completed')} className="flex-1 text-xs rounded-xl gap-1.5">
              <Save className="w-4 h-4" /> {saving ? 'جاري الحفظ...' : 'إغلاق وتسوية'}
            </Button>
          </div>
        </>
      )}
    </ReportShell>
  );
}
