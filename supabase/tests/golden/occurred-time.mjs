// W-19 (owner 2026-12-09, migration 20261209010000): every operation the app may upload late keeps the time it was MADE.
// Each queued RPC takes `_occurred_at`; every row it writes in the ledger tables and its server profit event carry that time.
// Clamp (same as D-51): never later than now, never before the drawer shift opened, a closed period (its own timezone) takes
// the posting time, NULL = now (online calls, older app versions). Sales/maintenance (_sale_at) hold the same time.
import { OWNER } from './world.mjs';

const STAMPED = ['shift_transactions', 'debt_payments', 'expenses', 'debts', 'debt_writeoffs', 'customer_credit_ledger', 'activity_log',
  'profit_records', 'purchase_invoices', 'supplier_ledger_entries', 'product_serial_events', 'stock_movements', 'invoice_accounting_events'];
const TIME_COLS = ['created_at', 'recorded_at', 'written_off_at', 'posted_at'];

export async function runOccurredTime(k, newWorldFn) {
  const { check, truthy } = k;
  const w = await newWorldFn();
  const Y = `(now() - interval '1 day')`;   // made yesterday, synced now
  const SALE = `(now() - interval '2 days')`;
  const cols = {};
  for (const t of STAMPED) {
    cols[t] = (await w.q(`select column_name c from information_schema.columns where table_schema='public' and table_name=$1 and column_name = any($2)`, [t, TIME_COLS])).map((r) => r.c);
  }
  const snap = async () => {
    const s = {};
    for (const t of STAMPED) s[t] = new Set((await w.q(`select id::text id from public.${t}`)).map((r) => r.id));
    return s;
  };
  // Every row the call wrote in a stamped table, with the age (days) of each of its time columns.
  const run = async (label, sql, params = []) => {
    const before = await snap();
    const err = await w.fails(w.q(sql, params));
    if (err) { truthy(`OCC ${label} runs`, false, err); return []; }
    const ages = [];
    for (const t of STAMPED) {
      if (!cols[t].length) continue;
      const rows = await w.q(`select id::text id, ${cols[t].map((c) => `extract(epoch from (now() - ${c}))/86400 as ${c}`).join(', ')} from public.${t}`);
      for (const r of rows) if (!before[t].has(r.id)) for (const c of cols[t]) if (r[c] !== null) ages.push({ t, c, age: Number(r[c]) });
    }
    return ages;
  };
  const allAt = (label, ages, days) => {
    const bad = ages.filter((a) => Math.abs(a.age - days) > 0.001);
    truthy(`OCC ${label}: ${ages.length} row time(s), all ${days} day(s) old`, ages.length > 0 && bad.length === 0,
      bad.map((b) => `${b.t}.${b.c}=${b.age.toFixed(4)}`).join(', ') || 'no rows written');
  };
  const uuid = () => crypto.randomUUID();

  // World: a shift opened 20 days ago, a product, a customer, a supplier, a partner with capital.
  const sh = await w.newShift(1000);
  await w.q(`update public.cash_shifts set opened_at = now() - interval '20 days' where id=$1`, [sh]);
  const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'OCC',10,6,100) returning id`, [OWNER])).id;
  const cust = (await w.one(`insert into public.customers(user_id,name,phone) values ($1,'OCC customer','0500000099') returning id`, [OWNER])).id;
  const sup = (await w.one(`insert into public.suppliers(user_id,name,created_by) values ($1,'OCC supplier',$1) returning id`, [OWNER])).id;
  const partner = (await w.one(`insert into public.partners(user_id,name,share_percentage,access_all,current_balance,current_capital,initial_capital) values ($1,'OCC P',100,true,100,50,50) returning id`, [OWNER])).id;
  const items = (q) => JSON.stringify([{ product_id: prod, product_name: 'OCC', quantity: q, unit_price: 10, amount_usd: 10 * q, amount_original: 10 * q, cost_price: 6 }]);
  const sale = (op, q, pay = 'cash', at = SALE) => w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,$2,'OCC customer','',$3,0,0,0,0,$3,$4,'USD',null::uuid,$5::jsonb,0,1,'exclusive',$6::uuid,null,${at})`,
    [op, pay, 10 * q, 4 * q, items(q), sh]);

  // 1. Sales and maintenance (already kept the invoice time; now every linked row and the profit event too).
  const saleAges = await run('sale made 2 days ago', `select * from public.process_pos_sale_with_drawer_atomic($1,'cash','OCC customer','',30,0,0,0,0,30,12,'USD',null::uuid,$2::jsonb,0,1,'exclusive',$3::uuid,null,${SALE})`, [w.op('occsale'), items(3), sh]);
  allAt('sale made 2 days ago (drawer, stock, profit event)', saleAges, 2);
  truthy('OCC the sale profit event is dated with the sale', saleAges.some((a) => a.t === 'invoice_accounting_events'));
  allAt('maintenance invoice made yesterday', await run('maintenance', `select public.process_maintenance_invoice_atomic($1,'cash','OCC customer','',10,2,'screen','USD',1,$2::uuid,null,${Y})`, [w.op('occmnt'), sh]), 1);

  // 2. Every queued RPC called with yesterday's time.
  allAt('add_expense_atomic', await run('expense', `select public.add_expense_atomic($1,'rent',5,'occ-exp',current_date - 1,null,$2,'drawer','USD',5,1,${Y})`, [w.op('occexp'), sh]), 1);
  const expId = (await w.one(`select id from public.expenses where description='occ-exp'`)).id;
  allAt('delete_expense_atomic', await run('expense reversal', `select public.delete_expense_atomic($1,'undo',$2,${Y})`, [expId, sh]), 1);
  allAt('adjust_stock_atomic', await run('stock adjust', `select public.adjust_stock_atomic($1,$2::uuid,90,null,null,'manual_adjustment',${Y})`, [w.op('occadj'), prod]), 1);
  const md = uuid();
  allAt('create_manual_debt_atomic', await run('manual debt', `select public.create_manual_debt_atomic($1::uuid,'MD-OCC','OCC customer','0999',10,null,null,true,${Y})`, [md]), 1);
  const debtId = (await w.one(`select id from public.debts where invoice_id='MD-OCC'`)).id;
  allAt('record_debt_payment_atomic', await run('debt payment', `select public.record_debt_payment_atomic($1,2,$2,$3,'USD',2,1,'cash',${Y})`, [debtId, w.op('occpay'), sh]), 1);
  allAt('writeoff_debt_atomic', await run('write-off', `select public.writeoff_debt_atomic($1,'bad debt',$2,${Y})`, [debtId, w.op('occwo')]), 1);
  allAt('issue_store_credit_atomic', await run('store credit issue', `select public.issue_store_credit_atomic($1::uuid,20,'occ',null,$2,${Y})`, [cust, w.op('occci')]), 1);
  const cdebt = (await w.one(`insert into public.debts(user_id, customer_id, customer_name, total_debt, total_paid, remaining_debt, status, is_cash_debt) values ($1,$2,'OCC customer',50,0,50,'due',true) returning id`, [OWNER, cust])).id;
  allAt('apply_store_credit_to_debt_atomic', await run('store credit to debt', `select public.apply_store_credit_to_debt_atomic($1::uuid,5,$2,${Y})`, [cdebt, w.op('occca')]), 1);
  allAt('payout_store_credit_atomic', await run('store credit payout', `select public.payout_store_credit_atomic($1::uuid,5,$2::uuid,$3,'USD',null,null,${Y})`, [cust, sh, w.op('occcp')]), 1);
  allAt('partner_withdrawal_atomic', await run('partner withdrawal', `select public.partner_withdrawal_atomic($1,1,'capital','n',$2,'USD',1,1,$3,${Y})`, [partner, sh, w.op('occpw')]), 1);
  const pHist = await w.one(`select extract(epoch from (now() - (h->>'date')::timestamptz))/86400 d from public.partners p, jsonb_array_elements(coalesce(p.withdrawal_history,'[]'::jsonb)) h where p.id=$1 order by (h->>'date') desc limit 1`, [partner]).catch(() => null);
  if (pHist) check('OCC partner withdrawal history date is yesterday', Number(pHist.d), 1, 0.001);
  allAt('record_shift_movement_atomic', await run('shift movement', `select public.record_shift_movement_atomic($1::uuid,$2::uuid,'deposit_capital',7,'occ-dep','t','USD',7,1,${Y})`, [uuid(), sh]), 1);

  const s1 = await sale(w.op('occs1'), 2);
  allAt('refund_invoice_partial_atomic', await run('partial refund', `select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer',${Y})`,
    [s1.invoice_number, JSON.stringify([{ product_id: prod, quantity: 1 }]), w.op('occpr'), sh]), 1);
  const s2 = await sale(w.op('occs2'), 1);
  allAt('refund_invoice_atomic', await run('full refund', `select * from public.refund_invoice_atomic($1,'online',$2,'USD',null,1,'drawer',${Y})`, [s2.invoice_number, sh]), 1);
  const rev = await w.one(`select extract(epoch from (now() - reversed_at))/86400 d from public.profit_records where invoice_id=$1 and reversed_at is not null limit 1`, [s2.invoice_id]).catch(() => null);
  if (rev) check('OCC full refund: the sale profit record is reversed yesterday', Number(rev.d), 1, 0.001);

  const inv = await w.newInvoice({ number: 'OCC-SETTLE', total: 4, paymentType: 'debt' });
  await w.newDebt({ total: 4, invoice: inv.id });
  allAt('settle_invoice_debts_atomic', await run('settle invoice debts', `select public.settle_invoice_debts_atomic('OCC-SETTLE',$1::uuid,$2::uuid,${Y})`, [sh, uuid()]), 1);

  const purchase = async (number) => {
    const id = (await w.one(`insert into public.purchase_invoices(user_id,invoice_number,supplier_name,supplier_id,invoice_date,status,payment_status,payment_method,amount_paid,paid_from,paid_shift_id,expected_items_count,expected_total_quantity,expected_grand_total,actual_items_count,actual_total_quantity,actual_grand_total)
      values($1,$2,'OCC supplier',$3,current_date,'draft','paid','cash',20,'drawer',$4,1,2,20,1,2,20) returning id`, [OWNER, number, sup, sh])).id;
    await w.q(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,sale_price,total_cost) values($1,$2,'OCC',2,10,20,20)`, [id, prod]);
    return id;
  };
  const pi1 = await purchase('OCC-PUR-1');
  allAt('finalize_purchase_invoice_atomic', await run('purchase finalize', `select public.finalize_purchase_invoice_atomic($1,${Y})`, [pi1]), 1);
  const fin = await w.one(`select extract(epoch from (now() - finalized_at))/86400 d from public.purchase_invoices where id=$1`, [pi1]).catch(() => null);
  if (fin) check('OCC purchase finalized yesterday (finalized_at)', Number(fin.d), 1, 0.001);
  const pi2 = await purchase('OCC-PUR-2');
  allAt('finalize_purchase_invoice_with_items_atomic', await run('purchase replay', `select public.finalize_purchase_invoice_with_items_atomic($1,$2::jsonb,${Y})`,
    [pi2, JSON.stringify([{ product_id: prod, product_name: 'OCC', quantity: 2, cost_price: 10, sale_price: 20 }])]), 1);
  const qp = JSON.stringify({ productName: 'OCC quick', quantity: 3, costPrice: 4, salePrice: 8, paymentMethod: 'credit', supplierId: sup });
  allAt('process_quick_purchase_atomic', await run('quick purchase', `select public.process_quick_purchase_atomic($1::uuid,$2::jsonb,${Y})`, [uuid(), qp]), 1);

  // 3. The clamp, shown on the debt payment.
  const d2 = await w.newDebt({ total: 50 });
  const pay = (at) => run('debt payment', `select public.record_debt_payment_atomic($1,1,$2,$3,'USD',1,1,'cash',${at})`, [d2, w.op('occclamp'), sh]);
  allAt('a future time is capped at now', await pay(`(now() + interval '2 days')`), 0);
  allAt('no time (online, older queues) = now', await pay('null'), 0);
  allAt('before the shift opened: the shift opening time (20 days)', await pay(`(now() - interval '30 days')`), 20);
  allAt('the 8-argument call of older app versions still works (now)', await run('debt payment old call', `select public.record_debt_payment_atomic($1,1,$2,$3,'USD',1,1,'cash')`, [d2, w.op('occold'), sh]), 0);
  const replayOp = w.op('occreplay');
  await w.q(`select public.record_debt_payment_atomic($1,1,$2,$3,'USD',1,1,'cash',${Y})`, [d2, replayOp, sh]);
  check('OCC replaying the same payment writes nothing', (await run('replay', `select public.record_debt_payment_atomic($1,1,$2,$3,'USD',1,1,'cash',${Y})`, [d2, replayOp, sh])).length, 0);
  allAt('the time never leaks to the next call (NULL right after a dated one = now)', await pay('null'), 0);
  // A closed period (10..6 days ago, UTC) and an Istanbul-closed day whose 22:00 UTC is already the next local day.
  await w.one(`select public.close_accounting_period_atomic((current_date - 12)::date, (current_date - 8)::date, 'UTC') r`);
  allAt('inside a closed period: the posting time', await pay(`(now() - interval '10 days')`), 0);
  await w.one(`select public.close_accounting_period_atomic(current_date - 5, current_date - 5, 'Europe/Istanbul') r`);
  allAt('a sale on a day closed in Istanbul (previous UTC date): the posting time',
    await run('sale tz', `select * from public.process_pos_sale_with_drawer_atomic($1,'cash','OCC customer','',10,0,0,0,0,10,4,'USD',null::uuid,$2::jsonb,0,1,'exclusive',$3::uuid,null,((current_date - 6 + time '22:00') at time zone 'UTC'))`, [w.op('occsaletz'), items(1), sh]), 0);
  const appCan = await w.one(`select has_function_privilege('authenticated','public._begin_operation_time(uuid,timestamptz,uuid,timestamptz)','execute') a, has_function_privilege('anon','public._begin_operation_time(uuid,timestamptz,uuid,timestamptz)','execute') b`);
  check('OCC anon cannot call the time helper', appCan.b, false);

  // 4. Shift close: yesterday, but never before the drawer's last movement (here: now, the clamp tests above).
  const closeAges = await run('shift close', `select public.close_cash_shift_atomic($1::uuid,null,null,'accept',null,${Y}) r`, [sh]);
  const closed = await w.one(`select extract(epoch from (now() - closed_at))/86400 d from public.cash_shifts where id=$1`, [sh]);
  check('OCC a shift close never goes before its last movement (now)', Number(closed.d), 0, 0.001);
  truthy('OCC ...and its rows carry the same time', closeAges.every((a) => Math.abs(a.age) <= 0.001), JSON.stringify(closeAges));
  const sh2 = await w.newShift(10);
  await w.q(`update public.cash_shifts set opened_at = now() - interval '3 days' where id=$1`, [sh2]);
  await w.q(`select public.close_cash_shift_atomic($1::uuid,10,null,'accept',null,${Y}) r`, [sh2]);
  check('OCC an empty shift closed offline yesterday is closed yesterday', Number((await w.one(`select extract(epoch from (now() - closed_at))/86400 d from public.cash_shifts where id=$1`, [sh2])).d), 1, 0.001);
}
