// W-18 (accounting audit 2026-12-07): merge of the cloud profit_records rows into the local profit cache.
// An invoice can have several rows: the sale snapshot (D-12) and one NEGATIVE row per partial refund (F-15).
// The local cache keeps ONE record per invoice, so the rows are summed: profit/cogs/revenue = sale - partial refunds.
// Before, the newest-first loop let the older sale row overwrite the refund rows, so the local daily chart showed the
// profit from before the refund. Reversed rows (full refund) never count; an invoice whose rows are all reversed is dropped.
import { round8 } from './money-engine';

export interface LocalProfitRecord {
  id: string;
  saleId: string;
  operationId?: string;
  date: string;
  grossProfit: number;
  cogs: number;
  saleTotal: number;
  createdAt: string;
}

export interface CloudProfitRow {
  id: string;
  invoice_id: string;
  gross_profit: number | string | null;
  cogs: number | string | null;
  revenue: number | string | null;
  recorded_at: string | null;
  created_at: string | null;
  is_reversed: boolean | null;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function mergeCloudProfitRows(local: LocalProfitRecord[], rows: CloudProfitRow[], now: string = new Date().toISOString()): LocalProfitRecord[] {
  const bySaleId = new Map<string, LocalProfitRecord>();
  for (const r of local) bySaleId.set(r.saleId, r);

  const groups = new Map<string, CloudProfitRow[]>();
  for (const row of rows) {
    if (!row.invoice_id) continue;
    const list = groups.get(row.invoice_id);
    if (list) list.push(row); else groups.set(row.invoice_id, [row]);
  }

  for (const [invoiceId, list] of groups) {
    const active = list.filter(r => !r.is_reversed);
    if (active.length === 0) {
      bySaleId.delete(invoiceId);
      continue;
    }
    // The sale row is the earliest one; it gives the record its id and day.
    const first = [...active].sort((a, b) =>
      String(a.recorded_at || a.created_at || '').localeCompare(String(b.recorded_at || b.created_at || '')))[0];
    bySaleId.set(invoiceId, {
      id: first.id,
      saleId: invoiceId,
      date: String(first.recorded_at || first.created_at || now).split('T')[0],
      grossProfit: round8(active.reduce((s, r) => s + num(r.gross_profit), 0)),
      cogs: round8(active.reduce((s, r) => s + num(r.cogs), 0)),
      saleTotal: round8(active.reduce((s, r) => s + num(r.revenue), 0)),
      createdAt: first.created_at || now,
    });
  }

  return Array.from(bySaleId.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
