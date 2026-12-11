// Thermal / kitchen / delivery order ticket printer for restaurant mode.
// Supports native Android Bluetooth ESC/POS raster printing (58mm/80mm) AND HTML printing fallback.
import { getPrintSettings, getStoreSettings, printHTML } from '@/lib/native-print';
import { getStoredPrinterConfig } from '@/lib/printer/printer-config';
import { isNativeAndroid } from '@/lib/printer/posflow-printer';
import { printParts } from '@/lib/printer/bluetooth-printer';
import { buildReceiptParts, type PaperWidth, type ReceiptLine } from '@/lib/printer/receipt-escpos';
import { escapeHtml } from '@/lib/print-sanitize';

export interface OrderTicketLine {
  productName: string;
  quantity: number;
  notes?: string | null;
}

export interface OrderTicketData {
  sequenceNumber?: number;
  title: string;
  orderType: 'table' | 'takeaway' | 'delivery';
  cashierName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  driverName?: string | null;
  notes?: string | null;
  createdAt?: string;
  items: OrderTicketLine[];
}

function formatTicketTime(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  return Number.isNaN(d.getTime())
    ? new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
    : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

export function ticketToReceiptLines(ticket: OrderTicketData, paper: PaperWidth): ReceiptLine[] {
  const store = getStoreSettings();
  const maxChars = paper === '58mm' ? 24 : 36;
  const lines: ReceiptLine[] = [];
  const typeLabel =
    ticket.orderType === 'table'
      ? 'طلب طاولة'
      : ticket.orderType === 'delivery'
        ? 'طلب توصيل'
        : 'طلب سفري';

  const sepLine: ReceiptLine = { text: '─'.repeat(maxChars), align: 'center', size: 0.9 };
  if (store.name) lines.push({ text: store.name, align: 'center', bold: true, size: 1.15 });
  lines.push({
    text: `${typeLabel}${ticket.sequenceNumber ? ` #${ticket.sequenceNumber}` : ''}`,
    align: 'center',
    bold: true,
    size: 1.35,
  });
  lines.push({ text: ticket.title, align: 'center', bold: true, size: 1.35 });
  lines.push({
    text: `${formatTicketTime(ticket.createdAt)}${ticket.cashierName ? ` · ${ticket.cashierName}` : ''}`,
    align: 'center',
    size: 0.9,
  });

  if (ticket.customerName || ticket.customerPhone || ticket.deliveryAddress || ticket.driverName) {
    lines.push(sepLine);
    if (ticket.customerName) lines.push({ text: `الزبون: ${ticket.customerName}`, align: 'right', size: 0.95 });
    if (ticket.customerPhone) lines.push({ text: `الهاتف: ${ticket.customerPhone}`, align: 'right', size: 0.95 });
    if (ticket.deliveryAddress) {
      for (const l of wrapText(`العنوان: ${ticket.deliveryAddress}`, maxChars)) {
        lines.push({ text: l, align: 'right', size: 0.95 });
      }
    }
    if (ticket.driverName) lines.push({ text: `السائق: ${ticket.driverName}`, align: 'right', bold: true, size: 0.95 });
  }

  lines.push(sepLine);
  for (const it of ticket.items) {
    const qtyLabel = `× ${it.quantity}`;
    const wrapped = wrapText(it.productName, Math.max(12, maxChars - qtyLabel.length - 2));
    lines.push({ text: `${wrapped[0]}   ${qtyLabel}`, align: 'right', bold: true, size: 1.1 });
    for (let i = 1; i < wrapped.length; i++) {
      lines.push({ text: wrapped[i], align: 'right', bold: true, size: 1.1 });
    }
    if (it.notes) {
      for (const n of wrapText(`• ${it.notes}`, maxChars)) {
        lines.push({ text: n, align: 'right', size: 0.9 });
      }
    }
  }

  if (ticket.notes) {
    lines.push(sepLine);
    for (const l of wrapText(`ملاحظات: ${ticket.notes}`, maxChars)) {
      lines.push({ text: l, align: 'right', size: 0.95 });
    }
  }
  lines.push(sepLine);
  return lines;
}

export function buildRestaurantOrderTicketHtml(ticket: OrderTicketData): string {
  const store = getStoreSettings();
  const print = getPrintSettings();
  const widthCss = print.paperSize === '58mm' ? '54mm' : '74mm';
  const timeStr = formatTicketTime(ticket.createdAt);
  const typeLabel =
    ticket.orderType === 'table'
      ? 'طلب طاولة'
      : ticket.orderType === 'delivery'
        ? 'طلب توصيل'
        : 'طلب سفري';

  const rows = ticket.items
    .map(
      (it) => `
      <tr>
        <td style="padding:4px 0;font-weight:700;font-size:15px;">${escapeHtml(it.productName)}${
          it.notes ? `<div style="font-size:12px;font-weight:400;color:#333;">• ${escapeHtml(it.notes)}</div>` : ''
        }</td>
        <td style="padding:4px 0;text-align:left;font-weight:800;font-size:16px;white-space:nowrap;" dir="ltr">× ${it.quantity}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="utf-8" />
<style>
  @page { margin: 2mm; }
  body {
    font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
    width: ${widthCss};
    margin: 0 auto;
    color: #000;
    font-size: 13px;
    line-height: 1.4;
  }
  .center { text-align: center; }
  .line { border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
</style>
</head>
<body>
  <div class="center">
    ${store.name ? `<div style="font-size:13px;font-weight:700;">${escapeHtml(store.name)}</div>` : ''}
    <div style="font-size:16px;font-weight:800;margin-top:2px;">${typeLabel}${ticket.sequenceNumber ? ` #${ticket.sequenceNumber}` : ''}</div>
    <div style="font-size:18px;font-weight:900;margin-top:2px;">${escapeHtml(ticket.title)}</div>
    <div style="font-size:12px;margin-top:2px;">${escapeHtml(timeStr)}${ticket.cashierName ? ` · ${escapeHtml(ticket.cashierName)}` : ''}</div>
  </div>
  ${
    ticket.customerName || ticket.customerPhone || ticket.deliveryAddress || ticket.driverName
      ? `<div class="line"></div>
         <div style="font-size:12px;">
           ${ticket.customerName ? `<div><b>الزبون:</b> ${escapeHtml(ticket.customerName)}</div>` : ''}
           ${ticket.customerPhone ? `<div><b>الهاتف:</b> <span dir="ltr">${escapeHtml(ticket.customerPhone)}</span></div>` : ''}
           ${ticket.deliveryAddress ? `<div><b>العنوان:</b> ${escapeHtml(ticket.deliveryAddress)}</div>` : ''}
           ${ticket.driverName ? `<div><b>السائق:</b> ${escapeHtml(ticket.driverName)}</div>` : ''}
         </div>`
      : ''
  }
  <div class="line"></div>
  <table>
    <tbody>${rows}</tbody>
  </table>
  ${ticket.notes ? `<div class="line"></div><div style="font-size:12px;"><b>ملاحظات:</b> ${escapeHtml(ticket.notes)}</div>` : ''}
  <div class="line"></div>
</body>
</html>`;
}

export async function printRestaurantOrderTicket(ticket: OrderTicketData): Promise<boolean> {
  if (!ticket.items.length) return false;
  const printerConfig = getStoredPrinterConfig();
  if (printerConfig.connectionType === 'bluetooth' && isNativeAndroid()) {
    if (!printerConfig.deviceAddress) {
      window.dispatchEvent(new CustomEvent('posflow:request-printer-pairing'));
      return false;
    }
    try {
      const print = getPrintSettings();
      const paper: PaperWidth = printerConfig.paperWidth === '58mm' || print.paperSize === '58mm' ? '58mm' : '80mm';
      const lines = ticketToReceiptLines(ticket, paper);
      const parts = await buildReceiptParts(lines, paper);
      await printParts(printerConfig.deviceAddress, parts);
      return true;
    } catch (e) {
      console.error('[RestaurantTicket] Bluetooth print failed:', e);
      return false;
    }
  }
  const html = buildRestaurantOrderTicketHtml(ticket);
  return await printHTML(html);
}
