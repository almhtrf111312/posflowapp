// Durable, tenant-scoped proof that a POS sale (invoice_create / debt_sale_bundle)
// was actually confirmed synced by sync-queue. Survives queue removal and invoice cache refreshes.
const CONFIRMED_SALES_PREFIX = 'posflow_restaurant_confirmed_sales_v1_';
const PENDING_PAY_PREFIX = 'posflow_restaurant_pending_pay_';

export interface ConfirmedSaleSyncRecord {
  v: 1;
  tenantId: string;
  operationId: string;
  queueId: string;
  confirmedAt: string;
}

function readConfirmedMap(tenantId: string): Record<string, ConfirmedSaleSyncRecord> {
  if (!tenantId) return {};
  try {
    const raw = localStorage.getItem(CONFIRMED_SALES_PREFIX + tenantId);
    return raw ? (JSON.parse(raw) as Record<string, ConfirmedSaleSyncRecord>) : {};
  } catch {
    return {};
  }
}

function readPendingPaySaleIds(tenantId: string): Set<string> {
  const ids = new Set<string>();
  if (!tenantId) return ids;
  try {
    const raw = localStorage.getItem(PENDING_PAY_PREFIX + tenantId);
    if (!raw) return ids;
    const map = JSON.parse(raw) as Record<string, { saleOperationId?: string }>;
    for (const rec of Object.values(map)) {
      if (rec?.saleOperationId) ids.add(rec.saleOperationId);
    }
  } catch { /* ignore */ }
  return ids;
}

/**
 * Records confirmed sync proof ONLY after sync-queue successfully processed the sale on the server.
 * Never prunes entries still referenced by pending order payments for this tenant.
 */
export function recordConfirmedSaleSync(
  operationId: string,
  tenantId: string,
  queueId: string
): void {
  if (!operationId || !tenantId || !queueId) return;
  const key = CONFIRMED_SALES_PREFIX + tenantId;
  const map = readConfirmedMap(tenantId);
  map[operationId] = {
    v: 1,
    tenantId,
    operationId,
    queueId,
    confirmedAt: new Date().toISOString(),
  };
  const keys = Object.keys(map);
  if (keys.length > 500) {
    const protectedIds = readPendingPaySaleIds(tenantId);
    let excess = keys.length - 500;
    for (const k of keys) {
      if (excess <= 0) break;
      if (protectedIds.has(k)) continue;
      delete map[k];
      excess--;
    }
  }
  const serialized = JSON.stringify(map);
  localStorage.setItem(key, serialized);
  if (localStorage.getItem(key) !== serialized) {
    throw new Error('تعذّر التحقق من حفظ إثبات مزامنة البيع');
  }
}

export function isConfirmedSaleSynced(operationId: string, tenantId: string): boolean {
  if (!operationId || !tenantId) return false;
  const rec = readConfirmedMap(tenantId)[operationId];
  return !!(
    rec &&
    rec.v === 1 &&
    rec.tenantId === tenantId &&
    rec.operationId === operationId &&
    rec.queueId
  );
}
