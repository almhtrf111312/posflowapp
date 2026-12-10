// Restaurant tables and orders (owner 2026-12-10, docs/HANDOFF.md R-4..R-9). Runs the REAL module src/lib/restaurant-orders.ts
// that the tables screen, the cloud layer and the queue replay use; the server rules are golden RO (migration 20261210110000).
import {
  applyRestaurantOp, externalOrders, isRestaurantRefusal, orderTotal, restaurantOpRequest, submitRestaurantOp, tableBoard,
  withPendingOps, fromServerRows, type RestaurantOp, type RestaurantState, type RestaurantRequest,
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

  console.log(`\nPassed Cases: ${passed}`);
  console.log(`Failed Cases: ${failed}`);
  process.exit(failed ? 1 : 0);
};
run();
