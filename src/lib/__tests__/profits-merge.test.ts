// W-18 (audit 2026-12-07): runs the REAL module src/lib/profit-records-merge.ts used by src/lib/profits-store.ts
// (syncProfitRecordsFromCloud -> local daily profit chart fallback). Numbers from the audit probe: a sale with profit 40
// (revenue 90, cost 50) and a partial refund row of -8 profit (-18 revenue, -10 cost).
// Before the fix the sale row overwrote the refund row, so the local record kept profit 40 instead of 32.
import { mergeCloudProfitRows, type CloudProfitRow, type LocalProfitRecord } from '../profit-records-merge';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };

const sale: CloudProfitRow = { id: 'r-sale', invoice_id: 'INV-1', gross_profit: 40, cogs: 50, revenue: 90,
  recorded_at: '2026-12-01T10:00:00Z', created_at: '2026-12-01T10:00:00Z', is_reversed: false };
const partial: CloudProfitRow = { id: 'r-pr', invoice_id: 'INV-1', gross_profit: '-8', cogs: '-10', revenue: '-18',
  recorded_at: '2026-12-03T09:00:00Z', created_at: '2026-12-03T09:00:00Z', is_reversed: false };

// cloud rows arrive newest first (recorded_at desc), exactly like the production fetch
const m1 = mergeCloudProfitRows([], [partial, sale]);
const r1 = m1.find(r => r.saleId === 'INV-1');
ok('a partial refund row is subtracted: profit 40 - 8 = 32 (was 40)', r1?.grossProfit === 32);
ok('cost 50 - 10 = 40 and revenue 90 - 18 = 72', r1?.cogs === 40 && r1?.saleTotal === 72);
ok('the record keeps the SALE day and id, not the refund day', r1?.date === '2026-12-01' && r1?.id === 'r-sale');
ok('one record per invoice', m1.length === 1);

const local: LocalProfitRecord[] = [
  { id: 'l1', saleId: 'INV-1', date: '2026-12-01', grossProfit: 40, cogs: 50, saleTotal: 90, createdAt: '2026-12-01T10:00:00Z' },
  { id: 'l2', saleId: 'OFF-9', date: '2026-12-04', grossProfit: 5, cogs: 5, saleTotal: 10, createdAt: '2026-12-04T08:00:00Z' },
  { id: 'l3', saleId: 'INV-2', date: '2026-12-02', grossProfit: 7, cogs: 3, saleTotal: 10, createdAt: '2026-12-02T08:00:00Z' },
];
const reversed: CloudProfitRow = { id: 'r-2', invoice_id: 'INV-2', gross_profit: 7, cogs: 3, revenue: 10,
  recorded_at: '2026-12-02T08:00:00Z', created_at: '2026-12-02T08:00:00Z', is_reversed: true };
const m2 = mergeCloudProfitRows(local, [partial, reversed, sale]);
ok('the cloud rows replace the stale local record of the same invoice', m2.find(r => r.saleId === 'INV-1')?.grossProfit === 32);
ok('a fully refunded invoice (all rows reversed) leaves the local cache', !m2.some(r => r.saleId === 'INV-2'));
ok('a local record not synced yet (offline sale) is kept', m2.find(r => r.saleId === 'OFF-9')?.grossProfit === 5);
ok('records are sorted newest first', m2.map(r => r.saleId).join(',') === 'OFF-9,INV-1');

// refunding the last units marks EVERY row of the invoice reversed (refund_invoice_partial_atomic, _full)
const allRev = mergeCloudProfitRows([], [{ ...partial, is_reversed: true }, { ...sale, is_reversed: true }]);
ok('sale + partial refund both reversed -> no record', allRev.length === 0);
ok('8-decimal sums stay exact', mergeCloudProfitRows([], [
  { ...sale, gross_profit: 0.1, cogs: 0.2, revenue: 0.3 }, { ...partial, gross_profit: 0.2, cogs: 0.1, revenue: 0.3 },
])[0].grossProfit === 0.3);

console.log(`\nprofits-merge: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
