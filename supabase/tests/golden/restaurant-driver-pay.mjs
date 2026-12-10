// Restaurant 2.3b driver pay (owner 2026-12-10, docs/HANDOFF.md R-11a), migration 20261211000000.
// Proves: driver pay is only on delivery orders and fixed once paid; 'store' mode means 0; a payout is owner-only, needs a
// matching non-reversed expense of the same store (the money moves ONLY through add_expense_atomic), is never edited or
// deleted, and is isolated per store; a store reset clears payouts. Red proof: without the guard a payout with no expense
// goes through. Rollback drops everything and restores the reset function; re-applying works.
import fs from 'node:fs';
import { OWNER } from './world.mjs';

const CASH = 'cccccccc-0000-4000-8000-0000000000f1';
const OTHER = 'bbbbbbbb-0000-4000-8000-0000000000f2';

export async function runRestaurantDriverPay(k, newWorldFn) {
  const { check, truthy } = k;
  const w = await newWorldFn();
  // Verify this historical migration and its rollback before the later atomic-settlement extension.
  await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/ROLLBACK_20261211020000_driver_atomic_settlement.sql', import.meta.url), 'utf8'));
  const sh = await w.newShift(100);
  await w.q(`insert into auth.users(id, email) values ($1,'waiter-dp@example.test'),($2,'other-dp@example.test') on conflict do nothing`, [CASH, OTHER]);
  await w.q(`delete from public.user_roles where user_id = any($1::uuid[])`, [[CASH, OTHER]]);
  await w.q(`insert into public.user_roles(user_id, role, owner_id) values ($1,'cashier',$2),($3,'admin',null)`, [CASH, OWNER, OTHER]);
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
  let n = 0;
  const uuid = (tag) => `dddddddd-${tag}-4000-8000-${String(++n).padStart(12, '0')}`;
  const expense = async (amount) => {
    const id = uuid('0e0e');
    await w.one(`select public.add_expense_atomic($1,'driver',$2,'Driver pay',current_date,null,$3,'drawer','USD',$2,1) r`, [id, amount, sh]);
    return id;
  };
  const payout = (uid, expId, amount, name = 'Sami') => as(uid,
    `insert into public.restaurant_driver_payouts(id, driver_name, amount_usd, expense_id) values ($1,$2,$3,$4) returning user_id, driver_name, created_by`,
    [uuid('0a0a'), name, amount, expId]);

  // a real sale to pay delivery orders with
  const cola = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'DP cola',3,1,50) returning id`, [OWNER])).id;
  const sale = async () => {
    const opId = w.op('dp-sale');
    await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','DP','',3,0,0,0,0,null,0,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null,null,'cash')`,
      [opId, JSON.stringify([{ product_id: cola, product_name: 'DP cola', quantity: 1, unit_price: 3, amount_usd: 3, amount_original: 3, cost_price: 1 }]), sh]);
    return opId;
  };
  const delivery = async () => (await as(CASH, `insert into public.restaurant_orders(order_type, customer_name, driver_name) values ('delivery','Ali','Sami') returning id`))[0].id;
  const pay = (uid, id, opId, mode, usd) => as(uid,
    `update public.restaurant_orders set sale_operation_id=$2, status='paid', driver_pay_mode=$3, driver_pay_usd=$4 where id=$1 returning status, driver_pay_mode, driver_pay_usd::float8 usd`,
    [id, opId, mode, usd]);

  // driver pay only on delivery orders, consistent values
  const tbl = (await as(OWNER, `insert into public.restaurant_tables(name) values ('DP1') returning id`))[0].id;
  const tOrder = (await as(CASH, `insert into public.restaurant_orders(order_type, table_id) values ('table',$1) returning id`, [tbl]))[0].id;
  truthy('DRV a table order cannot carry driver pay', await err(as(CASH, `update public.restaurant_orders set driver_pay_mode='now', driver_pay_usd=2 where id=$1`, [tOrder])));
  const takeaway = (await as(CASH, `insert into public.restaurant_orders(order_type) values ('takeaway') returning id`))[0].id;
  truthy('DRV a takeaway order cannot carry driver pay', await err(as(CASH, `update public.restaurant_orders set driver_pay_mode='store', driver_pay_usd=0 where id=$1`, [takeaway])));
  const d1 = await delivery();
  truthy('DRV store mode with an amount is refused (the fee stays store revenue)', await err(as(CASH, `update public.restaurant_orders set driver_pay_mode='store', driver_pay_usd=2 where id=$1`, [d1])));
  truthy('DRV a negative driver pay is refused', await err(as(CASH, `update public.restaurant_orders set driver_pay_mode='now', driver_pay_usd=-1 where id=$1`, [d1])));
  truthy('DRV a mode without an amount is refused', await err(as(CASH, `update public.restaurant_orders set driver_pay_mode='weekly' where id=$1`, [d1])));
  truthy('DRV an unknown mode is refused', await err(as(CASH, `update public.restaurant_orders set driver_pay_mode='monthly', driver_pay_usd=1 where id=$1`, [d1])));

  // set together with 'paid' (the order guard freezes a paid order), then fixed
  const p1 = (await pay(CASH, d1, await sale(), 'weekly', 2.5))[0];
  check('DRV the cashier pays a delivery with weekly driver pay 2.5', `${p1.status}|${p1.driver_pay_mode}|${p1.usd}`, 'paid|weekly|2.5');
  truthy('DRV driver pay cannot change once the order is paid', await err(as(OWNER, `update public.restaurant_orders set driver_pay_usd=0, driver_pay_mode='store' where id=$1`, [d1])));
  const d2 = await delivery();
  const p2 = (await pay(CASH, d2, await sale(), 'store', 0))[0];
  check('DRV store mode: driver owed nothing', `${p2.driver_pay_mode}|${p2.usd}`, 'store|0');

  // setting driver pay moves no money
  const txBefore = (await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [sh])).c;
  const expBefore = (await w.one(`select count(*)::int c from public.expenses where user_id=$1`, [OWNER])).c;
  const d3 = await delivery();
  await as(CASH, `update public.restaurant_orders set driver_pay_mode='now', driver_pay_usd=1.25 where id=$1`, [d3]);
  check('DRV driver pay on an order writes no expense and no drawer movement',
    `${(await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [sh])).c}|${(await w.one(`select count(*)::int c from public.expenses where user_id=$1`, [OWNER])).c}`,
    `${txBefore}|${expBefore}`);

  // payouts: owner only, a matching expense of the same store, once, never edited or deleted
  const e1 = await expense(2.5);
  check('DRV the expense id is the operation id', (await w.one(`select count(*)::int c from public.expenses where id=$1`, [e1])).c, 1);
  truthy('DRV a cashier cannot record a driver payout', await err(payout(CASH, e1, 2.5)));
  truthy('DRV a payout without an expense is refused', await err(payout(OWNER, uuid('0b0b'), 2.5)));
  truthy('DRV a payout with a different amount than its expense is refused', await err(payout(OWNER, e1, 2.4)));
  const txAtPayout = (await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [sh])).c;
  const po = (await payout(OWNER, e1, 2.5, '  Sami '))[0];
  check('DRV the owner records the payout (store, trimmed name, who)', `${po.user_id}|${po.driver_name}|${po.created_by}`, `${OWNER}|Sami|${OWNER}`);
  check('DRV the payout row itself moves no money (only its expense did)',
    (await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [sh])).c, txAtPayout);
  truthy('DRV the same expense cannot pay twice', await err(payout(OWNER, e1, 2.5)));
  const e2 = await expense(4);
  await w.one(`select public.delete_expense_atomic($1,'undo',$2)`, [e2, sh]);
  truthy('DRV a reversed expense cannot back a payout', await err(payout(OWNER, e2, 4)));
  const foreignExp = uuid('0c0c');
  await w.q(`insert into public.expenses(id, user_id, expense_type, amount) values ($1,$2,'driver',3)`, [foreignExp, OTHER]);
  truthy('DRV another store\'s expense cannot back a payout here', await err(payout(OWNER, foreignExp, 3)));
  truthy('DRV another store cannot back a payout with this store\'s expense', await err(payout(OTHER, (await expense(1)), 1)));
  truthy('DRV a payout amount cannot be edited', await err(as(OWNER, `update public.restaurant_driver_payouts set amount_usd=1 where expense_id=$1`, [e1])));
  truthy('DRV a payout cannot be deleted by the app', await err(as(OWNER, `delete from public.restaurant_driver_payouts where expense_id=$1`, [e1])));
  check('DRV the waiter reads the store payouts', (await as(CASH, `select count(*)::int c from public.restaurant_driver_payouts`))[0].c, 1);
  check('DRV another store reads none', (await as(OTHER, `select count(*)::int c from public.restaurant_driver_payouts`))[0].c, 0);

  // owed per driver (the app's formula on the server rows): paid now/weekly orders - payouts of non-reversed expenses
  const owed = await w.one(`select
      coalesce((select sum(driver_pay_usd) from public.restaurant_orders where user_id=$1 and driver_name='Sami' and status='paid' and driver_pay_mode in ('now','weekly')),0)::float8
    - coalesce((select sum(p.amount_usd) from public.restaurant_driver_payouts p join public.expenses e on e.id=p.expense_id
                 where p.user_id=$1 and p.driver_name='Sami' and not e.is_reversed),0)::float8 o`, [OWNER]);
  check('DRV Sami is owed 2.5 - 2.5 = 0', owed.o, 0);

  // security, realtime
  const g = await w.one(`select has_function_privilege('authenticated','public.restaurant_driver_payouts_guard()','EXECUTE') a`);
  check('DRV the guard is not callable by the app', g.a, false);
  check('DRV payouts are in realtime', (await w.one(`select count(*)::int c from pg_publication_tables where pubname='supabase_realtime' and tablename='restaurant_driver_payouts'`)).c, 1);

  // a store reset clears payouts (and orders)
  await w.q(`select public.reset_user_store_data('DP reset test') r`);
  check('DRV store reset clears payouts', (await w.one(`select count(*)::int c from public.restaurant_driver_payouts where user_id=$1`, [OWNER])).c, 0);

  // red proof: without the guard a payout with no expense goes through
  await w.db.exec('alter table public.restaurant_driver_payouts disable trigger restaurant_driver_payouts_guard');
  check('DRV red proof: without the guard a payout with no expense is accepted', await err(as(OWNER,
    `insert into public.restaurant_driver_payouts(id, user_id, driver_name, amount_usd, expense_id) values ($1,$2,'X',9,$3)`, [uuid('0d0d'), OWNER, uuid('0d0d')])), null);
  await w.db.exec('alter table public.restaurant_driver_payouts enable trigger restaurant_driver_payouts_guard');
  truthy('DRV with the guard back it is refused again', await err(payout(OWNER, uuid('0d0d'), 9)));

  // rollback and re-apply
  const resetMd5 = async () => (await w.one(`select md5(prosrc) m from pg_proc where proname='reset_user_store_data' and pronargs=0`)).m;
  const patched = await resetMd5();
  await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/ROLLBACK_20261211000000_restaurant_driver_pay.sql', import.meta.url), 'utf8'));
  const gone = await w.one(`select to_regclass('public.restaurant_driver_payouts') is null a, to_regprocedure('public.restaurant_driver_payouts_guard()') is null b,
      (select count(*) from information_schema.columns where table_name='restaurant_orders' and column_name like 'driver_pay%')::int c`);
  check('DRV rollback drops the payouts table, guard and order columns', `${gone.a}|${gone.b}|${gone.c}`, 'true|true|0');
  check('DRV rollback restores the reset function (live md5 before = 8bf8e26c…)', await resetMd5(), '8bf8e26ce5d8f27feded5ef2098596d8');
  await w.db.exec(fs.readFileSync(new URL('../../migrations/20261211000000_restaurant_driver_pay.sql', import.meta.url), 'utf8'));
  check('DRV re-applying gives the same patched reset body', await resetMd5(), patched);
  check('DRV the patched body differs from the old one', patched !== '8bf8e26ce5d8f27feded5ef2098596d8', true);
}
