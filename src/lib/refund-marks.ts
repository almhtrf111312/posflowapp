// Partial-refund detection shared by the refund dialog and the invoices list (pure, no imports).
// The server appends "Partial refund <amount> at <time>" to invoices.notes on every partial refund (all versions since
// 2026-09-27); that text reaches every device as the invoice notes, so a partial refund made on another device is seen
// here too. The offline queue path appends «مرتجع جزئي (…) أوفلاين» locally until the server replays it.

const SERVER_PARTIAL_REFUND_MARK = /(^|\n)Partial refund -?\d+(\.\d+)? at /;
const LOCAL_PARTIAL_REFUND_MARK = /(^|\n)مرتجع جزئي \(/;

export const hasPartialRefundMark = (notes?: string | null): boolean =>
  !!notes && (SERVER_PARTIAL_REFUND_MARK.test(notes) || LOCAL_PARTIAL_REFUND_MARK.test(notes));

export interface RefundableItemLike { quantity: number; refunded?: boolean }
export interface RefundableInvoiceLike {
  status: string;
  items?: RefundableItemLike[];
  notes?: string;
  serviceDescription?: string;
  is_partially_refunded?: boolean;
  partially_refunded?: boolean;
}

/** True when the invoice is still open but part of it was already refunded (here, on another device, or offline). */
export const isInvoicePartiallyRefunded = (invoice: RefundableInvoiceLike | null | undefined, localMode?: string): boolean => {
  if (!invoice || invoice.status === 'refunded') return false;
  return localMode === 'partial' ||
    Boolean(invoice.items && invoice.items.length > 0 && invoice.items.some(it => it.refunded || it.quantity <= 0)) ||
    Boolean(invoice.is_partially_refunded || invoice.partially_refunded) ||
    hasPartialRefundMark(invoice.notes) || hasPartialRefundMark(invoice.serviceDescription);
};

/** Quantities still on the invoice (the server lowers invoice_items.quantity on each partial refund). */
export const remainingRefundQuantities = <T extends RefundableItemLike>(items: T[] | undefined, keyOf: (item: T) => string): Record<string, number> => {
  const out: Record<string, number> = {};
  (items || []).forEach(item => {
    const qty = Number(item.quantity) || 0;
    if (!item.refunded && qty > 0) out[keyOf(item)] = qty;
  });
  return out;
};

// W-5 / Q-4 (owner 2026-12-07): the dashboard «حذف» on a recent invoice is the same full refund as the invoices page
// (stock, drawer, partner shares, debt and profit all reversed by the refund RPC); it opens that page's refund dialog.
export const INVOICE_REFUND_ACTION = 'refund';
export const invoiceRefundLink = (invoiceId: string): string =>
  `/invoices?${new URLSearchParams({ invoice: invoiceId, action: INVOICE_REFUND_ACTION }).toString()}`;
export const isRefundAction = (action: string | null | undefined): boolean => action === INVOICE_REFUND_ACTION;
