// Stubs for sale-down-payment.test.ts: the server records every RPC call and answers like a successful sale/finalize.
type Call = { fn: string; args: Record<string, unknown> };
const g = globalThis as unknown as { __calls: Call[]; __debtRefresh: string[] };
g.__calls = [];
g.__debtRefresh = [];
export const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
  rpc: async (fn: string, args: Record<string, unknown>) => {
    g.__calls.push({ fn, args });
    if (fn.startsWith('finalize_purchase_invoice')) return { data: { success: true, already_finalized: false }, error: null };
    return { data: [{ success: true, already_processed: false, invoice_id: 'inv-1', invoice_number: 'INV-1', total: args._total, subtotal: args._subtotal,
      discount: 0, tax_amount: 0, cogs: 0, profit: 0, debt_paid: args._down_payment, debt_remaining: 0, stock_shortage: false }], error: null };
  },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: null }) }) }) }),
};
export const emitEvent = (event: string) => { if (event === 'DEBTS_UPDATED') g.__debtRefresh.push(event); };
export const invalidateDebtsCache = () => { g.__debtRefresh.push('invalidate'); };
export const EVENTS = new Proxy({}, { get: (_t, k) => String(k) });
export const getSelectedSerials = () => [];
export const clearSelectedSerials = () => {};
export const confirmSerialsSynced = () => {};
export const invalidateInvoicesCache = () => {};
export const invalidatePartnersCache = () => {};
export const invalidatePurchaseInvoicesCache = () => {};
export const isGuestDemoMode = () => false;
export const round8 = (n: number) => Math.round(n * 1e8) / 1e8;
export const markSaleAsSyncedInNativeSQLite = async () => {};
// @/hooks/use-network-status, @/lib/supabase-store, @/lib/sync-queue, ./products-cloud (purchase-invoices-cloud)
export const isLocalDataMode = () => false;
export const getOwnerIdForInsert = async () => 'owner-1';
export const getCurrentUserId = () => 'user-1';
export const getPendingOperations = () => [];
export const loadProductsFromLocalCache = () => [];
export const saveProductsToLocalCache = () => {};
export const updateProductInIDB = async () => {};
