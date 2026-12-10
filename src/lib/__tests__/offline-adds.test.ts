// Offline / weak network for the remaining "add" actions (owner 2026-12-06): supplier, partner, library member,
// recurring expense, and their queue replay. Runs the REAL modules under a throw-away Vite SSR server; the server
// either never answers ('hang') or answers at once ('ok').
//  A. supplier: queued 'supplier_create' with a pending id, listed from the device; the replay calls create_supplier_atomic.
//  B. partner: without starting capital it is queued 'partner_create' (client id); WITH capital it is refused offline
//     (F-23: capital deposits are online-only), the replay refuses it too; share totals are checked on the device.
//  C. library member: queued 'library_member_create' (client id), listed from the device; the replay upserts by id.
//  D. recurring expense: a hung insert falls back to the queue once, with the same id.
//  F. purchase invoice with a supplier added offline: the replay finds/creates the supplier by name first and links it;
//     the items go to the server WITH the finalize (one transaction, migration 20261206170000), never as separate writes.
//  G. maintenance invoice (ACC-03): the replay calls process_maintenance_invoice_atomic ONCE with the queued operation id
//     (one transaction, migration 20261207030000); a closed-shift refusal is tagged (F-20) for manual reconciliation.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'offline-adds/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
type Op = { id: string; type: string; data: Record<string, unknown> };
type St = { __net: 'hang' | 'ok'; __server: { kind: string; table: string; payload: Record<string, unknown> }[]; __queue: Op[]; __toasts: string[] };

async function run() {
  const store = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, key: () => null, length: 0 };
  const nav = { onLine: true, userAgent: 'node' };
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
  if (!g.window) g.window = globalThis;

  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^\.\.\/(supabase-store|sync-queue|events|money-engine|utils|partner-fx|recurring-expenses-store)$/, replacement: STUBS },
      { find: /^\.\/(cashbox-cloud|products-cloud|purchase-invoices-cloud|pos-sale-atomic)$/, replacement: STUBS },
      { find: /^\.\.\/cashbox-store$/, replacement: STUBS },
      { find: /^\.\/money-engine$/, replacement: STUBS }, // restaurant-orders: round8 only (the real module needs a browser window)
      { find: /^@\/lib\/(sync-queue|events|supabase-store|subscription-lock|sonner-bridge)$/, replacement: STUBS },
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  const st = globalThis as unknown as St;
  const reset = () => { st.__server.length = 0; st.__queue.length = 0; st.__toasts.length = 0; };
  // The loaded modules are untyped (ssrLoadModule): a result is read as an item with an id, or a list of such items.
  type Item = { id: string; name: string };
  type Loaded = Item & { some: (f: (x: Item) => boolean) => boolean };
  const timed = async (f: () => Promise<unknown>) => { const t = Date.now(); const v = (await f()) as Loaded; return { v, ms: Date.now() - t }; };
  try {
    const rec = await server.ssrLoadModule('/src/lib/cloud/recurring-expenses-cloud.ts');
    st.__net = 'ok';
    reset();
    const rent = await rec.addRecurringExpenseCloud({ name: 'Rent', type: 'rent', amount: 100, currency: 'SAR',
      originalAmount: 400, exchangeRate: 4, intervalDays: 30, startDate: '2026-12-10' });
    await rec.updateRecurringExpenseCloud(rent.id, { amount: 150, originalAmount: 600, currency: 'SAR', exchangeRate: 4 });
    const change = st.__server.find(w => w.kind === 'update')?.payload;
    ok('foreign recurring edit persists 600 SAR alongside 150 USD', change?.original_amount === 600 && change?.amount === 150);
    nav.onLine = false;
    await rec.updateRecurringExpenseCloud(rent.id, { amount: 175, originalAmount: 700, currency: 'SAR', exchangeRate: 4 });
    ok('offline recurring edit queues the new foreign amount', st.__queue.some(w => w.data.original_amount === 700));
    nav.onLine = true;

    reset();
    // ---- A. supplier ----
    const sup = await server.ssrLoadModule('/src/lib/cloud/suppliers-cloud.ts');
    st.__net = 'ok';
    ok('good server: supplier created online with the server id', (await sup.createSupplierCloud({ name: 'مورد متصل' })) === 'srv-supplier-1' && st.__queue.length === 0);
    reset();
    st.__net = 'hang';
    const s1 = await timed(() => sup.createSupplierCloud({ name: '  مورد بطيء ', phone: '0999' }));
    ok('hung server: add supplier returns within 6.5 s', s1.ms < 6500, `${s1.ms}ms`);
    ok('hung server: returns a pending id, queued once as supplier_create', sup.isPendingSupplierId(s1.v) && st.__queue.length === 1 && st.__queue[0].type === 'supplier_create' && st.__queue[0].data.name === 'مورد بطيء');
    const l1 = await timed(() => sup.loadSuppliersCloud());
    ok('hung server: supplier list answers from the device (<= 5.5 s) and shows the pending supplier', l1.ms < 5500 && l1.v.some((s) => s.id === String(s1.v) && s.name === 'مورد بطيء'), `${l1.ms}ms`);
    nav.onLine = false;
    const s2 = await timed(() => sup.createSupplierCloud({ name: 'مورد بلا شبكة' }));
    ok('no network: supplier queued at once (no waiting)', s2.ms < 200 && sup.isPendingSupplierId(s2.v) && st.__queue.length === 2);
    nav.onLine = true;

    // ---- B. partner ----
    const par = await server.ssrLoadModule('/src/lib/cloud/partners-cloud.ts');
    const base = { phone: '', email: '', accessAll: true, sharePercentage: 30, expenseSharePercentage: 30, categoryShares: [], initialCapital: 0, currentCapital: 0,
      confirmedProfit: 0, pendingProfit: 0, currentBalance: 0, totalWithdrawn: 0, totalProfitEarned: 0, joinedDate: '2026-12-06' };
    ok('share check: 60 + 50 general shares refused', !!par.checkPartnerSharesLocally([{ ...base, sharePercentage: 60, expenseSharePercentage: 0 }], { ...base, sharePercentage: 50, expenseSharePercentage: 0 }));
    ok('share check: 60 + 40 general shares accepted', par.checkPartnerSharesLocally([{ ...base, sharePercentage: 60, expenseSharePercentage: 0 }], { ...base, sharePercentage: 40, expenseSharePercentage: 0 }) === null);
    ok('share check: fractional share refused', !!par.checkPartnerSharesLocally([], { ...base, sharePercentage: 12.5 }));
    const cat = (n: string, p: number) => ({ categoryName: n, percentage: p, enabled: true });
    ok('share check: category over 100 refused, other category accepted',
      !!par.checkPartnerSharesLocally([{ ...base, accessAll: false, expenseSharePercentage: 0, categoryShares: [cat('هواتف', 70)] }], { ...base, accessAll: false, expenseSharePercentage: 0, categoryShares: [cat('هواتف', 40)] })
      && par.checkPartnerSharesLocally([{ ...base, accessAll: false, expenseSharePercentage: 0, categoryShares: [cat('هواتف', 70)] }], { ...base, accessAll: false, expenseSharePercentage: 0, categoryShares: [cat('اكسسوارات', 40)] }) === null);
    reset();
    st.__net = 'hang';
    const p1 = await timed(() => par.addPartnerCloud({ ...base, name: 'شريك بطيء' }));
    ok('hung server: add partner (no capital) returns within 11.5 s', p1.ms < 11500, `${p1.ms}ms`);
    ok('hung server: partner queued once as partner_create with the returned client id',
      !!p1.v && st.__queue.length === 1 && st.__queue[0].type === 'partner_create' && st.__queue[0].data.id === p1.v.id && /^[0-9a-f-]{36}$/i.test(String(p1.v.id)));
    const withCap = await par.addPartnerCloud({ ...base, name: 'شريك برأس مال', initialCapital: 500, currentCapital: 500, sharePercentage: 10, expenseSharePercentage: 0 });
    ok('hung server: partner WITH capital refused, nothing queued (F-23)', withCap === null && st.__queue.length === 1 && st.__toasts.some(m => m.includes('رأس مال')));
    nav.onLine = false;
    const over = await par.addPartnerCloud({ ...base, name: 'شريك زائد', sharePercentage: 80, expenseSharePercentage: 0 });
    ok('no network: shares over 100 with the queued partner refused, nothing queued', over === null && st.__queue.length === 1);
    const dup = await par.addPartnerCloud({ ...base, name: 'شريك بطيء', sharePercentage: 1, expenseSharePercentage: 0 });
    ok('no network: same name as the queued partner refused', dup === null && st.__queue.length === 1);
    const listed = await par.loadPartnersCloud();
    ok('no network: queued partner is in the partners list', listed.filter((p: { id: string }) => p.id === p1.v.id).length === 1);
    nav.onLine = true;

    // ---- C. library member ----
    const lib = await server.ssrLoadModule('/src/lib/cloud/library-cloud.ts');
    reset();
    st.__net = 'hang';
    const m1 = await timed(() => lib.addMemberCloud({ name: 'عضو بطيء', phone: '0777' }));
    ok('hung server: add member returns within 8.5 s, queued with the returned client id',
      m1.ms < 8500 && !!m1.v && st.__queue.length === 1 && st.__queue[0].type === 'library_member_create' && st.__queue[0].data.id === m1.v.id, `${m1.ms}ms`);
    const ml = await timed(() => lib.loadMembersCloud());
    ok('hung server: members list answers from the device and shows the queued member', ml.ms < 6500 && ml.v.some((m) => m.id === m1.v.id), `${ml.ms}ms`);

    // ---- D. recurring expense ----
    reset();
    st.__net = 'hang';
    const r1 = await timed(() => rec.addRecurringExpenseCloud({ name: 'إيجار', type: 'rent', amount: 100, intervalDays: 30, startDate: '2026-12-06' }));
    ok('hung server: recurring expense returns within 6.5 s, queued once with the same id',
      r1.ms < 6500 && st.__queue.length === 1 && st.__queue[0].type === 'recurring_expense_create' && st.__queue[0].data.id === r1.v.id, `${r1.ms}ms`);

    // ---- E. replay ----
    const proc = await server.ssrLoadModule('/src/lib/cloud/sync-operation-processor.ts');
    st.__net = 'ok';
    reset();
    await proc.processGenericQueuedOperation({ id: 'x1', type: 'supplier_create', data: { name: 'مورد بطيء', company: null, phone: '0999', notes: null }, timestamp: '', retries: 0, maxRetries: 10 });
    ok('replay supplier_create -> create_supplier_atomic (idempotent by name)', st.__server.length === 1 && st.__server[0].kind === 'rpc' && st.__server[0].table === 'create_supplier_atomic' && st.__server[0].payload._name === 'مورد بطيء');
    reset();
    await proc.processGenericQueuedOperation({ id: 'x2', type: 'library_member_create', data: { id: 'm-1', name: 'عضو' }, timestamp: '', retries: 0, maxRetries: 10 });
    ok('replay library_member_create -> upsert by client id', st.__server.length === 1 && st.__server[0].kind === 'upsert' && st.__server[0].table === 'library_members' && st.__server[0].payload.id === 'm-1');
    reset();
    await proc.processGenericQueuedOperation({ id: 'x3', type: 'partner_create', data: { id: 'p-1', user_id: 'x', name: 'شريك', share_percentage: 10, initial_capital: 0, current_capital: 0, confirmed_profit: 0, profit_history: [] }, timestamp: '', retries: 0, maxRetries: 10 });
    // W-6 (owner 2026-12-07, migration 20261207080000): the replay goes through partner_save_atomic with the client id
    // (a direct insert is refused by the server); only the profile fields are sent, never a money field.
    const pr = st.__server.find(w => w.kind === 'rpc');
    const prFields = (pr?.payload._fields ?? {}) as Record<string, unknown>;
    ok('replay partner_create (no capital) -> partner_save_atomic by client id, profile fields only (W-6)',
      !!pr && pr.table === 'partner_save_atomic' && pr.payload._partner_id === 'p-1' && prFields.name === 'شريك' && prFields.share_percentage === 10
      && !('id' in prFields) && !('user_id' in prFields) && !('confirmed_profit' in prFields) && !('profit_history' in prFields) && !('initial_capital' in prFields)
      && !st.__server.some(w => w.kind !== 'rpc'));
    reset();
    let refused = false;
    try { await proc.processGenericQueuedOperation({ id: 'x4', type: 'partner_create', data: { id: 'p-2', name: 'شريك', initial_capital: 100, current_capital: 100 }, timestamp: '', retries: 0, maxRetries: 10 }); } catch { refused = true; }
    ok('replay partner_create WITH capital is refused and writes nothing (F-23)', refused && st.__server.length === 0);

    // ---- E2. restaurant op replay (owner 2026-12-10, migration 20261210110000): device ids, no money ----
    const RO = 'aaaaaaaa-0000-4000-8000-000000000001', ORD = 'aaaaaaaa-0000-4000-8000-0000000000a1', ITM = 'aaaaaaaa-0000-4000-8000-0000000000b1';
    const roOp = (o: Record<string, unknown>) => ({ id: 'r-' + String(o.kind), type: 'restaurant_op', data: { opId: 'op-' + String(o.kind), at: '2026-12-10T12:00:00Z', ownerId: RO, ...o }, timestamp: '', retries: 0, maxRetries: 10 });
    reset();
    await proc.processGenericQueuedOperation(roOp({ kind: 'item_add', id: ITM, orderId: ORD, productId: null, productName: ' شاورما ', unitPrice: 2.5, quantity: 2 }));
    const ri = st.__server[0];
    ok('replay restaurant item_add -> upsert by the device id with the queued owner (a repeat is ignored by the server)',
      st.__server.length === 1 && ri.kind === 'upsert' && ri.table === 'restaurant_order_items' && ri.payload.id === ITM && ri.payload.user_id === RO
      && ri.payload.order_id === ORD && ri.payload.product_name === 'شاورما' && ri.payload.status === 'active');
    reset();
    await proc.processGenericQueuedOperation(roOp({ kind: 'item_cancel', id: ITM, orderId: ORD, reason: 'خطأ' }));
    ok('replay restaurant item_cancel -> update to cancelled (state-matched, no delete)',
      st.__server.length === 1 && st.__server[0].kind === 'update' && st.__server[0].table === 'restaurant_order_items' && st.__server[0].payload.status === 'cancelled');
    reset();
    (st as unknown as { __writeError: unknown }).__writeError = { code: '23514', message: 'الطلب مغلق' };
    let roErr = '';
    try { await proc.processGenericQueuedOperation(roOp({ kind: 'order_cancel', id: ORD })); } catch (e) { roErr = String((e as Error).message); }
    (st as unknown as { __writeError: unknown }).__writeError = null;
    const fs = await import('node:fs');
    const queueSrc = fs.readFileSync(path.join(ROOT, 'src/lib/sync-queue.ts'), 'utf8');
    ok('a server rule refusal is final: marked so the queue isolates it (never blocks other operations)',
      roErr.startsWith('طلب مطعم مرفوض') && queueSrc.includes("'طلب مطعم مرفوض'"), roErr);

    // ---- F. purchase invoice replay with a supplier added offline ----
    const pq = await server.ssrLoadModule('/src/lib/cloud/purchase-queue-processor.ts');
    const inv = { invoiceNumber: 'PI-1', supplierName: ' مورد بطيء ', invoiceDate: '2026-12-06', amountPaid: 0,
      items: [{ product_name: 'سلعة', quantity: 2, cost_price: 5 }] };
    const opId = '11111111-2222-4333-8444-555555555555';
    reset();
    await pq.processPurchaseInvoiceFromQueue({ ...inv, createSupplierByName: true }, opId);
    const rpc = st.__server.find(w => w.kind === 'rpc');
    const ins = st.__server.find(w => w.kind === 'insert' && w.table === 'purchase_invoices');
    ok('purchase replay: supplier created by name BEFORE the invoice', !!rpc && rpc.table === 'create_supplier_atomic' && rpc.payload._name === 'مورد بطيء' && st.__server.indexOf(rpc) < st.__server.indexOf(ins!));
    ok('purchase replay: invoice linked to that supplier, stable id = queue op id, then finalized',
      ins?.payload.supplier_id === 'srv-supplier-1' && ins?.payload.id === opId && st.__server.some(w => w.kind === 'finalize' && w.payload.id === opId));
    const fin = st.__server.find(w => w.kind === 'finalize');
    const sent = (fin?.payload.items || []) as { product_name: string; quantity: number; cost_price: number }[];
    ok('purchase replay: the items are sent with the finalize (one transaction), no direct item writes',
      sent.length === 1 && sent[0].product_name === 'سلعة' && sent[0].quantity === 2 && sent[0].cost_price === 5 && !st.__server.some(w => w.table === 'purchase_invoice_items'));
    reset();
    await pq.processPurchaseInvoiceFromQueue({ ...inv, supplierId: 'known-1' }, opId);
    ok('purchase replay: a known supplier is not created again', !st.__server.some(w => w.kind === 'rpc')
      && st.__server.find(w => w.kind === 'insert' && w.table === 'purchase_invoices')?.payload.supplier_id === 'known-1');

    // ---- G. maintenance invoice replay (ACC-03) ----
    const mod = await server.ssrLoadModule('/src/lib/cloud/maintenance-invoice-atomic.ts');
    const mop = mod.buildMaintenanceOperation({ paymentType: 'cash', customerName: '', servicePrice: 50, partsCost: 20, description: 'شاشة',
      currency: 'TRY', exchangeRate: 34, drawerShiftId: 'shift-1' }, 'mnt-op-000001', new Date().toISOString());
    reset();
    await proc.processGenericQueuedOperation({ id: 'm1', type: 'maintenance_invoice', data: mop, timestamp: '', retries: 0, maxRetries: 10 });
    const mr = st.__server.filter(w => w.kind === 'rpc');
    ok('replay maintenance_invoice -> ONE call of process_maintenance_invoice_atomic, no direct table writes',
      mr.length === 1 && mr[0].table === 'process_maintenance_invoice_atomic' && st.__server.length === 1);
    ok('...with the queued operation id, the drawer shift, 50 USD = 1,700 TRY at 34',
      mr[0]?.payload._operation_id === 'mnt-op-000001' && mr[0]?.payload._shift_id === 'shift-1' && mr[0]?.payload._service_price === 50
      && mr[0]?.payload._currency_amount === 1700 && mr[0]?.payload._exchange_rate === 34);
    reset();
    (st as unknown as { __rpcError?: string }).__rpcError = 'الوردية مغلقة أو غير موجودة: فاتورة الصيانة تنتظر المطابقة اليدوية من المالك (F-20)';
    let mErr = '';
    try { await proc.processGenericQueuedOperation({ id: 'm2', type: 'maintenance_invoice', data: mop, timestamp: '', retries: 0, maxRetries: 10 }); } catch (e) { mErr = String((e as Error).message); }
    (st as unknown as { __rpcError?: string }).__rpcError = undefined;
    ok('replay on a closed shift: refused with (F-20), so the queue parks it for manual reconciliation', mErr.includes('(F-20)'));
  } finally {
    await server.close();
  }
  console.log(`offline-adds: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch(e => { console.error('FAIL', e); process.exit(1); });
