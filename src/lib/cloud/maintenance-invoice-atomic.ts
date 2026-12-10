/**
 * Maintenance (repair) invoice in ONE server transaction — ACC-03, migration 20261207030000.
 *
 * process_maintenance_invoice_atomic writes the invoice, its service line (cost = parts cost), the partner profit, the debt
 * and the cash drawer movement together; a refusal writes nothing, and a replay with the same operation id returns the
 * first result. The app works queue-first like a POS sale: the operation is queued with a client operation id, the
 * invoice shows on the device at once (pending), and the queue replays the RPC (online right away, offline later).
 */
import { round8 } from '../money-engine';

export type MaintenancePaymentType = 'cash' | 'debt';

/**
 * D-35 (external audit 2026-12-06): a user the owner requires to open a shift cannot post a maintenance invoice, cash or
 * credit, without an open shift — the same rule as a POS sale (CartPanel). Before, the cash invoice was posted as paid
 * with no drawer movement at all. Returns the refusal message, or null when the invoice may be posted.
 */
export function maintenanceShiftRefusal(hasOpenShift: boolean, shiftRequired: boolean): string | null {
  return !hasOpenShift && shiftRequired ? 'يجب فتح وردية قبل البيع' : null;
}

/** Queued payload (also the source of the pending invoice shown on the device, see invoices-cloud mergeSyncQueueInvoices). */
export interface MaintenanceQueueData {
  operationId: string;
  paymentType: MaintenancePaymentType;
  customerName: string;
  customerPhone: string;
  servicePrice: number;
  partsCost: number;
  description: string;
  currency: string;
  exchangeRate: number;
  /** Cash only: the drawer the server posts the movement to (null = no drawer, nothing is posted). */
  drawerShiftId: string | null;
  /** Cash only: the amount received in the invoice currency. */
  currencyAmount: number | null;
  /** Device time the invoice was made; sent only for a delayed posting (saleAtForPosting). */
  saleAt: string;
  bundle: Record<string, unknown>;
}

export interface MaintenanceRpcArgs {
  _operation_id: string;
  _payment_type: MaintenancePaymentType;
  _customer_name: string;
  _customer_phone: string;
  _service_price: number;
  _parts_cost: number;
  _description: string;
  _currency: string;
  _exchange_rate: number | null;
  _shift_id: string | null;
  _currency_amount: number | null;
  _sale_at: string | null;
}

/**
 * Arguments of process_maintenance_invoice_atomic for a queued operation. USD amounts keep 8 decimals (F-02); a foreign
 * currency carries its rate (F-05, the server refuses a missing one); a credit invoice never posts to the drawer.
 */
export function maintenanceRpcArgs(data: MaintenanceQueueData, saleAtForPosting: (s: string | null | undefined) => string | null): MaintenanceRpcArgs {
  const ccy = String(data.currency || 'USD').trim().toUpperCase() || 'USD';
  const cash = data.paymentType === 'cash';
  return {
    _operation_id: String(data.operationId),
    _payment_type: cash ? 'cash' : 'debt',
    _customer_name: String(data.customerName || ''),
    _customer_phone: String(data.customerPhone || ''),
    _service_price: round8(Number(data.servicePrice) || 0),
    _parts_cost: round8(Math.max(0, Number(data.partsCost) || 0)),
    _description: String(data.description || ''),
    _currency: ccy,
    _exchange_rate: ccy === 'USD' ? 1 : (Number(data.exchangeRate) > 0 ? Number(data.exchangeRate) : null),
    _shift_id: cash && data.drawerShiftId ? String(data.drawerShiftId) : null,
    _currency_amount: cash && data.currencyAmount != null ? round8(Number(data.currencyAmount)) : null,
    _sale_at: saleAtForPosting(data.saleAt),
  };
}

export interface MaintenanceInput {
  paymentType: MaintenancePaymentType;
  customerName: string;
  customerPhone?: string;
  customerId?: string;
  /** USD */
  servicePrice: number;
  /** USD */
  partsCost: number;
  description: string;
  serviceType?: string;
  productType?: string;
  currency: string;
  currencySymbol?: string;
  currencyName?: string;
  exchangeRate: number;
  drawerShiftId: string | null;
  cashierId?: string;
  cashierName?: string;
}

/** Builds the queued operation for a maintenance invoice (pure; the caller queues it). */
export function buildMaintenanceOperation(input: MaintenanceInput, operationId: string, nowIso: string): MaintenanceQueueData {
  const ccy = String(input.currency || 'USD').trim().toUpperCase() || 'USD';
  const rate = ccy === 'USD' ? 1 : Number(input.exchangeRate);
  const price = round8(Number(input.servicePrice) || 0);
  const parts = round8(Math.max(0, Number(input.partsCost) || 0));
  const cash = input.paymentType === 'cash';
  const totalInCurrency = round8(price * (rate > 0 ? rate : 0));
  const name = input.customerName.trim() || 'فاتورة صيانة نقدي';
  return {
    operationId,
    paymentType: input.paymentType,
    customerName: input.customerName.trim(),
    customerPhone: (input.customerPhone || '').trim(),
    servicePrice: price,
    partsCost: parts,
    description: input.description,
    currency: ccy,
    exchangeRate: rate,
    drawerShiftId: cash ? input.drawerShiftId : null,
    currencyAmount: cash ? totalInCurrency : null,
    saleAt: nowIso,
    // Read by mergeSyncQueueInvoices: the pending invoice on the device until the server's copy arrives.
    bundle: {
      type: 'maintenance',
      invoiceNumber: `M-${operationId.slice(0, 8)}`,
      customerId: input.customerId,
      customerName: name,
      customerPhone: input.customerPhone || undefined,
      items: [{ id: `svc-${operationId}`, name: input.description || 'خدمة صيانة', price, quantity: 1, total: price, costPrice: parts, profit: round8(price - parts), category: 'صيانة' }],
      subtotal: price,
      discount: 0,
      total: price,
      totalInCurrency,
      currency: ccy,
      currencySymbol: input.currencySymbol,
      exchangeRate: rate,
      profit: round8(price - parts),
      cogs: parts,
      paymentType: input.paymentType,
      status: cash ? 'paid' : 'pending',
      notes: input.description || undefined,
      cashierId: input.cashierId,
      cashierName: input.cashierName,
    },
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ServiceDeliveryInput {
  /** The repair ticket (Services page). Its id is the invoice's operation id, so a ticket posts its invoice once. */
  ticketId: string;
  customerName: string;
  customerPhone?: string;
  customerId?: string;
  deviceType?: string;
  deviceModel?: string;
  issue?: string;
  paymentType: MaintenancePaymentType;
  /** USD (the delivery dialog works in the base currency) */
  amountReceived: number;
  /** USD */
  partsCost: number;
  drawerShiftId: string | null;
  cashierId?: string;
  cashierName?: string;
}

/**
 * Owner decision 2026-12-10 («تسليم الخدمة ... موافق على اقتراحك»): delivering a repair ticket on the Services page posts a
 * real maintenance invoice through process_maintenance_invoice_atomic (invoice, service line, partners, debt, drawer in one
 * transaction), like the POS maintenance panel. Before, the delivery only changed the ticket: no invoice, no debt and no
 * drawer movement, while the toast said «تم تسليم الخدمة كدين». The ticket id is the operation id (a second delivery of the
 * same ticket replays the first result); a ticket id that is not a UUID gets a new one.
 */
export function serviceDeliveryOperation(input: ServiceDeliveryInput, nowIso: string, newId: () => string): MaintenanceQueueData {
  const operationId = UUID_RE.test(String(input.ticketId || '')) ? String(input.ticketId) : newId();
  const device = [input.deviceType, input.deviceModel].map(s => String(s || '').trim()).filter(Boolean).join(' ');
  const description = [device, String(input.issue || '').trim()].filter(Boolean).join(' - ');
  return buildMaintenanceOperation({
    paymentType: input.paymentType,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    customerId: input.customerId,
    servicePrice: input.amountReceived,
    partsCost: input.partsCost,
    description,
    currency: 'USD',
    exchangeRate: 1,
    drawerShiftId: input.paymentType === 'cash' ? input.drawerShiftId : null,
    cashierId: input.cashierId,
    cashierName: input.cashierName,
  }, operationId, nowIso);
}
