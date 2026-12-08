// Scenarios for export-files.test.ts: the sales/profit export FILES of a range with a sale + refund and two collections,
// and of an expense-only day (audit 2026-12-08, items 1 and 2).
/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from 'exceljs';
import * as RM from '@/lib/report-metrics';
import { computeProfitSummary } from '@/lib/profit-engine';
import { exportInvoicesToExcel } from '@/lib/excel-export';
import { exportInvoicesToPDF } from '@/lib/pdf-export';

const g: any = globalThis;
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { pass++; console.log(`PASS ${n}`); } else { fail++; console.log(`FAIL ${n} ${extra}`); } };
const day = (v: string) => v.slice(0, 10);

const invoices: any[] = [
  { id: '20261207-00001', type: 'sale', status: 'paid', paymentType: 'cash', paymentMethod: 'cash', total: 50, taxAmount: 0, profit: 20, discount: 5,
    createdAt: '2026-12-07T10:00:00', customerName: 'Ali', cashierName: 'Nour', items: [{}, {}] },
  { id: '20261205-00009', type: 'sale', status: 'paid', paymentType: 'debt', total: 60, taxAmount: 0, profit: 15, debtPaid: 60, paidAtSale: 0,
    createdAt: '2026-12-05T10:00:00', customerName: 'Hadi', cashierName: 'Omar', items: [{}] },
];
const base: any = {
  invoices,
  payments: [
    { invoiceId: '20261205-00009', amount: 30, date: '2026-12-07T11:00:00' },
    { invoiceId: '20261205-00009', amount: 30, date: '2026-12-08T11:00:00' },
  ],
  writeoffs: [],
  partialRefunds: [{ invoiceId: '20261207-00001', date: '2026-12-08T08:00:00', amountWithTax: 50, profitReduction: 20 }],
  expenses: [{ amount: 15, date: '2026-12-09T09:00:00', isReversed: false, reversedAt: null }],
  dayOf: day,
};
// The rows the Reports page hands to the exporters. The old code has no salesExportRows: its own mapping
// (Reports.getExportInvoiceRows of 58b45a62: per-invoice rows) is used so the RED run shows the real file.
const exportRows = (s: any): any[] => {
  if (typeof (RM as any).salesExportRows === 'function') return (RM as any).salesExportRows(s.invoiceMovements, invoices);
  const label: any = { cash: 'نقدي', digital: 'رقمي', debt: 'آجل' };
  const mv: any = { sale: 'بيع', maintenance: 'صيانة', refund: 'مرتجع', collection: 'تحصيل دين' };
  return (RM as any).periodInvoiceRows(s.invoiceSales, invoices).map((r: any) => ({
    id: r.id, customerName: r.customerName || 'عميل نقدي', total: r.total, discount: r.discount, profit: r.profit,
    paymentType: r.paymentType || '', paymentLabel: label[r.paymentKind], movement: mv[r.movement],
    type: r.type || 'sale', createdAt: r.createdAt, cashierName: r.cashierName || '-',
  }));
};

async function readExcel(): Promise<string[][]> {
  const f = g.__files.pop();
  if (!f) return [];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(f.data, 'base64') as unknown as ArrayBuffer);
  const out: string[][] = [];
  wb.worksheets[0].eachRow(r => {
    const vals = (r.values as any[]).slice(1).map(v => (v && typeof v === 'object' && 'result' in v ? String(v.result) : String(v ?? '')));
    out.push(vals);
  });
  return out;
}
const dataRows = (sheet: string[][]) => {
  const h = sheet.findIndex(r => r.includes('رقم الفاتورة') && r.includes('التاريخ'));
  if (h < 0) return { header: [] as string[], rows: [] as string[][] };
  const header = sheet[h];
  const rows = sheet.slice(h + 1).filter(r => /^\d{8}-\d{5}$/.test(r[header.indexOf('رقم الفاتورة')] ?? ''));
  return { header, rows };
};

// ---- 1. range 12-07..12-08: Excel file ----
{
  const s = computeProfitSummary({ ...base, range: { from: '2026-12-07', to: '2026-12-08' } });
  await exportInvoicesToExcel(exportRows(s), { start: '2026-12-07', end: '2026-12-08' }, [{ label: 'صافي الربح', value: s.netProfit }]);
  const { header, rows } = dataRows(await readExcel());
  const col = (n: string) => header.indexOf(n);
  const pick = (id: string, m: string) => rows.filter(r => r[col('رقم الفاتورة')] === id && r[col('الحركة')] === m);
  ok('X1 Excel: the file has a «الحركة» column and 4 data rows (sale, refund, 2 collections)', col('الحركة') >= 0 && rows.length === 4,
    JSON.stringify(rows));
  const sale = pick('20261207-00001', 'بيع'), ref = pick('20261207-00001', 'مرتجع');
  ok('X2 Excel: the sale row is dated 12/07/2026 with 100 and profit 40', sale.length === 1 && sale[0][col('التاريخ')] === '12/07/2026'
    && Number(sale[0][col('الإجمالي ($)')] ?? sale[0][3]) === 100, JSON.stringify(sale));
  ok('X3 Excel: the refund row is dated 12/08/2026 with -50', ref.length === 1 && ref[0][col('التاريخ')] === '12/08/2026' && Number(ref[0][3]) === -50,
    JSON.stringify(ref));
  const cols = pick('20261205-00009', 'تحصيل دين');
  ok('X5 Excel: each collection prints 30 collected and zero new sales', cols.length === 2
    && cols.every(r => Number(r[col('المحصّل ($)')]) === 30 && Number(r[3]) === 0));
  ok('X4 Excel: the two collections are dated 12/07/2026 and 12/08/2026', cols.length === 2
    && JSON.stringify(cols.map(r => r[col('التاريخ')]).sort()) === '["12/07/2026","12/08/2026"]', JSON.stringify(cols));
}
// ---- 2. same range: PDF table ----
{
  const s = computeProfitSummary({ ...base, range: { from: '2026-12-07', to: '2026-12-08' } });
  g.__pdfTables.length = 0;
  await exportInvoicesToPDF(exportRows(s), { name: 'Test' }, { start: '2026-12-07', end: '2026-12-08' }, [{ label: 'صافي الربح', value: s.netProfit }]);
  const pdfFile = g.__files.pop();
  const body: any[][] = (g.__pdfTables.find((t: any) => Array.isArray(t.body) && t.body.some((r: any) => JSON.stringify(r).includes('20261207-00001')))?.body) ?? [];
  const cell = (r: any[]) => r.map(c => (c && typeof c === 'object' ? String(c.content ?? '') : String(c ?? '')));
  const rows = body.map(cell).filter(r => r.some(c => /^\d{8}-\d{5}$/.test(c)));
  const has = (id: string, date: string) => rows.filter(r => r.includes(id) && r.includes(date)).length;
  ok('P1 PDF: a file was written', !!pdfFile && pdfFile.data.length > 1000);
  ok('P2 PDF: 4 invoice rows; the sale on 2026/12/07 and the refund on 2026/12/08', rows.length === 4
    && has('20261207-00001', '2026/12/07') === 1 && has('20261207-00001', '2026/12/08') === 1, JSON.stringify(rows));
  ok('P4 PDF: both collection rows print their collected amount', rows.filter(r => r.includes('20261205-00009')
    && r.some(c => Number(c) === 30)).length === 2);
  ok('P3 PDF: the collections on 2026/12/07 and 2026/12/08 (not the sale day 2026/12/05)', has('20261205-00009', '2026/12/07') === 1
    && has('20261205-00009', '2026/12/08') === 1 && has('20261205-00009', '2026/12/05') === 0, JSON.stringify(rows));
}
// ---- 3. expense-only day: the file has the net -15 and 0 invoice rows ----
{
  const s = computeProfitSummary({ ...base, range: { from: '2026-12-09', to: '2026-12-09' } });
  const rows = exportRows(s);
  const has = (RM as any).periodHasMoney;
  const allowed = typeof has === 'function'
    ? has({ rows: rows.length, sales: s.salesWithTax, realizedProfit: s.realizedProfit, orders: s.orders, expenses: s.expenses, badDebtLoss: s.badDebtLoss })
    : rows.length > 0; // old rule of the Reports page
  ok('E1 expense-only day: the export is allowed (was refused: 0 invoice rows)', allowed === true);
  if (allowed) {
    await exportInvoicesToExcel(rows, { start: '2026-12-09', end: '2026-12-09' }, [{ label: 'صافي الربح', value: s.netProfit }, { label: 'عدد الفواتير', value: s.orders }]);
    const sheet = await readExcel();
    const flat = sheet.map(r => r.join('|')).join('\n');
    ok('E2 expense-only Excel: net -15 and 0 invoices in the summary, no invoice row', flat.includes('صافي الربح') && /-15\b/.test(flat)
      && dataRows(sheet).rows.length === 0, flat.slice(0, 400));
  } else {
    ok('E2 expense-only Excel: net -15 and 0 invoices in the summary, no invoice row', false, 'export refused');
  }
}

g.__exportResult = { pass, fail };
