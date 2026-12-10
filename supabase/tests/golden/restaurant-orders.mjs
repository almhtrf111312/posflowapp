// Restaurant tables and orders (owner 2026-12-10, docs/HANDOFF.md R-4..R-9), migration 20261210110000.
// Runs the writes as the app role (authenticated, RLS on) to prove: store isolation, only the owner manages tables, waiters
// open orders and add items, anyone cancels an item (R-7), items are never edited or deleted, an order is paid only by a real
// sale of the store, paid/cancelled orders are final, delivery goes open -> sent -> paid, orders move no money and no stock,
// a store reset clears them. Red proof: without the guard the forbidden edit succeeds. Rollback removes everything cleanly.
import fs from 'node:fs';
import { OWNER } from './world.mjs';

const CASH = 'cccccccc-0000-4000-8000-0000000000e1';
const OTHER = 'bbbbbbbb-0000-4000-8000-0000000000e2';

export async function runRestaurantOrders(k, newWorldFn) {
  const { check, truthy } = k;
  const w = await newWorldFn();
  // Verify this historical migration and its rollback before the later atomic-settlement extension.
  await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/ROLLBACK_20261211020000_driver_atomic_settlement.sql', import.meta.url), 'utf8'));
  const sh = await w.newShift(100);
  // identities: a waiter (cashier of OWNER) and another store owner
  await w.q(`insert into auth.users(id, email) values ($1,'waiter-ro@example.test'),($2,'other-ro@example.test') on conflict do nothing`, [CASH, OTHER]);
  await w.q(`delete from public.user_roles where user_id = any($1::uuid[])`, [[CASH, OTHER]]);
  await w.q(`insert into public.user_roles(user_id, role, owner_id) values ($1,'cashier',$2),($3,'admin',null)`, [CASH, OWNER, OTHER]);
  // Supabase lets the app role use auth.* and read tables by default; the harness does not. The restaurant tables keep
  // exactly the privileges the migration gives (no DELETE).
  await w.db.exec(`grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated;
    grant select on all tables in schema public to authenticated;`);
  const as = async (uid, sql, params = []) => {
    await w.q(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
    await w.db.exec('set role authenticated');
    try { return await w.q(sql, params); } finally {
      await w.db.exec('reset role');
      await w.q(`select set_config('request.jwt.claim.sub', $1, false)`, [OWNER]);
    }
  };
  const err = (p) => w.fails(p);
  const money = async () => w.one(`select (select count(*) from public.invoices where user_id=$1)::int inv,
      (select count(*) from public.shift_transactions where shift_id=$2)::int tx, (select coalesce(sum(quantity),0) from public.products where user_id=$1)::float8 stock`, [OWNER, sh]);

  // tables: only the owner adds them; everyone in the store reads them; another store sees nothing
  const t1 = (await as(OWNER, `insert into public.restaurant_tables(name, sort_order) values ('  T1 ', 1) returning id, user_id, name`))[0];
  check('RO owner adds a table (owner filled in, name trimmed)', `${t1.user_id}|${t1.name}`, `${OWNER}|T1`);
  const t2 = (await as(OWNER, `insert into public.restaurant_tables(name) values ('T2') returning id`))[0].id;
  truthy('RO a waiter cannot add a table', await err(as(CASH, `insert into public.restaurant_tables(user_id, name) values ($1,'W1')`, [OWNER])));
  truthy('RO a waiter cannot rename a table', (await as(CASH, `update public.restaurant_tables set name='X' where id=$1 returning id`, [t1.id])).length === 0);
  truthy('RO duplicate active table name refused', await err(as(OWNER, `insert into public.restaurant_tables(name) values ('t1')`)));
  check('RO the waiter reads the store tables', (await as(CASH, `select count(*)::int c from public.restaurant_tables`))[0].c, 2);
  check('RO another store reads none of them', (await as(OTHER, `select count(*)::int c from public.restaurant_tables`))[0].c, 0);

  // orders and items by the waiter; nothing moves money or stock
  const before = await money();
  const cola = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'RO cola',3,1,10) returning id`, [OWNER])).id;
  const before2 = await money();
  const o1 = (await as(CASH, `insert into public.restaurant_orders(id, order_type, table_id, opened_by_name) values (gen_random_uuid(),'table',$1,'Waiter') returning id, user_id, status, opened_by`, [t1.id]))[0];
  check('RO the waiter opens a table order (store owner, open, opened by the waiter)', `${o1.user_id}|${o1.status}|${o1.opened_by}`, `${OWNER}|open|${CASH}`);
  const itemId = '11111111-2222-4333-8444-555555555501';
  const addItem = (uid, id, order, price = 3, qty = 2) => as(uid, `insert into public.restaurant_order_items(id, order_id, product_id, product_name, unit_price, quantity)
      values ($1,$2,$3,'RO cola',$4,$5) on conflict (id) do nothing returning id`, [id, order, cola, price, qty]);
  await addItem(CASH, itemId, o1.id);
  check('RO replaying the same item (offline retry) adds nothing', (await addItem(CASH, itemId, o1.id)).length, 0);
  check('RO one item row', (await w.one(`select count(*)::int c from public.restaurant_order_items where order_id=$1`, [o1.id])).c, 1);
  const o1b = (await as(OWNER, `insert into public.restaurant_orders(order_type, table_id) values ('table',$1) returning id`, [t1.id]))[0].id;
  check('RO a second open order on the same table is allowed (two devices offline never conflict)',
    (await w.one(`select count(*)::int c from public.restaurant_orders where table_id=$1 and status='open'`, [t1.id])).c, 2);
  const after = await money();
  check('RO orders move no money and no stock (invoices, drawer, stock unchanged)', `${after.inv}|${after.tx}|${after.stock}`, `${before2.inv}|${before2.tx}|${before2.stock}`);
  check('RO (sanity: only the test product was added)', before2.stock - before.stock, 10);

  // isolation of orders
  check('RO another store reads no order', (await as(OTHER, `select count(*)::int c from public.restaurant_orders`))[0].c, 0);
  truthy('RO another store cannot add an item to this order', await err(addItem(OTHER, '11111111-2222-4333-8444-555555555502', o1.id)));
  truthy('RO another store cannot open an order on this table', await err(as(OTHER, `insert into public.restaurant_orders(order_type, table_id) values ('table',$1)`, [t1.id])));
  truthy('RO an order cannot be written for another store', await err(as(CASH, `insert into public.restaurant_orders(user_id, order_type) values ($1,'takeaway')`, [OTHER])));

  // items: never edited, never deleted, cancelled by anyone (R-7), once
  truthy('RO an item quantity cannot be edited', await err(as(CASH, `update public.restaurant_order_items set quantity=5 where id=$1`, [itemId])));
  truthy('RO an item price cannot be edited', await err(as(OWNER, `update public.restaurant_order_items set unit_price=0 where id=$1`, [itemId])));
  truthy('RO the app cannot delete an item', await err(as(CASH, `delete from public.restaurant_order_items where id=$1`, [itemId])));
  truthy('RO the app cannot delete an order', await err(as(OWNER, `delete from public.restaurant_orders where id=$1`, [o1.id])));
  const c1 = (await as(CASH, `update public.restaurant_order_items set status='cancelled', cancel_reason='wrong' where id=$1 returning cancelled_by`, [itemId]))[0];
  check('RO the waiter cancels an item (recorded who)', c1.cancelled_by, CASH);
  truthy('RO a cancelled item cannot be cancelled or revived again', await err(as(CASH, `update public.restaurant_order_items set status='active' where id=$1`, [itemId])));
  await addItem(CASH, '11111111-2222-4333-8444-555555555503', o1.id, 3, 1);

  // tables cannot be removed while busy; an order can move to another table while open
  truthy('RO a busy table cannot be archived', await err(as(OWNER, `update public.restaurant_tables set archived=true where id=$1`, [t1.id])));
  check('RO an open order moves to another table', (await as(CASH, `update public.restaurant_orders set table_id=$2 where id=$1 returning table_id`, [o1b, t2]))[0].table_id, t2);
  truthy('RO an order cannot change its type', await err(as(CASH, `update public.restaurant_orders set order_type='takeaway', table_id=null where id=$1`, [o1.id])));

  // paid only by a real sale of the store
  truthy('RO marking paid without a sale is refused', await err(as(OWNER, `update public.restaurant_orders set sale_operation_id='no-such-sale', status='paid' where id=$1`, [o1.id])));
  const otherInv = await w.one(`insert into public.invoices(user_id, invoice_number, total, subtotal, payment_type, payment_method, status, currency, exchange_rate, invoice_type, operation_id)
      values ($1,'RO-OTHER-1',9,9,'cash','cash','paid','USD',1,'sale','other-store-op') returning id`, [OTHER]);
  truthy('RO another store\'s sale cannot pay this order', await err(as(OWNER, `update public.restaurant_orders set sale_operation_id='other-store-op', status='paid' where id=$1`, [o1.id])) && !!otherInv);
  const opId = w.op('ro-sale');
  const items = [{ product_id: cola, product_name: 'RO cola', quantity: 1, unit_price: 3, amount_usd: 3, amount_original: 3, cost_price: 1 }];
  const sale = await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','RO table','',3,0,0,0,0,null,0,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null,null,'cash')`,
    [opId, JSON.stringify(items), sh]);
  const paid = (await as(OWNER, `update public.restaurant_orders set sale_operation_id=$2, status='paid' where id=$1 returning status, invoice_number, paid_at is not null p`, [o1.id, opId]))[0];
  check('RO paid by the real sale: status, invoice number and time set by the server', `${paid.status}|${paid.invoice_number}|${paid.p}`, `paid|${sale.invoice_number}|true`);
  truthy('RO a paid order cannot change', await err(as(OWNER, `update public.restaurant_orders set notes='late' where id=$1`, [o1.id])));
  truthy('RO no item can be added to a paid order', await err(addItem(CASH, '11111111-2222-4333-8444-555555555504', o1.id)));
  truthy('RO no item of a paid order can be cancelled', await err(as(CASH, `update public.restaurant_order_items set status='cancelled' where order_id=$1 and status='active'`, [o1.id])));
  truthy('RO a paid order cannot be cancelled', await err(as(CASH, `update public.restaurant_orders set status='cancelled' where id=$1`, [o1.id])));

  // cancelled orders are final; table free again
  const can = (await as(CASH, `update public.restaurant_orders set status='cancelled', cancel_reason='left' where id=$1 returning cancelled_by`, [o1b]))[0];
  check('RO anyone cancels an open order (who is recorded)', can.cancelled_by, CASH);
  truthy('RO a cancelled order cannot be reopened', await err(as(OWNER, `update public.restaurant_orders set status='open' where id=$1`, [o1b])));
  check('RO the table can be archived once free', (await as(OWNER, `update public.restaurant_tables set archived=true where id=$1 returning archived`, [t2]))[0].archived, true);
  truthy('RO no new order on an archived table', await err(as(CASH, `insert into public.restaurant_orders(order_type, table_id) values ('table',$1)`, [t2])));

  // delivery: open -> sent -> paid; a table order is never 'sent'; nothing is added once sent
  truthy('RO a table order cannot be sent with a driver', await err(as(CASH, `insert into public.restaurant_orders(order_type, table_id) values ('table',$1) returning id`, [t1.id])
    .then((r) => as(CASH, `update public.restaurant_orders set status='sent' where id=$1`, [r[0].id]))));
  truthy('RO a delivery order needs no table; a table id on it is refused', await err(as(CASH, `insert into public.restaurant_orders(order_type, table_id) values ('delivery',$1)`, [t1.id])));
  const d1 = (await as(CASH, `insert into public.restaurant_orders(order_type, customer_name, delivery_address) values ('delivery','Ali','Street 5') returning id`))[0].id;
  await addItem(CASH, '11111111-2222-4333-8444-555555555505', d1, 3, 2);
  const sent = (await as(CASH, `update public.restaurant_orders set status='sent', driver_name='Driver' where id=$1 returning status, sent_at is not null s`, [d1]))[0];
  check('RO delivery goes out with the driver (time set)', `${sent.status}|${sent.s}`, 'sent|true');
  truthy('RO nothing is added to an order already out', await err(addItem(CASH, '11111111-2222-4333-8444-555555555506', d1)));
  truthy('RO an order out cannot come back to open', await err(as(CASH, `update public.restaurant_orders set status='open' where id=$1`, [d1])));
  const op2 = w.op('ro-del');
  await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','Ali','',6,0,0,0,0,null,0,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null,null,'cash')`,
    [op2, JSON.stringify([{ ...items[0], quantity: 2, amount_usd: 6, amount_original: 6 }]), sh]);
  check('RO the driver returns: the delivery is paid by its sale', (await as(OWNER, `update public.restaurant_orders set sale_operation_id=$2, status='paid' where id=$1 returning status`, [d1, op2]))[0].status, 'paid');

  // security of the guards themselves
  const g = await w.one(`select has_function_privilege('authenticated','public.restaurant_orders_guard()','EXECUTE') a`);
  check('RO the guard functions are not callable by the app', g.a, false);
  const rt = await w.one(`select count(*)::int c from pg_publication_tables where pubname='supabase_realtime'
      and tablename in ('restaurant_tables','restaurant_orders','restaurant_order_items')`);
  check('RO the three tables are in realtime', rt.c, 3);

  // a store reset clears the restaurant data
  await w.q(`select public.reset_user_store_data('RO reset test') r`);
  const left = await w.one(`select (select count(*) from public.restaurant_tables where user_id=$1)::int t,
      (select count(*) from public.restaurant_orders where user_id=$1)::int o, (select count(*) from public.restaurant_order_items where user_id=$1)::int i`, [OWNER]);
  check('RO store reset clears tables, orders and items', `${left.t}|${left.o}|${left.i}`, '0|0|0');

  // red proof: without the item guard, editing a quantity would succeed (the test catches a missing rule)
  const t3 = (await as(OWNER, `insert into public.restaurant_tables(name) values ('T3') returning id`))[0].id;
  const o3 = (await as(CASH, `insert into public.restaurant_orders(order_type, table_id) values ('table',$1) returning id`, [t3]))[0].id;
  const it3 = '11111111-2222-4333-8444-555555555507';
  await addItem(CASH, it3, o3);
  await w.db.exec('alter table public.restaurant_order_items disable trigger restaurant_order_items_guard');
  check('RO red proof: without the guard the quantity edit goes through', await err(as(CASH, `update public.restaurant_order_items set quantity=9 where id=$1`, [it3])), null);
  await w.db.exec('alter table public.restaurant_order_items enable trigger restaurant_order_items_guard');
  truthy('RO with the guard back the edit is refused again', await err(as(CASH, `update public.restaurant_order_items set quantity=1 where id=$1`, [it3])));

  // rollback removes everything and restores the reset function; re-applying works
  const resetMd5 = async () => (await w.one(`select md5(prosrc) m from pg_proc where proname='reset_user_store_data' and pronargs=0`)).m;
  // later migrations patch the same function: roll them back first (newest first, as on the live DB)
  await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/ROLLBACK_20261211000000_restaurant_driver_pay.sql', import.meta.url), 'utf8'));
  const patched = await resetMd5();
  await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/ROLLBACK_20261210110000_restaurant_tables_orders.sql', import.meta.url), 'utf8'));
  const gone = await w.one(`select to_regclass('public.restaurant_orders') is null a, to_regprocedure('public.restaurant_orders_guard()') is null b`);
  check('RO rollback drops the tables and guards', `${gone.a}|${gone.b}`, 'true|true');
  check('RO rollback restores the reset function body (live md5 before = 096eae99…)', await resetMd5(), '096eae9951fb7ca53a46c17b3941a65f');
  await w.db.exec(fs.readFileSync(new URL('../../migrations/20261210110000_restaurant_tables_orders.sql', import.meta.url), 'utf8'));
  check('RO re-applying the migration gives the same reset body (live after = 8bf8e26c…)', await resetMd5(), patched);
  check('RO ...which is the expected patched body', patched, '8bf8e26ce5d8f27feded5ef2098596d8');
}
