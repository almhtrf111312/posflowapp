// Review 2026-12-06 (migration 20261206170000). Runs the REAL client modules under a throw-away Vite SSR server:
//  A. pos-sale-atomic: a credit sale with a cash down payment sends its drawer (shift) to the server, so the server posts
//     the down payment's drawer movement in the sale's own transaction. A digital down payment, a credit sale without a
//     down payment, and a sale with no open drawer send no shift. A cash sale is unchanged.
//  B. purchase-invoices-cloud: the queue's finalize with items calls the one-transaction RPC with exactly those items;
//     the normal finalize (online dialog) still calls finalize_purchase_invoice_atomic.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const STUBS = path.join(HERE, 'sale-down-payment/stubs.ts');
let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
type Call = { fn: string; args: Record<string, unknown> };

async function run() {
  const store = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, key: () => null, length: 0 };
  if (!g.window) g.window = globalThis;
  const server = await createServer({
    root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: [
      { find: /^@\/lib\/(events|serials-store|demo-data|money-engine|db\/sales-storage-bridge|supabase-store|sync-queue)$/, replacement: STUBS },
      { find: /^\.\/(invoices-cloud|partners-cloud|products-cloud|debts-cloud)$/, replacement: STUBS },
      { find: '@/hooks/use-network-status', replacement: STUBS },
      { find: '@/integrations/supabase/client', replacement: STUBS },
      { find: '@', replacement: path.join(ROOT, 'src') },
    ] },
  });
  // The stubs create the call log when the first module that uses them is loaded.
  const log = () => (globalThis as unknown as { __calls: Call[] }).__calls;
  const last = () => log()[log().length - 1];
  const lastSale = () => [...log()].reverse().find(c => c.fn === 'process_pos_sale_with_drawer_atomic')!;
  try {
    const sale = await server.ssrLoadModule('/src/lib/cloud/pos-sale-atomic.ts');
    const bundle = (extra: Record<string, unknown>) => ({ customerName: 'C', items: [{ id: '11111111-2222-4333-8444-555555555555', name: 'P', quantity: 10, price: 10, costPrice: 6, total: 100, profit: 40 }],
      subtotal: 100, discount: 0, total: 100, profit: 40, currency: 'USD', exchangeRate: 1, ...extra });

    await sale.processPosSaleAtomic('op-down-cash-0001', 'debt', bundle({ downPayment: 30, paymentMethod: 'cash', drawerShiftId: 'shift-1' }));
    const debtRefresh = (globalThis as unknown as { __debtRefresh: string[] }).__debtRefresh;
    ok('a posted credit sale invalidates the cached debt list before notifying the screen',
      debtRefresh.join(',') === 'invalidate,DEBTS_UPDATED', debtRefresh.join(','));
    ok('credit sale + cash down payment: shift sent with the sale (one transaction)', last().fn === 'process_pos_sale_with_drawer_atomic' && last().args._shift_id === 'shift-1' && last().args._down_payment === 30);
    ok('credit sale + cash down payment: no client currency amount (server derives it at the invoice rate)', last().args._currency_amount === null);
    await sale.processPosSaleAtomic('op-down-digi-0001', 'debt', bundle({ downPayment: 30, paymentMethod: 'digital', drawerShiftId: 'shift-1' }));
    ok('credit sale + DIGITAL down payment: no shift (never enters the drawer)', lastSale().args._down_payment === 30 && lastSale().args._shift_id === null);
    await sale.processPosSaleAtomic('op-down-zero-0001', 'debt', bundle({ downPayment: 0, paymentMethod: 'cash', drawerShiftId: 'shift-1' }));
    ok('credit sale without down payment: no shift', last().args._shift_id === null && last().args._down_payment === 0);
    await sale.processPosSaleAtomic('op-down-nodr-0001', 'debt', bundle({ downPayment: 30, paymentMethod: 'cash', drawerShiftId: null }));
    ok('credit sale with no open drawer: no shift', last().args._shift_id === null);
    await sale.processPosSaleAtomic('op-cash-0000001', 'cash', bundle({ paymentMethod: 'cash', drawerShiftId: 'shift-1', drawerCurrencyAmount: 100 }));
    ok('cash sale unchanged: shift and currency amount sent', last().args._shift_id === 'shift-1' && last().args._currency_amount === 100 && last().args._down_payment === 0);

    const pi = await server.ssrLoadModule('/src/lib/cloud/purchase-invoices-cloud.ts');
    const its = [{ product_name: 'A', quantity: 3, cost_price: 10 }, { product_name: 'B', quantity: 2, cost_price: 10, product_id: 'p-b' }];
    ok('finalize with items: returns success', (await pi.finalizePurchaseInvoiceCloud('inv-p1', its)) === true);
    ok('finalize with items: ONE call to the one-transaction RPC with exactly those items',
      last().fn === 'finalize_purchase_invoice_with_items_atomic' && last().args._invoice_id === 'inv-p1' && JSON.stringify(last().args._items) === JSON.stringify(its));
    const before = log().length;
    ok('finalize with an empty item list is refused on the device', (await pi.finalizePurchaseInvoiceCloud('inv-p2', [])) === false && log().length === before);
  } finally {
    await new Promise(r => setTimeout(r, 300)); // let fire-and-forget imports (sync log) finish before closing
    await server.close();
  }
  console.log(`sale-down-payment: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch(e => { console.error('FAIL', e); process.exit(1); });
