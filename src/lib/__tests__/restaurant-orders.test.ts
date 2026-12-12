// Restaurant tables and orders (owner 2026-12-10, docs/HANDOFF.md R-4..R-9). Runs the REAL module src/lib/restaurant-orders.ts
// that the tables screen, the cloud layer and the queue replay use; the server rules are golden RO (migration 20261210110000).
import {
  parseRestaurantAmount, applyRestaurantOp, externalOrders, orderCartLines, ordersPaidByCart, uncoveredOrderItems, payExtras, payExtraCartLines, isRestaurantRefusal, orderTotal, restaurantOpRequest, submitRestaurantOp, tableBoard,
  withPendingOps, fromServerRows, tipsByWaiter, type RestaurantOp, type RestaurantState, type RestaurantRequest, type TipLine,
} from '../restaurant-orders';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean) => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n}`); } };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };

const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001';
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T1 = u(1), T2 = u(2), O1 = u(11), O2 = u(12), O3 = u(13), I1 = u(21), I2 = u(22), I3 = u(23);
let seq = 0;
const op = (o: Record<string, unknown>): RestaurantOp => ({ opId: `op-${++seq}`, at: new Date(Date.UTC(2026, 11, 10, 12, 0, seq)).toISOString(), ...o } as RestaurantOp);
const empty: RestaurantState = { tables: [], orders: [], items: [] };

// --- build a board through ops (the optimistic path) ---
let s = withPendingOps(empty, [
  op({ kind: 'table_add', id: T1, name: ' طاولة 1 ', sortOrder: 1 }),
  op({ kind: 'table_add', id: T2, name: 'طاولة 2', sortOrder: 2 }),
  op({ kind: 'order_open', id: O1, orderType: 'table', tableId: T1, openedByName: 'سامي' }),
  op({ kind: 'item_add', id: I1, orderId: O1, productId: null, productName: 'شاورما', unitPrice: 2.5, quantity: 3 }),
  op({ kind: 'item_add', id: I2, orderId: O1, productId: null, productName: 'بيبسي', unitPrice: 0.1, quantity: 3 }),
]);
const board = tableBoard(s);
ok('table name is trimmed and tables keep the owner order', board.map(c => c.table.name).join('|') === 'طاولة 1|طاولة 2');
ok('R-8: a table with an open order is busy, the other is free', board[0].busy && !board[1].busy);
ok('order total = sum of active lines, exact to 8 decimals (0.1*3 + 2.5*3 = 7.8)', orderTotal(s, O1) === 7.8 && board[0].total === 7.8);
ok('the busy table shows since when (its oldest open order)', board[0].since === s.orders[0].createdAt);

// --- idempotency: the same op twice changes nothing ---
const again = applyRestaurantOp(s, op({ kind: 'item_add', id: I1, orderId: O1, productId: null, productName: 'شاورما', unitPrice: 2.5, quantity: 3 }));
ok('a repeated item (same id) is not added twice', again.items.length === 2 && orderTotal(again, O1) === 7.8);
ok('a duplicate active table name is refused on screen (server: unique index)',
  applyRestaurantOp(s, op({ kind: 'table_add', id: u(3), name: 'طاولة 1', sortOrder: 3 })).tables.length === 2);

// --- R-7: anyone cancels an item; a cancelled item counts nothing; cancelling twice is harmless ---
s = applyRestaurantOp(s, op({ kind: 'item_cancel', id: I2, orderId: O1 }));
ok('R-7: a cancelled item leaves the total', orderTotal(s, O1) === 7.5);
{ const twice = applyRestaurantOp(s, op({ kind: 'item_cancel', id: I2, orderId: O1 }));
  ok('cancelling an already cancelled item changes nothing', orderTotal(twice, O1) === 7.5 && JSON.stringify(twice.items) === JSON.stringify(s.items)); }

// --- guards mirrored on screen ---
ok('a busy table cannot be archived (server guard: open order)', !applyRestaurantOp(s, op({ kind: 'table_archive', id: T1 })).tables.find(t => t.id === T1)!.archived);
const moved = applyRestaurantOp(s, op({ kind: 'order_move', id: O1, tableId: T2 }));
ok('an open order moves to another table: T1 free, T2 busy', !tableBoard(moved)[0].busy && tableBoard(moved)[1].busy);
s = applyRestaurantOp(s, op({ kind: 'order_cancel', id: O1, reason: 'ألغى الزبون' }));
ok('cancelling the order frees the table', !tableBoard(s)[0].busy && tableBoard(s)[0].total === 0);
ok('no item can be added to a cancelled order', applyRestaurantOp(s, op({ kind: 'item_add', id: I3, orderId: O1, productId: null, productName: 'x', unitPrice: 1, quantity: 1 })).items.length === 2);
ok('a cancelled order is final: it cannot be moved', applyRestaurantOp(s, op({ kind: 'order_move', id: O1, tableId: T2 })).orders[0].tableId === T1);
ok('an order for an unknown table is not opened', applyRestaurantOp(s, op({ kind: 'order_open', id: O2, orderType: 'table', tableId: u(99) })).orders.length === 1);
s = applyRestaurantOp(s, op({ kind: 'table_archive', id: T1 }));
ok('a free table can be archived and leaves the board', tableBoard(s).length === 1);

// --- external orders (R-9) ---
s = applyRestaurantOp(s, op({ kind: 'order_open', id: O3, orderType: 'delivery', tableId: null, customerName: ' علي ', deliveryAddress: 'الشارع' }));
ok('R-9: a delivery order shows in the side panel, not on a table', externalOrders(s).map(o => o.id).join() === O3 && tableBoard(s).every(c => !c.busy));
ok('a delivery order with a table is refused on screen', applyRestaurantOp(s, op({ kind: 'order_open', id: u(14), orderType: 'delivery', tableId: T2 })).orders.length === 2);

// --- the server mapping (online and replay share it) ---
const ins = restaurantOpRequest(op({ kind: 'item_add', id: I3, orderId: O3, productId: 'not-a-uuid', productName: ' فلافل ', unitPrice: 1.123456789, quantity: 2 }), OWNER) as Extract<RestaurantRequest, { mode: 'insert' }>;
ok('item insert: device id, owner, trimmed name, 8-decimal price, unknown product id dropped',
  ins.mode === 'insert' && ins.table === 'restaurant_order_items' && ins.row.id === I3 && ins.row.user_id === OWNER
  && ins.row.product_name === 'فلافل' && ins.row.unit_price === 1.12345679 && ins.row.product_id === null && ins.row.status === 'active');
const cancelReq = restaurantOpRequest(op({ kind: 'item_cancel', id: I1, orderId: O1 }), OWNER) as Extract<RestaurantRequest, { mode: 'update' }>;
ok('item cancel matches only an ACTIVE item (a repeat matches nothing)', cancelReq.mode === 'update' && cancelReq.match.status === 'active' && cancelReq.patch.status === 'cancelled');
const oc = restaurantOpRequest(op({ kind: 'order_cancel', id: O1 }), OWNER) as Extract<RestaurantRequest, { mode: 'update' }>;
ok('order cancel matches only open or sent orders', oc.statusIn?.join() === 'open,sent');
ok('move matches only an open order', (restaurantOpRequest(op({ kind: 'order_move', id: O1, tableId: T2 }), OWNER) as Extract<RestaurantRequest, { mode: 'update' }>).match.status === 'open');
ok('archive matches only a not-archived table', (restaurantOpRequest(op({ kind: 'table_archive', id: T1 }), OWNER) as Extract<RestaurantRequest, { mode: 'update' }>).match.archived === false);
ok('invalid ops are refused before anything is sent',
  throws(() => restaurantOpRequest(op({ kind: 'table_add', id: T1, name: '   ', sortOrder: 0 }), OWNER))
  && throws(() => restaurantOpRequest(op({ kind: 'table_add', id: T1, name: 'x'.repeat(61), sortOrder: 0 }), OWNER))
  && throws(() => restaurantOpRequest(op({ kind: 'item_add', id: I3, orderId: O1, productId: null, productName: 'x', unitPrice: -1, quantity: 1 }), OWNER))
  && throws(() => restaurantOpRequest(op({ kind: 'item_add', id: I3, orderId: O1, productId: null, productName: 'x', unitPrice: 1, quantity: 0 }), OWNER))
  && throws(() => restaurantOpRequest(op({ kind: 'order_open', id: O2, orderType: 'table', tableId: null }), OWNER))
  && throws(() => restaurantOpRequest(op({ kind: 'order_open', id: O2, orderType: 'takeaway', tableId: T1 }), OWNER))
  && throws(() => restaurantOpRequest(op({ kind: 'table_archive', id: 'bad' }), OWNER))
  && throws(() => restaurantOpRequest(op({ kind: 'table_archive', id: T1 }), '')));

// --- refusal vs network ---
ok('server rule refusals are not retried', isRestaurantRefusal({ code: '23514' }) && isRestaurantRefusal({ code: '42501' }) && isRestaurantRefusal({ code: '23505' }));
ok('network / unknown errors are retried', !isRestaurantRefusal(new TypeError('Failed to fetch')) && !isRestaurantRefusal({ code: 'PGRST301' }) && !isRestaurantRefusal(null));

// --- submit: offline queues, network failure queues with the SAME op, refusal throws, 0 rows = unchanged ---
const run = async () => {
  const queued: RestaurantOp[] = []; const sent: RestaurantRequest[] = [];
  const deps = (offline: boolean, reply: { error: unknown; rows?: number } | Error) => ({
    offline: () => offline,
    send: async (r: RestaurantRequest) => { sent.push(r); if (reply instanceof Error) throw reply; return reply; },
    enqueue: (o: RestaurantOp) => { queued.push(o); },
    isNetworkFailure: (e: unknown) => /fetch/i.test(String((e as Error)?.message ?? e)),
  });
  const a = op({ kind: 'table_add', id: T1, name: 'طاولة 1', sortOrder: 1 });
  ok('offline: queued, nothing sent, owner kept on the op', await submitRestaurantOp(a, OWNER, deps(true, { error: null })) === 'queued' && sent.length === 0 && queued[0]?.opId === a.opId && queued[0]?.ownerId === OWNER);
  ok('online success = done', await submitRestaurantOp(a, OWNER, deps(false, { error: null })) === 'done' && sent.length === 1);
  ok('lost connection: queued with the same op id', await submitRestaurantOp(a, OWNER, deps(false, new TypeError('Failed to fetch'))) === 'queued' && queued[1]?.opId === a.opId);
  let refused = false;
  try { await submitRestaurantOp(a, OWNER, deps(false, { error: { code: '23505', message: 'duplicate' } })); } catch { refused = true; }
  ok('a refusal is thrown, not queued', refused && queued.length === 2);
  ok('an update that matched nothing = unchanged (another device was first)',
    await submitRestaurantOp(op({ kind: 'item_cancel', id: I1, orderId: O1 }), OWNER, deps(false, { error: null, rows: 0 })) === 'unchanged');
  let invalid = false; const before = queued.length;
  try { await submitRestaurantOp(op({ kind: 'table_add', id: T1, name: '', sortOrder: 1 }), OWNER, deps(true, { error: null })); } catch { invalid = true; }
  ok('an invalid op is refused even offline (never queued)', invalid && queued.length === before);

  // --- server rows → screen ---
  const st = fromServerRows({ tables: [{ id: T1, name: 'A', sort_order: '2', archived: false }],
    orders: [{ id: O1, order_type: 'table', table_id: T1, status: 'open', created_at: '2026-12-10T10:00:00Z' }],
    items: [{ id: I1, order_id: O1, product_name: 'x', unit_price: '1.5', quantity: '2', status: 'active' }] });
  ok('server rows map to the screen (numbers from numeric text)', st.tables[0].sortOrder === 2 && orderTotal(st, O1) === 3 && tableBoard(st)[0].busy);

  // --- 1.5: external orders (R-9) ---
  let ext = withPendingOps(empty, [
    op({ kind: 'order_open', id: O2, orderType: 'takeaway', tableId: null, customerName: 'سعيد' }),
    op({ kind: 'order_open', id: O3, orderType: 'delivery', tableId: null, customerName: 'علي', customerPhone: '0999', deliveryAddress: 'الحي' }),
    op({ kind: 'item_add', id: u(51), orderId: O3, productId: null, productName: 'بيتزا', unitPrice: 6, quantity: 1 }),
  ]);
  ok('takeaway cannot leave with a driver', applyRestaurantOp(ext, op({ kind: 'order_send', id: O2, driverName: 'x' })).orders.find(o => o.id === O2)!.status === 'open');
  ext = applyRestaurantOp(ext, op({ kind: 'order_send', id: O3, driverName: ' أبو خالد ' }));
  const sentOrder = ext.orders.find(o => o.id === O3)!;
  ok('R-9: delivery leaves with the driver (status sent, driver kept), still in the side panel', sentOrder.status === 'sent' && sentOrder.driverName === 'أبو خالد' && externalOrders(ext).some(o => o.id === O3));
  ok('nothing is added to an order out with the driver', applyRestaurantOp(ext, op({ kind: 'item_add', id: u(52), orderId: O3, productId: null, productName: 'x', unitPrice: 1, quantity: 1 })).items.length === ext.items.length);
  ok('an item can still be cancelled while out (customer refused it)', orderTotal(applyRestaurantOp(ext, op({ kind: 'item_cancel', id: u(51), orderId: O3 })), O3) === 0);
  ok('sending twice changes nothing', applyRestaurantOp(ext, op({ kind: 'order_send', id: O3, driverName: 'آخر' })).orders.find(o => o.id === O3)!.driverName === 'أبو خالد');
  const sendReq = restaurantOpRequest(op({ kind: 'order_send', id: O3, driverName: ' أبو خالد ' }), OWNER) as Extract<RestaurantRequest, { mode: 'update' }>;
  ok('order_send → sent + driver, only an OPEN DELIVERY order (a repeat matches nothing)',
    sendReq.patch.status === 'sent' && sendReq.patch.driver_name === 'أبو خالد' && sendReq.match.status === 'open' && sendReq.match.order_type === 'delivery');
  const back = applyRestaurantOp(ext, op({ kind: 'order_pay', id: O3, saleOperationId: 'sale-op-999999' }));
  ok('paid when the driver returns: leaves the side panel', !externalOrders(back).some(o => o.id === O3) && back.orders.find(o => o.id === O3)!.status === 'paid');
  ok('a delivery out with the driver can be cancelled (R-9)', applyRestaurantOp(ext, op({ kind: 'order_cancel', id: O3 })).orders.find(o => o.id === O3)!.status === 'cancelled');

  // --- 1.4: pay a table through the POS checkout ---
  const P1 = u(31), P2 = u(32);
  let pay = withPendingOps(empty, [
    op({ kind: 'table_add', id: T1, name: 'T1', sortOrder: 1 }),
    op({ kind: 'order_open', id: O1, orderType: 'table', tableId: T1 }),
    op({ kind: 'item_add', id: u(41), orderId: O1, productId: P1, productName: 'شاورما', unitPrice: 2.5, quantity: 1 }),
    op({ kind: 'item_add', id: u(42), orderId: O1, productId: P1, productName: 'شاورما', unitPrice: 3, quantity: 2 }),
    op({ kind: 'item_add', id: u(43), orderId: O1, productId: P2, productName: 'بيبسي', unitPrice: 0.1, quantity: 3 }),
    op({ kind: 'item_add', id: u(44), orderId: O1, productId: P2, productName: 'بيبسي', unitPrice: 1, quantity: 1 }),
    op({ kind: 'item_add', id: u(45), orderId: O1, productId: u(99), productName: 'صنف محذوف', unitPrice: 4, quantity: 1 }),
    op({ kind: 'item_add', id: u(46), orderId: O1, productId: null, productName: 'بلا منتج', unitPrice: 4, quantity: 1 }),
  ]);
  pay = applyRestaurantOp(pay, op({ kind: 'item_cancel', id: u(44), orderId: O1 }));
  const cartOut = orderCartLines(pay, O1, new Set([P1, P2]));
  const l1 = cartOut.lines.find(l => l.productId === P1), l2 = cartOut.lines.find(l => l.productId === P2);
  ok('cart lines: one line per product, quantities summed, cancelled items left out', cartOut.lines.length === 2 && l1?.quantity === 3 && l2?.quantity === 3);
  ok('cart lines charge exactly what the order showed (2.5 + 6 = 8.5 for 3 → 8.5 total; 0.3 for 3)',
    Math.abs(l1!.unitPrice * l1!.quantity - 8.5) < 1e-7 && Math.abs(l2!.unitPrice * l2!.quantity - 0.3) < 1e-7);
  ok('items whose product is unknown are reported, never charged silently', cartOut.missing.join('|') === 'صنف محذوف|بلا منتج');
  ok('a checkout pays every order that has a line in the cart (once each), other lines ignored',
    ordersPaidByCart([{ id: P1, restaurantOrderId: O1 }, { id: P2, restaurantOrderId: O1 }, { id: 'x' }, { id: P2, restaurantOrderId: O2 }, { id: 'y', restaurantOrderId: 'bad' }]).join() === `${O1},${O2}`);
  const payReq = restaurantOpRequest(op({ kind: 'order_pay', id: O1, saleOperationId: ' sale-op-123456 ' }), OWNER) as Extract<RestaurantRequest, { mode: 'update' }>;
  ok('order_pay → paid with the sale operation id, only for an open or sent order (server checks the invoice exists)',
    payReq.table === 'restaurant_orders' && payReq.patch.status === 'paid' && payReq.patch.sale_operation_id === 'sale-op-123456' && payReq.statusIn?.join() === 'open,sent');
  ok('order_pay without a real sale operation id is refused', throws(() => restaurantOpRequest(op({ kind: 'order_pay', id: O1, saleOperationId: 'x' }), OWNER)));
  const cartFull = cartOut.lines.map(l => ({ id: l.productId, quantity: l.quantity, restaurantOrderId: O1 }));
  ok('a cart holding the whole order leaves nothing uncovered (except items with no known product)',
    uncoveredOrderItems(pay, O1, cartFull).map(m => m.productName).join('|') === 'صنف محذوف|بلا منتج');
  const late = applyRestaurantOp(pay, op({ kind: 'item_add', id: u(48), orderId: O1, productId: P1, productName: 'شاورما', unitPrice: 3, quantity: 2 }));
  const lateMiss = uncoveredOrderItems(late, O1, [...cartFull, { id: P2, quantity: 5, restaurantOrderId: O2 }]);
  ok('an item added after the order went to the POS is reported as not charged (2 شاورما); lines of another order do not cover it',
    lateMiss.some(m => m.productName === 'شاورما' && m.quantity === 2) && !lateMiss.some(m => m.productName === 'بيبسي'));
  const paid = applyRestaurantOp(pay, op({ kind: 'order_pay', id: O1, saleOperationId: 'sale-op-123456' }));
  ok('a paid order frees its table at once and is final (no item, no cancel)', !tableBoard(paid)[0].busy
    && applyRestaurantOp(paid, op({ kind: 'order_cancel', id: O1 })).orders[0].status === 'paid'
    && applyRestaurantOp(paid, op({ kind: 'item_add', id: u(47), orderId: O1, productId: P1, productName: 'x', unitPrice: 1, quantity: 1 })).items.length === paid.items.length);

  // --- Phase 2: tip (R-10a), service charge (R-14), delivery fee (R-11a) as sale lines ---
  ok('invalid amounts cannot silently drop a charge', [NaN, Infinity].every(n => throws(() => payExtras({ orderType: 'table', subtotalUsd: 1, servicePct: n })) && throws(() => payExtras({ orderType: 'table', subtotalUsd: 1, servicePct: 0, tipUsd: n }))));
  ok('restaurant fees accept Arabic digits, decimal separators and optional blank',
    parseRestaurantAmount('١٢٫٥') === 12.5 && parseRestaurantAmount('2,25') === 2.25 && parseRestaurantAmount('') === 0);
  ok('reject invalid delivery fees instead of declaring free delivery',
    ['-1', 'abc', 'Infinity', '1e8', '0x10', '1.2.3'].every(x => parseRestaurantAmount(x) === null));
  const ex = payExtras({ orderType: 'table', subtotalUsd: 33.33, servicePct: 10, tipUsd: 2 });
  ok('R-14: table order gets the settings percentage of its items (10% of 33.33 = 3.333), R-10a tip added',
    ex.length === 2 && ex[0].kind === 'service' && ex[0].amountUsd === 3.333 && ex[1].kind === 'tip' && ex[1].amountUsd === 2);
  ok('service charge off (0%) adds nothing; takeaway never gets the service charge',
    payExtras({ orderType: 'table', subtotalUsd: 50, servicePct: 0 }).length === 0 && payExtras({ orderType: 'takeaway', subtotalUsd: 50, servicePct: 10 }).length === 0);
  const dx = payExtras({ orderType: 'delivery', subtotalUsd: 20, servicePct: 10, deliveryFeeUsd: 1.5 });
  ok('R-11a: delivery fee only on a delivery order (free = 0 adds nothing); no service charge on delivery',
    dx.length === 1 && dx[0].kind === 'delivery' && dx[0].amountUsd === 1.5 && payExtras({ orderType: 'delivery', subtotalUsd: 20, servicePct: 0, deliveryFeeUsd: 0 }).length === 0
    && payExtras({ orderType: 'table', subtotalUsd: 20, servicePct: 0, deliveryFeeUsd: 3 }).length === 0);
  ok('negative amounts and a percentage outside 0..100 are refused',
    throws(() => payExtras({ orderType: 'table', subtotalUsd: 1, servicePct: 101 })) && throws(() => payExtras({ orderType: 'table', subtotalUsd: 1, servicePct: -1 }))
    && throws(() => payExtras({ orderType: 'table', subtotalUsd: 1, servicePct: 0, tipUsd: -1 })) && throws(() => payExtras({ orderType: 'delivery', subtotalUsd: 1, servicePct: 0, deliveryFeeUsd: -2 })));
  const SV = u(61), TP = u(62);
  const xl = payExtraCartLines(ex, { service: { id: SV, name: 'رسوم خدمة' }, tip: { id: TP, name: 'بقشيش' } });
  ok('extras become one cart line each on their system item, quantity 1, exact amount',
    xl.lines.length === 2 && xl.lines[0].productId === SV && xl.lines[0].unitPrice === 3.333 && xl.lines[0].quantity === 1 && xl.lines[1].productId === TP && xl.missing.length === 0);
  ok('an extra whose system item is missing is reported, never dropped silently',
    payExtraCartLines(dx, { tip: { id: TP, name: 'بقشيش' } }).missing.join() === 'delivery');

  // 2.1b tips per waiter
  const tl: TipLine[] = [
    { invoiceId: u(71), operationId: 'op-sale-0001', invoiceStatus: 'paid', amountUsd: 1.1 },
    { invoiceId: u(72), operationId: 'op-sale-0002', invoiceStatus: 'paid', amountUsd: 2.2 },
    { invoiceId: u(73), operationId: 'op-sale-0003', invoiceStatus: 'paid', amountUsd: 0.7 },
    { invoiceId: u(74), operationId: 'op-sale-0004', invoiceStatus: 'refunded', amountUsd: 9 },
    { invoiceId: u(75), operationId: 'op-sale-none', invoiceStatus: 'paid', amountUsd: 0.5 },
  ];
  const tOrders = [
    { saleOperationId: 'op-sale-0001', openedByName: 'سامر' }, { saleOperationId: 'op-sale-0002', openedByName: 'ليلى' },
    { saleOperationId: 'op-sale-0003', openedByName: ' سامر ' }, { saleOperationId: 'op-sale-0004', openedByName: 'سامر' },
  ];
  const tw = tipsByWaiter(tl, tOrders);
  ok('tips per waiter: summed exactly (8 decimals) per waiter who opened the order, biggest first',
    tw.length === 3 && tw[0].waiter === 'ليلى' && tw[0].amountUsd === 2.2 && tw[1].waiter === 'سامر' && tw[1].amountUsd === 1.8 && tw[1].count === 2);
  ok('a fully refunded invoice gives its tip back (not counted)', !tw.some(w => w.amountUsd >= 9));
  ok('a tip whose order is unknown is grouped as unknown, never given to a waiter', tw[2].waiter === '' && tw[2].amountUsd === 0.5);

  console.log(`\nPassed Cases: ${passed}`);
  console.log(`Failed Cases: ${failed}`);
  process.exit(failed ? 1 : 0);
};
run();
