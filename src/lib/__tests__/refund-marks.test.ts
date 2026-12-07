// D-38 (5): "full refund" of an invoice already partially refunded returns only the remaining items. Runs the REAL
// module src/lib/refund-marks.ts used by src/pages/Invoices.tsx (dialog routing and list badge).
import { hasPartialRefundMark, isInvoicePartiallyRefunded, remainingRefundQuantities, invoiceRefundLink, isRefundAction } from '../refund-marks';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };

// the exact text the server writes: 'Partial refund '||_refund::text||' at '||now()::text
const serverNote = 'Partial refund 60.00000000 at 2026-12-06 21:10:00.123+00';
ok('server note marker is recognised', hasPartialRefundMark(serverNote));
ok('server marker after a service description is recognised', hasPartialRefundMark(`صيانة شاشة\n${serverNote}`));
ok('offline local marker is recognised', hasPartialRefundMark('مرتجع جزئي (40) أوفلاين بانتظار المزامنة'));
ok('ordinary notes are not a marker', !hasPartialRefundMark('Customer asked about a partial refund policy') && !hasPartialRefundMark('') && !hasPartialRefundMark(undefined));

const items = [{ productId: 'a', name: 'A', quantity: 4 }, { productId: 'b', name: 'B', quantity: 2 }];
// another device: quantities lowered but none at zero, no local meta -> only the server note tells
ok('partial refund made on another device is detected from the server note',
  isInvoicePartiallyRefunded({ status: 'paid', items, serviceDescription: serverNote }));
ok('a never-refunded invoice is not partial', !isInvoicePartiallyRefunded({ status: 'paid', items }));
ok('local meta partial is detected', isInvoicePartiallyRefunded({ status: 'paid', items }, 'partial'));
ok('an item at zero is detected', isInvoicePartiallyRefunded({ status: 'paid', items: [...items, { quantity: 0 }] }));
ok('a fully refunded invoice is never "partial"', !isInvoicePartiallyRefunded({ status: 'refunded', items, serviceDescription: serverNote }, 'partial'));
ok('null invoice is not partial', !isInvoicePartiallyRefunded(null));

const rem = remainingRefundQuantities([...items, { productId: 'c', name: 'C', quantity: 0 }, { productId: 'd', name: 'D', quantity: 3, refunded: true }], it => it.productId);
ok('remaining quantities = every unit still on the invoice, nothing refunded twice', JSON.stringify(rem) === JSON.stringify({ a: 4, b: 2 }));
ok('no items -> nothing to refund', Object.keys(remainingRefundQuantities(undefined, () => 'x')).length === 0);

// W-5 / Q-4: the dashboard delete opens the invoices page full refund (no direct status write)
const link = invoiceRefundLink('20261207-00012');
const qs = new URLSearchParams(link.split('?')[1]);
ok('dashboard delete links to the invoices page', link.startsWith('/invoices?'));
ok('the link carries the invoice and the refund action', qs.get('invoice') === '20261207-00012' && isRefundAction(qs.get('action')));
ok('an id with special characters survives the link', new URLSearchParams(invoiceRefundLink('A&B #1').split('?')[1]).get('invoice') === 'A&B #1');
ok('only the refund action opens the refund dialog', !isRefundAction(null) && !isRefundAction('view') && !isRefundAction(''));

console.log(`\nrefund-marks: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
