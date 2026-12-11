import assert from 'node:assert/strict';
import { appendPosTableLine, confirmPosTableDraft, type PosTableDraft } from '../restaurant-pos-draft';
import { applyRestaurantOp, tableBoard, type RestaurantOp, type RestaurantState } from '../restaurant-orders';

async function main() {
  const ownerId = 'store';
  const tableA = { id: 'a', name: 'طاولة ١', sortOrder: 1, archived: false };
  const tableB = { id: 'b', name: 'طاولة ٢', sortOrder: 2, archived: false };
  let state: RestaurantState = { tables: [tableA, tableB], orders: [], items: [] };
  const coffee = { id: 'coffee-line', productId: 'coffee', productName: 'Coffee', unitPrice: 3, quantity: 1 };
  const tea = { id: 'tea-line', productId: 'tea', productName: 'Tea', unitPrice: 2, quantity: 1 };
  const joined = appendPosTableLine([coffee], { ...coffee, id: 'second', quantity: 2 });
  assert.deepEqual(joined, [{ ...coffee, quantity: 3 }]);
  assert.equal(coffee.quantity, 1);
  const a: PosTableDraft = { ownerId, tableId: 'a', tableName: tableA.name, orderId: null, draftOrderId: 'oa', lines: [coffee, tea] };
  const b: PosTableDraft = { ownerId, tableId: 'b', tableName: tableB.name, orderId: null, draftOrderId: 'ob', lines: [{ ...coffee, id: 'another-coffee' }] };
  const operations: RestaurantOp[] = [];
  let loseReply = true;
  const submit: Parameters<typeof confirmPosTableDraft>[3] = async (input, opId, expectedOwner) => {
    assert.equal(expectedOwner, ownerId);
    const op = { ...input, opId, ownerId, at: '2026-12-11T10:00:00Z' } as RestaurantOp;
    operations.push(op);
    state = applyRestaurantOp(state, op);
    if (op.kind === 'item_add' && op.id === coffee.id && loseReply) {
      loseReply = false;
      throw new Error('lost acknowledgement');
    }
    return op.kind === 'item_add' && op.id === tea.id ? 'queued' : 'done';
  };

  await assert.rejects(confirmPosTableDraft(a, 'Waiter', state, submit), /lost acknowledgement/);
  assert.equal(await confirmPosTableDraft(a, 'Waiter', state, submit), 'queued');
  assert.equal(state.items.filter(i => i.id === coffee.id).length, 1);
  await confirmPosTableDraft(b, 'Waiter', state, submit);
  assert.deepEqual(tableBoard(state).map(card => [card.table.id, card.busy, card.total]), [['a', true, 5], ['b', true, 3]]);
  assert.deepEqual(state.items.map(i => [i.id, i.orderId]), [['coffee-line', 'oa'], ['tea-line', 'oa'], ['another-coffee', 'ob']]);
  assert(operations.every(op => op.kind === 'order_open' || op.kind === 'item_add'));
  const before = operations.length;
  await confirmPosTableDraft({ ...a, lines: [] }, null, state, submit);
  await assert.rejects(confirmPosTableDraft({ ...a, orderId: 'ob' }, null, state, submit), /Order changed/);
  await assert.rejects(confirmPosTableDraft({ ...a, draftOrderId: 'new-order' }, null, state, submit), /Another device/);
  assert.equal(operations.length, before);
  let attempts = 0;
  await assert.rejects(confirmPosTableDraft({ ...a, orderId: 'oa', lines: [{ ...tea, id: 'unseen-tea' }] }, null, state, async () => {
    attempts++;
    return 'unchanged';
  }), /Save not confirmed/);
  assert.equal(attempts, 1);
  assert.equal(await confirmPosTableDraft(a, 'Waiter', state, async () => {
    throw new Error('known stable IDs must not be sent again');
  }), 'done');
  console.log('Restaurant POS drafts: OK (scope, retry, busy table, stale order, no financial ops)');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
