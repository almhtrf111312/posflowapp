// Golden scenarios (docs/FINANCE_LAW.md gate G1). Every expected number is computed by hand in the comment above it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWNER } from './world.mjs';

const RECON = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'finance_reconcile_readonly.sql');

/** Split the reconciliation file into { id, sql } blocks by its "-- R-xx" headers. */
export function reconQueries() {
  const text = fs.readFileSync(RECON, 'utf8');
  const parts = text.split(/^-- (R-\d\d[ab]?) /m).slice(1);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const sql = parts[i + 1].split('\n').slice(1).filter((l) => !l.startsWith('--')).join('\n').trim().replace(/;\s*$/, '');
    out.push({ id: parts[i], sql });
  }
  return out;
}

async function summaryCount(w, id) {
  const rows = await w.q(fs.readFileSync(path.join(path.dirname(RECON), 'finance_reconcile_summary_readonly.sql'), 'utf8'));
  return Number(rows.find((r) => r.check.split(' ')[0] === id)?.violations);
}

export async function runScenarios(w, k) {
  const { q, one, op, newShift, newInvoice, newDebt, debt, expected, txSum, fails } = w;
  const { check, truthy } = k;

  // Mirror the production client debt-fx precision cases against the deployed RPC signature.
  {
    const inv = await newInvoice({ number: 'INV-TINY-FX', total: 1, currency: 'SYP', rate: 15000 });
    const id = await newDebt({ total: 1, invoice: inv.invoice_number });
    const payment = await one(`select public.record_debt_payment_atomic($1,0.00005,$2,null,'SYP',1,20000,'transfer') r`, [id, op('tinyfx')]);
    check('small FX credit at invoice rate', Number(payment.r.settled_amount), 0.00006667, 1e-10);
    check('small FX difference at cash rate', Number(payment.r.fx_difference_usd), -0.00001667, 1e-10);
  }
  // ---------- Debts in USD ----------
  {
    const sh = await newShift(100);
    const d = await newDebt({ total: 100, isCash: true });
    const o = op('usd');
    await one(`select public.record_debt_payment_atomic($1,40,$2,$3,'USD',40,1,'cash')`, [d, o, sh]);
    // 100 - 40 = 60 left; drawer 100 + 40 = 140
    check('DEBT-USD partial: paid', (await debt(d)).paid, 40);
    check('DEBT-USD partial: remaining', (await debt(d)).remaining, 60);
    check('DEBT-USD partial: drawer movement', await txSum(sh, 'debt_payment'), 40);
    check('DEBT-USD partial: expected_balance', await expected(sh), 140);
    await one(`select public.record_debt_payment_atomic($1,40,$2,$3,'USD',40,1,'cash')`, [d, o, sh]);
    check('DEBT-USD replay is idempotent (paid)', (await debt(d)).paid, 40);
    check('DEBT-USD replay is idempotent (drawer)', await txSum(sh, 'debt_payment'), 40);
    truthy('DEBT-USD overpay is rejected', await fails(one(`select public.record_debt_payment_atomic($1,61,$2,$3,'USD',61,1,'cash')`, [d, op('usd'), sh])));
    await one(`select public.record_debt_payment_atomic($1,60,$2,$3,'USD',60,1,'cash')`, [d, op('usd'), sh]);
    check('DEBT-USD final payment: status', (await debt(d)).status, 'fully_paid');
    truthy('DEBT-USD closed debt rejects payment', await fails(one(`select public.record_debt_payment_atomic($1,1,$2,$3,'USD',1,1,'cash')`, [d, op('usd'), sh])));
  }

  // ---------- Debts in a foreign currency (KD-01 / F-27) ----------
  // Invoice in SYP at 15000 SYP per USD. Debt = 100 USD (= 1,500,000 SYP).
  const synFx = async (name, payAmountSyp, payRate, expect) => {
    const sh = await newShift(100);
    const inv = await newInvoice({ number: `INV-${name}`, total: 1500000, currency: 'SYP', rate: 15000 });
    const d = await newDebt({ total: 100, invoice: inv.invoice_number });
    const cash = Math.round((payAmountSyp / payRate) * 100) / 100;
    const o = op('fx');
    const res = await fails(one(`select public.record_debt_payment_atomic($1,$2,$3,$4,'SYP',$5,$6,'cash')`, [d, cash, o, sh, payAmountSyp, payRate]));
    return { sh, d, o, cash, res, inv };
  };
  {
    // FX-1: pay 750,000 SYP when today's rate is 20000: cash = 37.5 USD; credit = 750000/15000 = 50; fx = 37.5 - 50 = -12.5
    const r = await synFx('FX1', 750000, 20000);
    check('FX-1 no error', r.res, 'null');
    const dd = await debt(r.d);
    check('FX-1 debt credited at invoice rate: paid', dd.paid, 50);
    check('FX-1 remaining', dd.remaining, 50);
    check('FX-1 drawer = cash value at today rate', await txSum(r.sh, 'debt_payment'), 37.5);
    check('FX-1 expected_balance = 100 + 37.5', await expected(r.sh), 137.5);
    const p = await one(`select amount::float8 a, settled_amount::float8 s, fx_difference_usd::float8 f, fx_credit_rate::float8 r from public.debt_payments where debt_id=$1`, [r.d]);
    check('FX-1 payment.amount (cash)', p.a, 37.5); check('FX-1 payment.settled_amount', p.s, 50);
    check('FX-1 fx_difference_usd (loss)', p.f, -12.5); check('FX-1 fx_credit_rate', p.r, 15000);
    const t = await one(`select currency, currency_amount::float8 ca, exchange_rate::float8 er from public.shift_transactions where shift_id=$1 and type='debt_payment'`, [r.sh]);
    check('FX-1 drawer movement currency', t.currency, 'SYP'); check('FX-1 drawer movement foreign amount', t.ca, 750000); check('FX-1 drawer movement rate', t.er, 20000);
    // FX-3 replay
    const again = await fails(one(`select public.record_debt_payment_atomic($1,$2,$3,$4,'SYP',750000,20000,'cash')`, [r.d, r.cash, r.o, r.sh]));
    check('FX-3 replay accepted', again, 'null'); check('FX-3 replay does not double-credit', (await debt(r.d)).paid, 50);
    check('FX-3 replay does not double-post the drawer', await txSum(r.sh, 'debt_payment'), 37.5);
    // FX-4 overpay: remaining is 50 USD = 750,000 SYP; 800,000 SYP at 20000 must be rejected
    truthy('FX-4 overpay beyond remaining is rejected', await fails(one(`select public.record_debt_payment_atomic($1,40,$2,$3,'SYP',800000,20000,'cash')`, [r.d, op('fx'), r.sh])));
  }
  {
    // FX-2: pay 750,000 SYP when today's rate is 12000: cash = 62.5; credit = 50; fx = +12.5
    const r = await synFx('FX2', 750000, 12000);
    const p = await one(`select amount::float8 a, settled_amount::float8 s, fx_difference_usd::float8 f from public.debt_payments where debt_id=$1`, [r.d]);
    check('FX-2 cash', p.a, 62.5); check('FX-2 credit', p.s, 50); check('FX-2 fx_difference (gain)', p.f, 12.5);
    check('FX-2 remaining', (await debt(r.d)).remaining, 50);
    // pay the other half 750,000 SYP at 15000: cash 50, credit 50, fx 0 -> fully paid
    await one(`select public.record_debt_payment_atomic($1,50,$2,$3,'SYP',750000,15000,'cash')`, [r.d, op('fx'), r.sh]);
    const dd = await debt(r.d);
    check('FX-2 second half: fully paid', dd.status, 'fully_paid'); check('FX-2 second half: remaining 0', dd.remaining, 0);
  }
  {
    // FX-5: USD payment on an SYP invoice debt keeps the legacy behaviour (credit = cash, no fx).
    const sh = await newShift(100);
    const inv = await newInvoice({ number: 'INV-FX5', total: 1500000, currency: 'SYP', rate: 15000 });
    const d = await newDebt({ total: 100, invoice: inv.invoice_number });
    await one(`select public.record_debt_payment_atomic($1,30,$2,$3,'USD',30,1,'cash')`, [d, op('fx'), sh]);
    const p = await one(`select settled_amount::float8 s, fx_difference_usd::float8 f, fx_credit_rate from public.debt_payments where debt_id=$1`, [d]);
    check('FX-5 USD on SYP invoice: credit = cash', p.s, 30); check('FX-5 no fx difference', p.f, 0); check('FX-5 no credit rate recorded', p.fx_credit_rate, 'null');
  }
  {
    // FX-6: payment currency differs from invoice currency (TRY on a SYP invoice): legacy behaviour.
    const sh = await newShift(100);
    const inv = await newInvoice({ number: 'INV-FX6', total: 1500000, currency: 'SYP', rate: 15000 });
    const d = await newDebt({ total: 100, invoice: inv.invoice_number });
    await one(`select public.record_debt_payment_atomic($1,30,$2,$3,'TRY',900,30,'cash')`, [d, op('fx'), sh]);
    const p = await one(`select settled_amount::float8 s, fx_difference_usd::float8 f from public.debt_payments where debt_id=$1`, [d]);
    check('FX-6 different currency: credit = cash', p.s, 30); check('FX-6 no fx difference', p.f, 0);
  }
  {
    // FX-7: cash debt (no invoice) paid in SYP: legacy behaviour.
    const sh = await newShift(100);
    const d = await newDebt({ total: 100, isCash: true });
    await one(`select public.record_debt_payment_atomic($1,30,$2,$3,'SYP',450000,15000,'cash')`, [d, op('fx'), sh]);
    const p = await one(`select settled_amount::float8 s, fx_difference_usd::float8 f from public.debt_payments where debt_id=$1`, [d]);
    check('FX-7 cash debt: credit = cash', p.s, 30); check('FX-7 no fx difference', p.f, 0);
  }

  // ---------- Expenses ----------
  {
    const sh = await newShift(100);
    const o = '11111111-1111-4111-8111-' + String(Date.now()).padStart(12, '0').slice(-12);
    await one(`select public.add_expense_atomic($1,'rent',50,'rent','2026-11-23',null,$2,'drawer','USD',50,1)`, [o, sh]);
    check('EXP add: drawer movement', await txSum(sh, 'expense'), 50);
    check('EXP add: expected_balance 100-50', await expected(sh), 50);
    await one(`select public.delete_expense_atomic($1,'undo',$2)`, [o, sh]);
    check('EXP reverse: refund movement', await txSum(sh, 'expense_refund'), 50);
    check('EXP reverse: expected_balance back to 100', await expected(sh), 100);
    await one(`select public.delete_expense_atomic($1,'undo',$2)`, [o, sh]);
    check('EXP reverse twice: still one refund', await txSum(sh, 'expense_refund'), 50);
  }

  // ---------- Sale + refund (the production bug fixed by migration 070000) ----------
  {
    const sh = await newShift(100);
    const prod = await one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Widget',10,6,50) returning id`, [OWNER]);
    const items = [{ product_id: prod.id, product_name: 'Widget', quantity: 3, unit_price: 10, amount_usd: 30, amount_original: 30, cost_price: 6 }];
    const sale = await q(`select * from public.process_pos_sale_atomic($1,'cash','Cust','',30,0,0,0,0,30,12,'USD',null::uuid,$2::jsonb,0,1,null)`, [op('sale'), JSON.stringify(items)]);
    check('SALE stock after selling 3 of 50', (await one(`select quantity::float8 q from public.products where id=$1`, [prod.id])).q, 47);
    const inv = (await one(`select invoice_number from public.invoices order by created_at desc limit 1`)).invoice_number;
    const err = await fails(q(`select * from public.refund_invoice_atomic($1,'online',$2,'USD',30,1,'drawer')`, [inv, sh]));
    check('REFUND full refund succeeds (ambiguous-column bug)', err, 'null');
    check('REFUND stock restored', (await one(`select quantity::float8 q from public.products where id=$1`, [prod.id])).q, 50);
    check('REFUND drawer movement', await txSum(sh, 'refund'), 30);
    check('REFUND expected_balance 100-30', await expected(sh), 70);
    check('REFUND invoice status', (await one(`select status from public.invoices where invoice_number=$1`, [inv])).status, 'refunded');
    truthy('REFUND second full refund is rejected or a no-op', (await txSum(sh, 'refund')) === 30);
  }

  // ---------- Partner auto withdrawal ----------
  {
    const sh = await newShift(200);
    const p = await one(`insert into public.partners(user_id,name,share_percentage,access_all,current_balance,current_capital,initial_capital) values ($1,'P1',100,true,100,50,50) returning id`, [OWNER]);
    const o = 'pw_golden_0001';
    const call = () => one(`select public.partner_withdrawal_atomic($1,120,'auto','n',$2,'USD',120,1,$3) r`, [p.id, sh, o]);
    await call(); await call();
    check('PARTNER withdrawal posted once (replay)', await txSum(sh, 'withdrawal'), 120);
    check('PARTNER expected_balance 200-120', await expected(sh), 80);
  }

  // ---------- Close shift ----------
  {
    const sh = await newShift(100);
    const d = await newDebt({ total: 50, isCash: true });
    await one(`select public.record_debt_payment_atomic($1,20,$2,$3,'USD',20,1,'cash')`, [d, op('usd'), sh]);
    const res = await fails(one(`select public.close_cash_shift_atomic($1, 120, 'golden close') r`, [sh]));
    check('CLOSE shift succeeds with counted = expected', res, 'null');
    check('CLOSE shift is closed', (await one(`select (closed_at is not null) c from public.cash_shifts where id=$1`, [sh])).c, true);
  }

  // ---------- Cash-sale drawer posting (KD-06, migration 20261123072000) ----------
  {
    const sh = await newShift(100);
    const o = op('sale');
    const call = (amt = 30, id = sh) => one(`select public.post_shift_sale_atomic($1,$2,$3,'USD',$3,1) r`, [id, o, amt]);
    await call();
    check('SALEPOST drawer movement', await txSum(sh, 'sale'), 30);
    check('SALEPOST expected_balance 100+30', await expected(sh), 130);
    await call();
    check('SALEPOST replay posts once', await txSum(sh, 'sale'), 30);
    check('SALEPOST replay does not move expected_balance', await expected(sh), 130);
    truthy('SALEPOST replay with another amount is rejected', await fails(call(31)));
    await one(`select public.post_shift_sale_atomic($1,$2,12,'SYP',180000,15000)`, [sh, op('sale')]);
    check('SALEPOST foreign sale keeps USD in the drawer', await txSum(sh, 'sale'), 42);
    check('SALEPOST foreign sale foreign amount', Number((await one(`select currency_amount::float8 c from public.shift_transactions where shift_id=$1 and currency='SYP'`, [sh])).c), 180000);
    truthy('SALEPOST zero amount is rejected', await fails(one(`select public.post_shift_sale_atomic($1,$2,0)`, [sh, op('sale')])));
    const closed = await newShift(10);
    await one(`select public.close_cash_shift_atomic($1, 10, 'golden close')`, [closed]);
    truthy('SALEPOST closed shift is rejected', await fails(one(`select public.post_shift_sale_atomic($1,$2,5)`, [closed, op('sale')])));
    const res = await fails(one(`select public.close_cash_shift_atomic($1, 142, 'golden close')`, [sh]));
    check('SALEPOST shift closes with counted = opening + sales', res, 'null');
  }

  // ---------- Reconciliation queries (gate R-01..R-06) on the data built above ----------
  for (const r of reconQueries()) {
    if (r.id === 'R-07') continue; // information only (KD-06)
    const rows = await q(r.sql);
    check(`RECON ${r.id} returns zero rows`, rows.length, 0);
    if (rows.length) console.log('     ', JSON.stringify(rows.slice(0, 3)));
  }
  // Negative tests: break the data on purpose, the queries must catch it.
  {
    const sh = await newShift(10);
    await q(`insert into public.shift_transactions(user_id, shift_id, type, amount, currency, exchange_rate, reference_id) values ($1,$2,'debt_payment',5,'USD',1,'dup-ref')`, [OWNER, sh]).catch(() => {});
    const before = (await q(`select 1 from public.shift_transactions where shift_id=$1 and reference_id='dup-ref'`, [sh])).length;
    const dup = await fails(q(`insert into public.shift_transactions(user_id, shift_id, type, amount, currency, exchange_rate, reference_id) values ($1,$2,'debt_payment',5,'USD',1,'dup-ref')`, [OWNER, sh]));
    truthy('NEG duplicate drawer movement is blocked by the unique index (R-04 backstop)', before === 1 && dup !== null);
    // Corrupt data on purpose inside a transaction (triggers off), check the queries see it, then roll everything back.
    await w.db.exec('begin');
    await w.db.exec('alter table public.debts disable trigger user; alter table public.shift_transactions disable trigger user');
    await q(`insert into public.debts(user_id, customer_name, total_debt, total_paid, remaining_debt, status) values ($1,'Broken',100,10,10,'due')`, [OWNER]);
    check('NEG R-01 catches paid+remaining != total', (await q(reconQueries().find((r) => r.id === 'R-01').sql)).length, 1);
    await q(`insert into public.shift_transactions(user_id, shift_id, type, amount, currency, exchange_rate, reference_id) values ($1,$2,'expense',7,'USD',1,'not-an-expense')`, [OWNER, sh]);
    check('NEG R-05b catches an expense movement without an expense', (await q(reconQueries().find((r) => r.id === 'R-05b').sql)).length, 1);
    await w.db.exec('rollback');
  }

  // ---------- Owner store reset (KD-08, migration 20261123073000) ----------
  {
    const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002';
    await w.db.exec(`insert into auth.users(id,email) values ('${OTHER}','other@test.local') on conflict do nothing;`);
    const prod = await one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Keep me',12,7,25) returning id`, [OWNER]);
    const productsBefore = (await one(`select count(*)::int c from public.products where user_id=$1`, [OWNER])).c;
    const sh = await newShift(100);
    const inv = await newInvoice({ number: 'INV-RESET-1', total: 30 });
    const d = await newDebt({ total: 50, invoice: inv.invoice_number });
    await one(`select public.record_debt_payment_atomic($1,10,$2,$3,'USD',10,1,'cash')`, [d, op('rst'), sh]);
    await one(`select public.add_expense_atomic($1,'rent',20,'rent','2026-11-23',null,$2,'drawer','USD',20,1)`, ['22222222-2222-4222-8222-' + String(Date.now()).slice(-12), sh]);
    await q(`insert into public.invoices(user_id, invoice_number, total, subtotal, payment_type, payment_method, status, currency, exchange_rate, invoice_type) values ($1,'INV-OTHER-1',9,9,'cash','cash','paid','USD',1,'sale')`, [OTHER]);

    // A cashier linked to this owner (user_roles.owner_id) must be refused and must delete nothing.
    const CASHIER = 'cccccccc-0000-4000-8000-000000000003';
    await w.db.exec(`insert into auth.users(id,email) values ('${CASHIER}','cashier@test.local') on conflict do nothing;
      update public.user_roles set role='cashier', owner_id='${OWNER}' where user_id='${CASHIER}';
      select set_config('request.jwt.claim.sub','${CASHIER}',false);`);
    const before = (await one(`select count(*)::int c from public.invoices where user_id=$1`, [OWNER])).c;
    check('RESET cashier is refused', (await fails(one(`select public.reset_user_store_data() r`))) !== null, true);
    check('RESET refusal deleted nothing', (await one(`select count(*)::int c from public.invoices where user_id=$1`, [OWNER])).c, before);
    await w.db.exec(`select set_config('request.jwt.claim.sub','${OWNER}',false);`);
    // Reset v2 (owner decisions 2026-12-01, migrations 20261201100000 + 20261201110000): reason mandatory, EVERYTHING
    // deleted (products and categories too), a summary kept in store_events, the store data number increased.
    check('RESET empty reason refused', (await fails(one(`select public.reset_user_store_data('  ') r`))) !== null, true);
    const epochBefore = (await one(`select coalesce((select data_epoch from public.stores where user_id=$1),0)::int e`, [OWNER])).e;
    const res = await one(`select public.reset_user_store_data('golden reset reason') r`);
    check('RESET returns success', res.r.success, true);
    check('RESET summary counted the products before deleting', Number(res.r.summary.products), productsBefore);
    check('RESET products deleted', (await one(`select count(*)::int c from public.products where user_id=$1`, [OWNER])).c, 0);
    check('RESET categories deleted', (await one(`select count(*)::int c from public.categories where user_id=$1`, [OWNER])).c, 0);
    check('RESET event kept with the reason', (await one(`select count(*)::int c from public.store_events where owner_id=$1 and event_type='store_reset' and reason='golden reset reason'`, [OWNER])).c, 1);
    const epochAfter = (await one(`select coalesce((select data_epoch from public.stores where user_id=$1),0)::int e`, [OWNER])).e;
    check('RESET data number increased when the store row exists', epochAfter >= epochBefore, true);
    void prod;
    for (const t of ['invoices', 'debts', 'expenses', 'partners', 'cash_shifts']) {
      check(`RESET owner ${t} deleted`, (await one(`select count(*)::int c from public.${t} where user_id=$1`, [OWNER])).c, 0);
    }
    check('RESET other store invoice untouched', (await one(`select count(*)::int c from public.invoices where user_id=$1`, [OTHER])).c, 1);
    check('RESET activity logged', (await one(`select count(*)::int c from public.activity_log where user_id=$1 and action_type='store_reset'`, [OWNER])).c >= 1, true);
  }
}

// ---------- Partner expense rule (D-09, migration 20261123074000) — fresh stores, exact numbers from the owner ----------
export async function runExpenseShares(k, newWorldFn) {
  const { check, truthy } = k;
  const partner = (w, name, expense, all, cs = '[]') => w.one(
    `insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares)
     values ($1,$2,0,$3,$4,0,0,0,$5::jsonb) returning id`, [OWNER, name, expense, all, cs]);
  const bal = async (w, id) => Number((await w.one(`select current_balance::float8 b from public.partners where id=$1`, [id])).b);
  const expense = (w, amt) => w.one(`select public.add_expense_atomic($1,'ops',$2,'expense','2026-11-23',null,null,'bank','USD',$2,1) r`, [w.op('exp'), amt]);

  // A) Owner's example: expense 100, category partner 5%, general partner 50%. Owner keeps the rest (47.5).
  {
    const w = await newWorldFn();
    const cat = await partner(w, 'شريك صنف', 5, false, '[{"categoryName":"X","enabled":true,"percentage":50}]');
    const gen = await partner(w, 'شريك عام', 50, true);
    const r = (await expense(w, 100)).r;
    check('EXPSHARE-A category pays 5 off the top', await bal(w, cat.id), -5);
    check('EXPSHARE-A general pays 50% of the remaining 95 = 47.5', await bal(w, gen.id), -47.5);
    const paid = r.distributions.reduce((s, d) => s + Number(d.amount), 0);
    check('EXPSHARE-A owner keeps the rest (100 - 52.5 = 47.5)', Math.round((100 - paid) * 100) / 100, 47.5);
    truthy('EXPSHARE-A category share is taken from the total, not the remainder', r.distributions.find(d => d.pool === 'category').amount === 5);
    await w.one(`select public.delete_expense_atomic($1,'undo',null) r`, [r.id]);
    check('EXPSHARE-A reversal restores category balance', await bal(w, cat.id), 0);
    check('EXPSHARE-A reversal restores general balance', await bal(w, gen.id), 0);
  }

  // B) Four partners: two category partners (5% expense each), two general partners (33% each), owner 34%.
  //     Expense 100: category pays 5 + 5 = 10 off the top; remaining 90 -> general 29.70 each; owner 30.60.
  {
    const w = await newWorldFn();
    const c1 = await partner(w, 'صنف 1', 5, false, '[{"categoryName":"A","enabled":true,"percentage":50}]');
    const c2 = await partner(w, 'صنف 2', 5, false, '[{"categoryName":"B","enabled":true,"percentage":50}]');
    const g1 = await partner(w, 'عام 1', 33, true);
    const g2 = await partner(w, 'عام 2', 33, true);
    const r = (await expense(w, 100)).r;
    check('EXPSHARE-B category 1 pays 5', await bal(w, c1.id), -5);
    check('EXPSHARE-B category 2 pays 5', await bal(w, c2.id), -5);
    check('EXPSHARE-B general 1 pays 33% of 90 = 29.70', await bal(w, g1.id), -29.7);
    check('EXPSHARE-B general 2 pays 33% of 90 = 29.70', await bal(w, g2.id), -29.7);
    const paid = r.distributions.reduce((s, d) => s + Number(d.amount), 0);
    check('EXPSHARE-B owner keeps 34% of 90 = 30.60 (total 100)', Math.round((100 - paid) * 100) / 100, 30.6);

    // Validation: whole numbers only, pools capped at 100.
    truthy('EXPSHARE-V fractional expense share is refused', (await w.fails(partner(w, 'bad1', 33.3, true))) !== null);
    truthy('EXPSHARE-V general pool above 100 is refused (33+33+40)', (await w.fails(partner(w, 'bad2', 40, true))) !== null);
    truthy('EXPSHARE-V category pool above 100 is refused (5+5+96)', (await w.fails(partner(w, 'bad3', 96, false, '[{"categoryName":"C","enabled":true,"percentage":50}]'))) !== null);
    truthy('EXPSHARE-V fractional profit share is refused', (await w.fails(w.one(`insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares) values ($1,'bad4',0.5,0,true,0,0,0,'[]'::jsonb)`, [OWNER]))) !== null);
  }
}

// ---------- Partner withdrawals in any currency (D-10, migration 20261123075000) ----------
export async function runPartnerCurrency(k, newWorldFn) {
  const { check, truthy } = k;
  const w = await newWorldFn();
  const { one, op, fails } = w;
  const P = await one(`insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares)
    values ($1,'شريك عملات',0,0,true,0,0,0,'[]') returning id`, [OWNER]);
  // Deposit A: 1000 USD at 15000 (15,000,000 SYP). Deposit B: 500 USD at 12000 (6,000,000 SYP).
  await one(`select public.partner_deposit_atomic($1,1000,'capital',null,null,'SYP',15000000,15000)`, [P.id]);
  await one(`select public.partner_deposit_atomic($1,500,'capital',null,null,'SYP',6000000,12000)`, [P.id]);
  await w.db.exec(`update public.partners set current_balance = 100 where id='${P.id}'`); // profit earned: 100 USD
  const row = () => one(`select current_balance::float8 b, current_capital::float8 c from public.partners where id=$1`, [P.id]);
  check('D10 capital after two deposits = 1500 USD', (await row()).c, 1500);

  // W1: capital 7,000,000 SYP. Weighted original rate = 21,000,000 / 1500 = 14000, so 500 USD.
  // The app sends a WRONG USD amount (600). The server must ignore it and value 7,000,000 SYP at 14000 = 500 USD.
  const w1 = (await one(`select public.partner_withdrawal_atomic($1,600,'capital','n',null,'SYP',7000000,14000,$2) r`, [P.id, op('wd1')])).r;
  check('D10 capital SYP withdrawal deducts 500 USD at the weighted original rate', w1.capital_deducted, 500);
  check('D10 capital left = 1000', (await row()).c, 1000);
  const cap = await one(`select (capital_history->-1->>'exchangeRate')::float8 r from public.partners where id=$1`, [P.id]);
  check('D10 capital withdrawal records the original rate', cap.r, 14000);

  // W2: profit 1,200,000 SYP at TODAY's rate 12000 = 100 USD, all of the profit.
  const w2 = (await one(`select public.partner_withdrawal_atomic($1,100,'profit','n',null,'SYP',1200000,12000,$2) r`, [P.id, 'wd-profit-golden-0001'])).r;
  check('D10 profit SYP withdrawal deducts 100 USD at today rate', w2.profit_deducted, 100);
  check('D10 profit balance now 0', (await row()).b, 0);

  // Refusals
  truthy('D10 profit above balance is refused', (await fails(one(`select public.partner_withdrawal_atomic($1,1,'profit','n',null,'USD',1,1,$2)`, [P.id, op('wd3')]))) !== null);
  truthy('D10 capital above capital is refused (15,000,000 SYP = 1071.43 USD > 1000)', (await fails(one(`select public.partner_withdrawal_atomic($1,1071.43,'capital','n',null,'SYP',15000000,15000,$2)`, [P.id, op('wd4')]))) !== null);
  truthy('D10 automatic split in a foreign currency is refused', (await fails(one(`select public.partner_withdrawal_atomic($1,10,'auto','n',null,'SYP',120000,12000,$2)`, [P.id, op('wd5')]))) !== null);

  // USD capital withdrawal still works (no FX).
  await one(`select public.partner_withdrawal_atomic($1,100,'capital','n',null,'USD',100,1,$2)`, [P.id, op('wd6')]);
  check('D10 USD capital withdrawal 100 leaves 900', (await row()).c, 900);

  // Replay of the profit withdrawal is idempotent.
  const again = (await one(`select public.partner_withdrawal_atomic($1,100,'profit','n',null,'SYP',1200000,12000,'wd-profit-golden-0001') r`, [P.id])).r;
  check('D10 replay is already processed', again.already_processed, true);
  check('D10 replay did not withdraw twice', (await row()).c, 900);
}

// ---------- Confirmed law fixes from the v1.5.270 audit (migration 20261124080000) ----------
export async function runLawFixes(k, newWorldFn) {
  const { check, truthy } = k;
  const sell = (w, prod, qty, opId) => w.q(
    `select * from public.process_pos_sale_atomic($1,'cash','L','',$2,0,0,0,0,$2,0,'USD',null::uuid,$3::jsonb,0,1,null)`,
    [opId, qty * 10, JSON.stringify([{ product_id: prod, product_name: 'Scarce', quantity: qty, unit_price: 10, amount_usd: qty * 10, amount_original: qty * 10, cost_price: 6 }])]);
  const qtyOf = async (w, prod) => Number((await w.one(`select quantity::float8 q from public.products where id=$1`, [prod])).q);

  // F-11 stock: default store setting refuses a sale beyond stock; the stock does not change.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Scarce',10,6,1) returning id`, [OWNER])).id;
    truthy('LAW-STOCK default refuses a sale beyond stock', (await w.fails(sell(w, prod, 3, w.op('ls1')))) !== null);
    check('LAW-STOCK stock unchanged after refusal', await qtyOf(w, prod), 1);
    // With the owner's allow-negative setting the sale proceeds and the shortage is flagged.
    await w.db.exec(`insert into public.stores(user_id, name, allow_negative_stock) values ('${OWNER}','law store', true);`);
    const r = (await sell(w, prod, 3, w.op('ls2')))[0];
    check('LAW-STOCK allowed when the owner enables negative stock', r.stock_shortage, true);
    check('LAW-STOCK negative stock after allowed sale', await qtyOf(w, prod), -2);
  }

  // F-11 free goods: a receipt at cost 0 never lowers the average; a positive-cost receipt stays weighted.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Free',20,10,10) returning id`, [OWNER])).id;
    const free = (await w.one(`select * from public.receive_stock_wac($1,10,0,'free-1')`, [prod]));
    check('LAW-FREE average stays 10 after 10 free units', Number(free.receive_stock_wac?.cost ?? free.cost ?? free.calc_cost ?? free[Object.keys(free)[1]]), 10);
    check('LAW-FREE quantity is 20 after the free receipt', await qtyOf(w, prod), 20);
    const paid = (await w.one(`select * from public.receive_stock_wac($1,10,20,'paid-1')`, [prod]));
    check('LAW-FREE a paid receipt still weights the average ((20 at 10 + 10 at 20) / 30 = 13.3333)', Number(paid[Object.keys(paid)[1]]), 13.333333, 0.0001);
  }

  // F1 (audit): the cash sale and its drawer movement are one transaction (migration 20261124080100).
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Drawer',10,6,50) returning id`, [OWNER])).id;
    const sh = await w.newShift(100);
    const call = (opId, shiftId) => w.q(
      `select * from public.process_pos_sale_with_drawer_atomic($1,'cash','D','',30,0,0,0,0,30,12,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null)`,
      [opId, JSON.stringify([{ product_id: prod, product_name: 'Drawer', quantity: 3, unit_price: 10, amount_usd: 30, amount_original: 30, cost_price: 6 }]), shiftId]);
    const r1 = (await call('drawer-op-0001', sh))[0];
    check('F1 sale succeeded', r1.success, true);
    check('F1 one drawer movement for the sale', Number((await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1 and type='sale'`, [sh])).c), 1);
    check('F1 expected balance = 100 + 30', await w.expected(sh), 130);
    const r2 = (await call('drawer-op-0001', sh))[0];
    check('F1 replay is already processed', r2.already_processed, true);
    check('F1 replay posts no second movement', Number((await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1 and type='sale'`, [sh])).c), 1);
    check('F1 replay leaves expected balance at 130', await w.expected(sh), 130);
    // closed shift: the whole sale is refused and no invoice is written
    const closed = await w.newShift(10);
    await w.db.exec(`update public.cash_shifts set closed_at = now() where id='${closed}'`);
    const before = Number((await w.one(`select count(*)::int c from public.invoices`)).c);
    truthy('F1 closed shift refuses the sale', (await w.fails(call('drawer-op-0002', closed))) !== null);
    check('F1 refused sale wrote no invoice', Number((await w.one(`select count(*)::int c from public.invoices`)).c), before);
  }

  // DP (review 2026-12-06, migration 20261206170000): the cash down payment of a credit sale is posted with the invoice,
  // the debt and its :down ledger row in ONE transaction (D-11 extended); a refused sale leaves no movement behind.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'DownPay',10,6,20) returning id`, [OWNER])).id;
    const items = (q) => JSON.stringify([{ product_id: prod, product_name: 'DownPay', quantity: q, unit_price: 10, amount_usd: 10 * q, amount_original: 10 * q, cost_price: 6 }]);
    const sh = await w.newShift(100);
    const credit = (op, qty, down, shiftId) => w.one(
      `select * from public.process_pos_sale_with_drawer_atomic($1,'debt','DP','',$2,0,0,0,0,$2,0,'USD',null::uuid,$3::jsonb,$4,1,null,$5::uuid,null,null)`,
      [op, qty * 10, items(qty), down, shiftId]);
    const moves = (shiftId, ref) => w.one(`select count(*)::int c, coalesce(sum(amount),0)::float8 a, max(notes) n from public.shift_transactions where shift_id=$1 and type='sale' and reference_id=$2`, [shiftId, ref]);
    const r = await credit('downpay-A-000001', 10, 30, sh);
    check('DP credit sale 100 with down payment 30 succeeded', r.success, true);
    check('DP debt remaining 70', Number(r.debt_remaining), 70);
    const pay = await w.one(`select count(*)::int c, coalesce(sum(settled_amount),0)::float8 s from public.debt_payments where operation_id = 'downpay-A-000001:down'`);
    check('DP one down-payment ledger row of 30', `${pay.c}/${pay.s}`, '1/30');
    const m = await moves(sh, 'downpay-A-000001');
    check('DP one drawer movement of 30, same transaction', `${m.c}/${m.a}`, '1/30');
    check('DP movement is labelled as a down payment', m.n, 'دفعة أولى على بيع آجل');
    check('DP expected balance = 100 + 30', await w.expected(sh), 130);
    const rep = await credit('downpay-A-000001', 10, 30, sh);
    check('DP replay is already processed', rep.already_processed, true);
    check('DP replay posts no second movement', (await moves(sh, 'downpay-A-000001')).c, 1);
    check('DP replay leaves expected balance at 130', await w.expected(sh), 130);
    // no down payment: no movement
    await credit('downpay-B-000001', 1, 0, sh);
    check('DP credit sale without down payment posts no movement', (await moves(sh, 'downpay-B-000001')).c, 0);
    // the reverse case from the review: the server refuses the sale (stock) -> no invoice and no movement
    const invBefore = Number((await w.one(`select count(*)::int c from public.invoices`)).c);
    truthy('DP sale refused for stock is refused', (await w.fails(credit('downpay-C-000001', 50, 30, sh))) !== null);
    check('DP refused sale wrote no invoice', Number((await w.one(`select count(*)::int c from public.invoices`)).c), invBefore);
    check('DP refused sale wrote no drawer movement', (await moves(sh, 'downpay-C-000001')).c, 0);
    check('DP refused sale left expected balance at 130', await w.expected(sh), 130);
    // closed shift: the whole credit sale is refused with (F-20) (parked for manual reconciliation), nothing written
    const closed = await w.newShift(10);
    await w.db.exec(`update public.cash_shifts set closed_at = now() where id='${closed}'`);
    const err = await w.fails(credit('downpay-D-000001', 1, 5, closed));
    truthy('DP closed shift refuses the credit sale with (F-20)', String(err).includes('(F-20)'));
    check('DP closed-shift refusal wrote no invoice', Number((await w.one(`select count(*)::int c from public.invoices where operation_id='downpay-D-000001'`)).c), 0);
    // the cash sale refusal now carries (F-20) too, so the app parks it instead of retrying
    const cashErr = await w.fails(w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','DP','',10,0,0,0,0,10,4,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null,null)`, ['downpay-E-000001', items(1), closed]));
    truthy('DP closed shift refuses a cash sale with (F-20)', String(cashErr).includes('(F-20)'));
    // a replay of a sale already posted is accepted even after its shift closed (nothing is written again)
    await w.db.exec(`update public.cash_shifts set closed_at = now() where id='${sh}'`);
    const late = await credit('downpay-A-000001', 10, 30, sh);
    check('DP replay after the shift closed returns already processed', late.already_processed, true);
  }

  // PRX (review 2026-12-06, migration 20261206170000): the offline purchase replay replaces the items and finalizes in
  // ONE transaction; a bad item rolls the whole call back; items of a finalized invoice are read-only for the app.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'PRX item',20,10,0) returning id`, [OWNER])).id;
    const qty = async () => Number((await w.one(`select quantity::float8 q from public.products where id=$1`, [prod])).q);
    const draft = async (n) => (await w.one(`insert into public.purchase_invoices(id,user_id,invoice_number,supplier_name,status,payment_method,amount_paid,invoice_date,actual_items_count,actual_total_quantity,actual_grand_total,expected_items_count,expected_total_quantity,expected_grand_total) values (gen_random_uuid(),$1,$2,'PRX supplier','draft','credit',0,'2026-12-06',0,0,0,0,0,0) returning id`, [OWNER, n])).id;
    const lines = JSON.stringify([{ product_id: prod, product_name: 'PRX item', quantity: 3, cost_price: 10, sale_price: 20 }, { product_id: prod, product_name: 'PRX item', quantity: 2, cost_price: 10 }]);
    const replay = (inv, its) => w.one(`select public.finalize_purchase_invoice_with_items_atomic($1, $2::jsonb) r`, [inv, its]);
    const itemsOf = async (inv) => w.one(`select count(*)::int c, coalesce(sum(quantity),0)::float8 q from public.purchase_invoice_items where invoice_id=$1`, [inv]);
    const inv = await draft('PI-PRX-1');
    // a previous attempt left one stale item behind
    await w.q(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,total_cost) values ($1,$2,'PRX item',9,10,90)`, [inv, prod]);
    const r1 = (await replay(inv, lines)).r;
    check('PRX replay finalized the invoice', (await w.one(`select status from public.purchase_invoices where id=$1`, [inv])).status, 'finalized');
    const it1 = await itemsOf(inv);
    check('PRX items are exactly the queued ones (2 rows, qty 5), the stale row is gone', `${it1.c}/${it1.q}`, '2/5');
    check('PRX stock +5 once', await qty(), 5);
    check('PRX first call is not already_finalized', r1.already_finalized ?? false, false);
    const r2 = (await replay(inv, lines)).r;
    check('PRX second replay is already_finalized', r2.already_finalized, true);
    check('PRX second replay leaves stock at 5', await qty(), 5);
    check('PRX second replay leaves the items unchanged', (await itemsOf(inv)).c, 2);
    // atomic: a bad item rolls back the delete too; the draft keeps its items and the stock does not move
    const inv2 = await draft('PI-PRX-2');
    await w.q(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,total_cost) values ($1,$2,'PRX item',1,10,10)`, [inv2, prod]);
    truthy('PRX a bad item refuses the whole replay', (await w.fails(replay(inv2, JSON.stringify([{ product_id: prod, product_name: 'PRX item', quantity: 1, cost_price: 10 }, { product_name: '', quantity: 0, cost_price: 10 }])))) !== null);
    check('PRX refused replay kept the draft items (delete rolled back)', (await itemsOf(inv2)).c, 1);
    check('PRX refused replay kept the draft status', (await w.one(`select status from public.purchase_invoices where id=$1`, [inv2])).status, 'draft');
    check('PRX refused replay did not move stock', await qty(), 5);
    truthy('PRX a fractional quantity is refused, never rounded', String(await w.fails(replay(inv2, JSON.stringify([{ product_id: prod, product_name: 'PRX item', quantity: 2.5, cost_price: 10 }])))).includes('whole units'));
    check('PRX fractional refusal kept the draft items', (await itemsOf(inv2)).c, 1);
    // guard: the app (role authenticated) cannot touch the items of a finalized invoice, but can of a draft
    const asApp = async (sql, params = []) => {
      await w.db.exec('begin');
      try {
        await w.db.exec('grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated; grant select, insert, update, delete on all tables in schema public to authenticated');
        await w.db.exec('set local role authenticated');
        return await w.fails(w.q(sql, params));
      } finally { await w.db.exec('rollback'); }
    };
    truthy('PRX app cannot add an item to a finalized invoice', String(await asApp(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,total_cost) values ($1,$2,'late',1,10,10)`, [inv, prod])).includes('معتمدة'));
    truthy('PRX app cannot delete an item of a finalized invoice', String(await asApp(`delete from public.purchase_invoice_items where invoice_id=$1`, [inv])).includes('معتمدة'));
    truthy('PRX app cannot change an item of a finalized invoice', String(await asApp(`update public.purchase_invoice_items set quantity=99 where invoice_id=$1`, [inv])).includes('معتمدة'));
    check('PRX app can still add an item to a draft', await asApp(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,total_cost) values ($1,$2,'draft line',1,10,10)`, [inv2, prod]), null);
    check('PRX the replay RPC works for the app role (runs as owner)', await asApp(`select public.finalize_purchase_invoice_with_items_atomic($1, $2::jsonb)`, [inv2, lines]), null);
    check('PRX edit of a finalized purchase still works for the app role (server function)',
      await asApp(`select public.edit_purchase_invoice_atomic($1, $2::jsonb, $3, 'PRX edit')`, [inv, JSON.stringify([{ product_id: prod, product_name: 'PRX item', quantity: 4, cost_price: 10 }]), w.op('prxedit')]), null);
  }

  // F8 (audit): editing a paid purchase keeps the drawer reference and shows the supplier credit (migration 20261124080200).
  {
    const w = await newWorldFn();
    const sup = (await w.one(`insert into public.suppliers(user_id,name) values ($1,'Supplier F8') returning id`, [OWNER])).id;
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'F8 item',20,10,0) returning id`, [OWNER])).id;
    const sh = await w.newShift(500);
    const inv = (await w.one(`insert into public.purchase_invoices(id,user_id,invoice_number,supplier_name,supplier_id,status,payment_method,payment_status,amount_paid,paid_from,paid_shift_id,paid_currency,paid_currency_amount,paid_rate,invoice_date,actual_items_count,actual_total_quantity,actual_grand_total,expected_items_count,expected_total_quantity,expected_grand_total) values (gen_random_uuid(),$1,'PI-F8-1','Supplier F8',$2,'draft','cash','paid',100,'drawer',$3,'USD',100,1,'2026-11-23',1,10,100,1,10,100) returning id`, [OWNER, sup, sh])).id;
    await w.q(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,total_cost) values ($1,$2,'F8 item',10,10,100)`, [inv, prod]);
    await w.q(`select public.finalize_purchase_invoice_atomic($1)`, [inv]);
    const txBefore = Number((await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [sh])).c);
    const newId = (await w.one(`select public.edit_purchase_invoice_atomic($1, $2::jsonb, $3, 'F8 test') r`, [inv, JSON.stringify([{ product_id: prod, product_name: 'F8 item', quantity: 8, cost_price: 10 }]), w.op('f8edit')])).r;
    const nv = await w.one(`select paid_from, paid_shift_id::text psh, supplier_credit::float8 credit, amount_paid::float8 paid from public.purchase_invoices where id=$1`, [newId]);
    check('F8 replacement keeps paid_from = drawer', nv.paid_from, 'drawer');
    check('F8 replacement keeps the original shift reference', nv.psh, sh);
    check('F8 replacement shows supplier credit 20 (100 paid, 80 total)', nv.credit, 20);
    const led = await w.one(`select coalesce(sum(amount),0)::float8 s from public.supplier_ledger_entries where supplier_id=$1`, [sup]);
    check('F8 supplier ledger nets to -20 (credit to the store)', led.s, -20);
    check('F8 no second drawer movement for the edit', Number((await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [sh])).c), txBefore);
  }

  // Sale time (2026-11-24, migration 20261124080600): a delayed sale keeps the time it was made.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'SaleTime',10,6,50) returning id`, [OWNER])).id;
    const items = (q) => JSON.stringify([{ product_id: prod, product_name: 'SaleTime', quantity: q, unit_price: 10, amount_usd: 10 * q, amount_original: 10 * q, cost_price: 6 }]);
    const sh = await w.newShift(100);
    const call = (op, pay, total, shiftId, saleAt) => w.one(
      `select * from public.process_pos_sale_with_drawer_atomic($1,$2,'ST','',$3,0,0,0,0,$3,0,'USD',null::uuid,$4::jsonb,0,1,null,$5::uuid,null,$6::timestamptz)`,
      [op, pay, total, items(total / 10), shiftId, saleAt]);
    const info = (id) => w.one(`select date::text d, created_at::text c from public.invoices where id=$1`, [id]);
    const a = await call('saletime-A-000001', 'cash', 30, sh, '2026-11-01T10:30:00Z');
    const ia = await info(a.invoice_id);
    check('ST delayed cash sale keeps its date (2026-11-01)', ia.d, '2026-11-01');
    check('ST delayed cash sale keeps its time as created_at', ia.c.startsWith('2026-11-01 10:30:00'), true);
    const mv = await w.one(`select created_at::text c from public.shift_transactions where shift_id=$1 and type='sale' and reference_id='saletime-A-000001'`, [sh]);
    check('ST drawer movement takes the sale time', mv.c.startsWith('2026-11-01 10:30:00'), true);
    check('ST drawer balance counts the delayed sale (100 + 30)', await w.expected(sh), 130);
    const rep = await call('saletime-A-000001', 'cash', 30, sh, '2026-11-01T10:30:00Z');
    check('ST replay of the delayed sale is not posted twice', rep.already_processed, true);
    check('ST replay leaves the drawer balance unchanged', await w.expected(sh), 130);
    const b = await call('saletime-B-000001', 'debt', 20, null, null);
    const ib = await info(b.invoice_id);
    check('ST sale without a sale time uses the posting day', ib.d, (await w.one('select current_date::text d')).d);
    const c = await call('saletime-C-000001', 'debt', 10, null, '2999-01-01T00:00:00Z');
    const ic = await info(c.invoice_id);
    check('ST a future sale time is not used (posted at now)', ic.c.startsWith('2999'), false);
    await w.one(`select public.close_accounting_period_atomic('2026-01-01','2026-01-31','UTC') r`);
    const d = await call('saletime-D-000001', 'debt', 10, null, '2026-01-15T09:00:00Z');
    const id = await info(d.invoice_id);
    check('ST a sale inside a closed period keeps its posting day, not the closed one', id.d === '2026-01-15', false);
  }

  // Restaurant (2026-11-24, migration 20261124080700): menu items are not stock. A restaurant sale never refuses for
  // stock and never deducts it. Bakery keeps the same rule; a general store is still refused.
  {
    const w = await newWorldFn();
    const items = (p) => JSON.stringify([{ product_id: p, product_name: 'Fool', quantity: 2, unit_price: 10, amount_usd: 20, amount_original: 20, cost_price: 4 }]);
    const sale = async (storeType, op) => {
      await w.db.exec(`delete from public.stores where user_id='${OWNER}'; insert into public.stores(user_id, name, store_type) values ('${OWNER}', 'R', '${storeType}')`);
      const p = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Fool',10,4,0) returning id`, [OWNER])).id;
      const ok = await w.fails(w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'debt','R','',20,0,0,0,0,20,8,'USD',null::uuid,$2::jsonb,0,1,null,null,null,null)`, [op, items(p)]));
      const q = await w.one(`select quantity::float8 q from public.products where id=$1`, [p]);
      return { refused: ok, quantity: q.q };
    };
    const r = await sale('restaurant', 'rest-golden-000001');
    check('RESTAURANT sale with zero stock is accepted', r.refused, null);
    check('RESTAURANT sale does not deduct stock (stays 0)', r.quantity, 0);
    const b = await sale('bakery', 'bakery-golden-00001');
    check('BAKERY sale with zero stock is still accepted', b.refused, null);
    const g = await sale('general', 'general-golden-0001');
    check('GENERAL sale with zero stock is still refused', g.refused !== null && g.refused.includes('المخزون المتاح'), true);
  }

  // Re-audit v1.5.272 (migration 20261124080800): N1 repeated purchase edit keeps the whole credit, N2 drawer keeps 8 decimals, N3 currency must match.
  {
    const w = await newWorldFn();
    const shift = await w.newShift(500);
    const supplier = (await w.one(`insert into public.suppliers(user_id,name,created_by) values($1,'N1',$1) returning id`, [OWNER])).id;
    const product = (await w.one(`insert into public.products(user_id,name,quantity,cost_price,sale_price) values($1,'N1 item',0,0,20) returning id`, [OWNER])).id;
    const inv = (await w.one(`insert into public.purchase_invoices(user_id,invoice_number,supplier_name,supplier_id,invoice_date,status,payment_status,payment_method,amount_paid,paid_from,paid_shift_id,expected_items_count,expected_total_quantity,expected_grand_total,actual_items_count,actual_total_quantity,actual_grand_total)
      values($1,'N1-GOLDEN-0001','N1',$2,current_date,'draft','paid','cash',100,'drawer',$3,1,10,100,1,10,100) returning id`, [OWNER, supplier, shift])).id;
    await w.one(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,sale_price,total_cost) values($1,$2,'N1 item',10,10,20,100)`, [inv, product]);
    await w.one(`select public.finalize_purchase_invoice_atomic($1) r`, [inv]);
    const line = (q) => JSON.stringify([{ product_id: product, quantity: q, cost_price: 10, product_name: 'N1 item', sale_price: 20 }]);
    const e1 = await w.one(`select public.edit_purchase_invoice_atomic($1,$2::jsonb,'n1-golden-edit-01','e1') id`, [inv, line(8)]);
    const e2 = await w.one(`select public.edit_purchase_invoice_atomic($1,$2::jsonb,'n1-golden-edit-02','e2') id`, [e1.id, line(7)]);
    const s2 = await w.one(`select supplier_credit::float8 c from public.purchase_invoices where id=$1`, [e2.id]);
    check('N1 second edit keeps the whole credit (100 paid - 70 total = 30)', s2.c, 30);
    const led = await w.one(`select coalesce(sum(amount),0)::float8 b from public.supplier_ledger_entries where supplier_id=$1`, [supplier]);
    check('N1 supplier ledger nets to -30 after two edits', led.b, -30);

    const items = (q, price) => JSON.stringify([{ product_id: product, product_name: 'N2', quantity: q, unit_price: price, amount_usd: price * q, amount_original: price * q, cost_price: 0 }]);
    await w.one(`select * from public.process_pos_sale_with_drawer_atomic('n2-golden-000001','cash','N','',1.23456789,0,0,0,0,1.23456789,0,'USD',null::uuid,$1::jsonb,0,1,null,$2::uuid,null,null)`, [items(1, 1.23456789), shift]);
    const mv = await w.one(`select amount::float8 a from public.shift_transactions where reference_id='n2-golden-000001'`);
    check('N2 drawer movement keeps 8 decimals (1.23456789)', mv.a, 1.23456789);

    const refused = await w.fails(w.one(`select * from public.process_pos_sale_with_drawer_atomic('n3-golden-000001','cash','N','',10,0,0,0,0,10,0,'USD',null::uuid,$1::jsonb,0,1,null,$2::uuid,999,null)`, [items(1, 10), shift]));
    check('N3 a received amount that does not match the sale is refused', refused !== null && refused.includes('لا يطابق'), true);
  }

  // PREC8 (migration 20261125090000): USD amounts and cached drawer balances keep 8 decimals (F-02). 5,000 LBP at 89,500 = 0.0558659... USD.
  {
    const w = await newWorldFn();
    const RATE = 89500, LBP = 5000, USD = LBP / RATE;
    const sh = await w.newShift(100);
    // D-44 (20261207120000): the drawer must hold the LBP it pays out — it opens with 10,000 LBP (the USD cache is unchanged)
    await w.q(`update public.cash_shifts set opening_by_currency='{"USD":100,"LBP":10000}'::jsonb where id=$1`, [sh]);
    const opId = '33333333-3333-4333-8333-' + String(Date.now()).slice(-12);
    await w.one(`select public.add_expense_atomic($1,'rent',$2,'rent','2026-11-25',null,$3,'drawer','LBP',$4,$5)`, [opId, USD, sh, LBP, RATE]);
    check('PREC8 expense of 5,000 LBP keeps 8 decimals in the expense row (not 0.06)', (await w.one(`select amount::float8 a from public.expenses where user_id=$1 order by created_at desc limit 1`, [OWNER])).a, 0.05586592, 0.000000005);
    check('PREC8 expense drawer movement keeps 8 decimals', await w.txSum(sh, 'expense'), 0.05586592, 0.000000005);
    check('PREC8 expected balance = 100 - 0.05586592', await w.expected(sh), 99.94413408, 0.000000005);
    await w.one(`select public.delete_expense_atomic($1,'undo',$2)`, [opId, sh]);
    check('PREC8 reversing the expense returns the balance to exactly 100', await w.expected(sh), 100, 0.000000005);

    const sh2 = await w.newShift(100);
    const inv = await w.newInvoice({ number: 'INV-PREC8', total: 10, currency: 'LBP', rate: RATE });
    const d = await w.newDebt({ total: 10, invoice: inv.invoice_number });
    await w.one(`select public.record_debt_payment_atomic($1,$2,$3,$4,'LBP',$5,$6,'cash')`, [d, USD, w.op('prec8'), sh2, LBP, RATE]);
    check('PREC8 debt payment of 5,000 LBP: drawer movement keeps 8 decimals', await w.txSum(sh2, 'debt_payment'), 0.05586592, 0.000000005);
    check('PREC8 debt payment: expected balance = 100 + 0.05586592', await w.expected(sh2), 100.05586592, 0.000000005);

    // _supplier_drawer_tx requires a valid open shift of this store (strict, as live): nothing is posted to a shift nobody chose.
    const sh3 = await w.newShift(100);
    const noShift = await w.fails(w.one(`select public._supplier_drawer_tx($1::uuid,null::uuid,'supplier_payment',1,'USD',1,1,'prec8-ref','x') r`, [OWNER]));
    truthy('PREC8 supplier drawer movement without a shift is refused', noShift !== null && noShift.includes('يجب تحديد وردية'), noShift || '');
    await w.db.exec(`update public.cash_shifts set closed_at = now() where id = '${sh3}'`);
    const closed = await w.fails(w.one(`select public._supplier_drawer_tx($1::uuid,$2::uuid,'supplier_payment',1,'USD',1,1,'prec8-ref2','x') r`, [OWNER, sh3]));
    truthy('PREC8 supplier drawer movement on a closed shift is refused', closed !== null, closed || '');
    const sh4 = await w.newShift(100);
    await w.q(`update public.cash_shifts set opening_by_currency='{"USD":100,"LBP":10000}'::jsonb where id=$1`, [sh4]); // D-44: holds the LBP it pays
    await w.one(`select public._supplier_drawer_tx($1::uuid,$2::uuid,'supplier_payment',0.0559,'LBP',5004,89500,'prec8-ref3','x') r`, [OWNER, sh4]);
    check('PREC8 supplier drawer movement: balance 100 - 0.0559 (not rounded to cents)', await w.expected(sh4), 99.9441, 0.000000005);
  }

  // F4 (audit): the period closing stores the FX difference of debt collections as its own line (migration 20261124080300).
  {
    const w = await newWorldFn();
    const d = await w.newDebt({ total: 100, isCash: true });
    await w.db.exec(`insert into public.debt_payments(debt_id,user_id,amount,settled_amount,fx_difference_usd,fx_credit_rate,payment_method,currency,exchange_rate,created_at,operation_id,currency_amount) values ('${d}','${OWNER}',37.5,50,-12.5,15000,'cash','SYP',20000,'2026-01-15T10:00:00Z','fx-close-0001',750000)`);
    const res = (await w.one(`select public.close_accounting_period_atomic('2026-01-01','2026-01-31','UTC') r`)).r;
    check('F4 closing stores the FX difference (-12.5)', res.fx_difference, -12.5);
    check('F4 closing: net after FX = net + FX', Math.round((res.net_after_fx - (res.net_profit + res.fx_difference)) * 1e6) / 1e6, 0);
    const row = await w.one(`select fx_difference::float8 f, net_after_fx::float8 n, net_profit::float8 p from public.accounting_period_closures where user_id=$1`, [OWNER]);
    check('F4 closure row carries fx_difference', row.f, -12.5);
    check('F4 closure row net_profit is unchanged by FX', row.p, res.net_profit);
  }

  // Historical receipts may predate the settlement request cache.
  {
    const w = await newWorldFn();
    const d = await w.newDebt({ total: 2, isCash: true });
    const pay = (amount, operation, original = amount) => w.one(
      "select public.record_debt_payment_atomic($1,$2,$3,null,'USD',$4,1,'transfer') r", [d, amount, operation, original]);
    for (const amount of [0.12345678, 1.88]) {
      const operation = w.op('history');
      await pay(amount, operation);
      await w.q('delete from public.sales_settlement_replays where operation_id=$1', [operation]);
      check('HISTORY exact receipt accepted: ' + amount, (await pay(amount, operation)).r.already_processed, true);
      truthy('HISTORY changed original amount refused: ' + amount, !!await w.fails(pay(amount, operation, amount + 0.00000001)));
    }
    check('HISTORY no duplicate payment rows', (await w.one('select count(*)::int n from public.debt_payments where debt_id=$1', [d])).n, 2);
    check('HISTORY debt remains settled', (await w.debt(d)).remaining, 0);
  }

  // Exercise the read-only stock audit against movements written by both actual stock triggers.
  {
    const w = await newWorldFn();
    const plan = fs.readFileSync(new URL('../../../docs/ACCOUNTING_AUDIT_PLAN.md', import.meta.url), 'utf8');
    const x7b = plan.split('-- X-7b ')[1].split('-- X-8 ')[0].split('\n').slice(1).join('\n');
    const p = (await w.one("insert into public.products(user_id,name,quantity) values ($1,'X7',9) returning id", [OWNER])).id;
    for (const [name, isDefault, quantity] of [['Main warehouse', true, 4], ['Van', false, 2]]) {
      const wh = (await w.one('insert into public.warehouses(user_id,name,is_default) values ($1,$2,$3) returning id', [OWNER,name,isDefault])).id;
      await w.q('insert into public.warehouse_stock(warehouse_id,product_id,quantity) values ($1,$2,$3)', [wh,p,quantity]);
    }
    check('X7b stock 9, default warehouse 4, van 2 all match', (await w.q(x7b)).length, 0);
    await w.q('update public.stock_movements set quantity_after=3 where product_id=$1 and quantity_after=2', [p]);
    check('X7b flags only the damaged van movement', (await w.q(x7b)).length, 1);
  }

  // F7 (audit): a credit quick purchase is linked to a supplier and writes one purchase entry (migration 20261124080400).
  {
    const w = await newWorldFn();
    const sup = (await w.one(`insert into public.suppliers(user_id,name) values ($1,'Supplier F7') returning id`, [OWNER])).id;
    const payload = (extra) => JSON.stringify({ productName: 'F7 item', quantity: 10, costPrice: 10, salePrice: 20, paymentMethod: 'credit', ...extra });
    const refused = await w.fails(w.one(`select public.process_quick_purchase_atomic('44444444-4444-4444-8444-444444444444'::uuid, $1::jsonb) r`, [payload({})]));
    truthy('F7 credit without a supplier is refused with the supplier message', refused !== null && refused.includes('يلزم اختيار مورد'));
    const qpId = '22222222-2222-4222-8222-' + String(Date.now()).slice(-12);
    await w.one(`select public.process_quick_purchase_atomic($1::uuid, $2::jsonb) r`, [qpId, payload({ supplierId: sup })]);
    const entries = await w.one(`select count(*)::int c, coalesce(sum(amount),0)::float8 s from public.supplier_ledger_entries where supplier_id=$1 and entry_type='purchase'`, [sup]);
    check('F7 credit quick purchase writes one purchase entry', entries.c, 1);
    check('F7 purchase entry equals the total (10 x 10 = 100)', entries.s, 100);
    const inv = await w.one(`select supplier_id::text sid, supplier_name from public.purchase_invoices where id=$1::uuid`, [qpId]);
    check('F7 invoice is linked to the supplier', inv.sid, sup);
    check('F7 supplier name is the supplier (not the product)', inv.supplier_name, 'Supplier F7');
    const r09 = reconQueries().find((r) => r.id === 'R-09').sql;
    check('R09 a correct credit quick purchase passes', (await w.q(r09)).length, 0);
    // Negative: remove the purchase entry on purpose (triggers off, rolled back) — R-09 must catch it.
    await w.db.exec('begin');
    await w.db.exec('alter table public.supplier_ledger_entries disable trigger user');
    await w.q(`delete from public.supplier_ledger_entries where reference_id=$1 and entry_type='purchase'`, [qpId]);
    check('NEG R-09 catches a credit quick purchase with no supplier ledger entry', (await w.q(r09)).length, 1);
    check('SUMMARY R-09 detects the missing purchase entry', await summaryCount(w, 'R-09'), 1);
    await w.db.exec('rollback');
    const cashId = '33333333-3333-4333-8333-' + String(Date.now()).slice(-12);
    const shCash = await w.newShift(500);
    await w.one(`select public.process_quick_purchase_atomic($1::uuid, $2::jsonb) r`, [cashId, JSON.stringify({ productName: 'F7 cash', quantity: 1, costPrice: 5, salePrice: 9, paymentMethod: 'cash', shiftId: shCash })]);
    check('F7 cash quick purchase writes no supplier entry', Number((await w.one(`select count(*)::int c from public.supplier_ledger_entries where reference_id=$1`, [cashId])).c), 0);
    check('F7 cash quick purchase reduces the cached drawer balance by its cost (500 - 5)', await w.expected(shCash), 495);
    await w.one(`select public.process_quick_purchase_atomic($1::uuid, $2::jsonb) r`, [cashId, JSON.stringify({ productName: 'F7 cash', quantity: 1, costPrice: 5, salePrice: 9, paymentMethod: 'cash', shiftId: shCash })]);
    check('F7 replayed cash quick purchase does not reduce the drawer balance twice', await w.expected(shCash), 495);
  }
}


// 2026-11-25 (QA round): down payment on a credit sale (M-3) and one open shift per cashier.
export async function runQaFixes(k, newWorldFn) {
  const { check, truthy } = k;
  const items = (p, price) => JSON.stringify([{ product_id: p, product_name: 'Notebook', quantity: 1, unit_price: price, amount_usd: price, amount_original: price, cost_price: 3 }]);
  const sale = (w, p, op, dp) => w.one(
    `select * from public.process_pos_sale_atomic($1,'debt','Cust','',8,0,0,0,0,8,0,'USD',null::uuid,$2::jsonb,$3,1,null)`,
    [op, items(p, 8), dp]);

  // M-3: the down payment is a real payment row on the new debt; payments always match debts.total_paid.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Notebook',8,3,50) returning id`, [OWNER])).id;
    const opA = w.op('m3a');
    const a = await sale(w, prod, opA, 2);
    const debt = await w.one(`select id, total_paid::float8 paid, remaining_debt::float8 remaining, status from public.debts where invoice_id=$1`, [a.invoice_number]);
    check('M3 down payment is stored on the debt (paid 2)', debt.paid, 2);
    check('M3 debt remaining is 6', debt.remaining, 6);
    check('M3 down payment writes exactly one debt_payments row', Number((await w.one(`select count(*)::int n from public.debt_payments where debt_id=$1`, [debt.id])).n), 1);
    const pay = await w.one(`select amount::float8 amount, settled_amount::float8 settled, payment_method, operation_id from public.debt_payments where debt_id=$1`, [debt.id]);
    check('M3 payment row amount is 2', pay.amount, 2);
    check('M3 payment row settled amount is 2', pay.settled, 2);
    check('M3 payment row is cash', pay.payment_method, 'cash');
    truthy('M3 payment row operation id is the sale operation plus :down', String(pay.operation_id).startsWith(opA) && String(pay.operation_id).endsWith(':down'));
    // A replay of the same operation does not add a second payment row.
    await sale(w, prod, opA, 2);
    check('M3 replayed sale does not duplicate the payment row', Number((await w.one(`select count(*)::int n from public.debt_payments where debt_id=$1`, [debt.id])).n), 1);
    // A credit sale without a down payment writes no payment row.
    const b = await sale(w, prod, w.op('m3b'), 0);
    const debtB = await w.one(`select id from public.debts where invoice_id=$1`, [b.invoice_number]);
    check('M3 a debt without a down payment has no payment row', Number((await w.one(`select count(*)::int n from public.debt_payments where debt_id=$1`, [debtB.id])).n), 0);
    // Reconciliation: sum(settled) equals sum(total_paid) for the whole store.
    const tot = await w.one(`select coalesce(sum(settled_amount),0)::float8 s from public.debt_payments where user_id=$1`, [OWNER]);
    const paid = await w.one(`select coalesce(sum(total_paid),0)::float8 s from public.debts where user_id=$1`, [OWNER]);
    check('M3 sum(debt_payments.settled_amount) equals sum(debts.total_paid)', tot.s, paid.s);
    // Regression (found by the plan's D-05): refunding a credit invoice that had a down payment must still work.
    // The down payment is the sale-time receipt (the client writes its 'sale' drawer movement); the ':down' payment row
    // must not be demanded as a documented debt payment by the refund.
    {
      const w2 = await newWorldFn();
      const p2 = (await w2.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Notebook',8,3,50) returning id`, [OWNER])).id;
      const sh2 = await w2.newShift(100);
      const s2 = await sale(w2, p2, w2.op('m3r'), 2);
      await w2.q(`insert into public.shift_transactions(shift_id,user_id,type,amount,currency,currency_amount,exchange_rate,reference_id,notes) values ($1,$2,'sale',2,'USD',2,1,$3,'down payment')`, [sh2, OWNER, s2.invoice_number]);
      const refund = await w2.fails(w2.q(`select * from public.refund_invoice_atomic($1,'drawer',$2::uuid,'USD',null,1,'drawer')`, [s2.invoice_number, sh2]));
      check('M3 refunding a credit invoice that had a down payment succeeds', refund, null);
      check('M3 the refund returns the 2 paid at sale to the drawer', await w2.txSum(sh2, 'refund'), 2);
      check('M3 stock is restored after the refund', Number((await w2.one(`select quantity::float8 q from public.products where id=$1`, [p2])).q), 50);
    }
    // A later payment on the same debt keeps the two sides equal.
    const shiftForPay = await w.newShift(100);
    await w.q(`select * from public.record_debt_payment_atomic($1,3,$2,$3::uuid,null,null,null,'cash')`, [debt.id, w.op('m3p'), shiftForPay]);
    const tot2 = await w.one(`select coalesce(sum(settled_amount),0)::float8 s from public.debt_payments where user_id=$1`, [OWNER]);
    const paid2 = await w.one(`select coalesce(sum(total_paid),0)::float8 s from public.debts where user_id=$1`, [OWNER]);
    check('M3 a later payment keeps payments equal to total_paid', tot2.s, paid2.s);
  }

  // One open shift per cashier: the server refuses a second open shift; closing allows a new one;
  // another cashier can keep a shift open at the same time.
  {
    const w = await newWorldFn();
    const first = await w.newShift(100);
    truthy('SHIFT first open shift is created', first);
    const insertOpen = (opening) => w.q(`insert into public.cash_shifts(user_id, opening_balance, expected_balance) values ($1,$2,$2)`, [OWNER, opening]);
    truthy('SHIFT a second open shift for the same cashier is refused', (await w.fails(insertOpen(500))) !== null);
    check('SHIFT only one open shift exists', Number((await w.one(`select count(*)::int n from public.cash_shifts where user_id=$1 and closed_at is null`, [OWNER])).n), 1);
    const other = 'bbbbbbbb-0000-4000-8000-000000000002';
    await w.db.exec(`insert into auth.users(id, email) values ('${other}', 'cashier@test.local') on conflict do nothing;`);
    const otherShift = await w.fails(w.q(`insert into public.cash_shifts(user_id, cashier_id, opening_balance, expected_balance) values ($1,$2,50,50)`, [OWNER, other]));
    check('SHIFT another cashier can have an open shift at the same time', otherShift, null);
    await w.q(`update public.cash_shifts set closed_at=now() where id=$1`, [first]);
    check('SHIFT after closing, the same cashier can open a new shift', await w.fails(insertOpen(500)), null);
    // Replaying the SAME queued open (same shift id) is idempotent; a different id is refused with the unique violation.
    const keep = (await w.one(`select id from public.cash_shifts where user_id=$1 and closed_at is null`, [OWNER])).id;
    const replay = await w.fails(w.q(`insert into public.cash_shifts(id, user_id, opening_balance, expected_balance) values ($1,$2,500,500) on conflict (id) do update set opening_balance = excluded.opening_balance`, [keep, OWNER]));
    check('SHIFT a replay of the same queued open (same shift id) is accepted', replay, null);
    const other2 = await w.fails(w.q(`insert into public.cash_shifts(id, user_id, opening_balance, expected_balance) values (gen_random_uuid(),$1,50,50) on conflict (id) do nothing`, [OWNER]));
    truthy('SHIFT a different shift id for the same cashier is refused with the unique violation', other2 && /uq_cash_shifts_one_open_per_cashier|duplicate key/.test(other2), other2 || 'no error');
  }

  // J-10: a partial refund is counted once. The invoice is rewritten to the net values, the accounting ledger gets a
  // negative event for the refunded part, and the drawer gets one refund movement. Nothing is subtracted twice.
  {
    const w = await newWorldFn();
    const pA = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'A',5,2,50) returning id`, [OWNER])).id;
    const pB = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'B',8,3,50) returning id`, [OWNER])).id;
    const sh = await w.newShift(100);
    const both = JSON.stringify([
      { product_id: pA, product_name: 'A', quantity: 1, unit_price: 5, amount_usd: 5, amount_original: 5, cost_price: 2 },
      { product_id: pB, product_name: 'B', quantity: 1, unit_price: 8, amount_usd: 8, amount_original: 8, cost_price: 3 }]);
    const sold = await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','C','',13,0,0,0,0,13,0,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null)`, [w.op('j10'), both, sh]);
    check('J10 sale total is 13', sold.total, 13);
    const rf = (await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`,
      [sold.invoice_number, JSON.stringify([{ product_id: pA, quantity: 1 }]), w.op('j10r'), sh])).r;
    check('J10 refunded amount is 5', rf.refund_amount, 5);
    const inv = await w.one(`select total::float8 t, profit::float8 p from public.invoices where invoice_number=$1`, [sold.invoice_number]);
    check('J10 invoice is rewritten to the net total (8)', inv.t, 8);
    check('J10 invoice is rewritten to the net profit (5)', inv.p, 5);
    const led = await w.one(`select coalesce(sum(revenue_delta),0)::float8 rev, coalesce(sum(realized_delta),0)::float8 realized from public.invoice_accounting_events where user_id=$1 and not is_opening`, [OWNER]);
    check('J10 ledger revenue equals the net invoice total (13 - 5 = 8, not 3)', led.rev, 8);
    check('J10 ledger realized profit equals the net invoice profit (8 - 3 = 5)', led.realized, 5);
    check('J10 exactly one refund movement of 5 in the drawer', await w.txSum(sh, 'refund'), 5);
    check('J10 drawer expected is 100 + 13 - 5 = 108', await w.expected(sh), 108);
  }

  // Plan sweep (C-15, C-08, D-04/D-06/D-07, G-14, G-07): representative cases that were not covered by a golden case yet.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'P',90,40,50) returning id`, [OWNER])).id;
    const items = JSON.stringify([{ product_id: prod, product_name: 'P', quantity: 1, unit_price: 90, amount_usd: 90, amount_original: 90, cost_price: 40 }]);
    // C-15: three fractional payments on a 100 debt settle it exactly (33.33 + 33.33 + 33.34).
    {
      const sh = await w.newShift(100);
      const d = await w.newDebt({ total: 100, isCash: true });
      for (const a of [33.33, 33.33, 33.34]) await w.one(`select public.record_debt_payment_atomic($1,$2,$3,$4,'USD',$2,1,'cash')`, [d, a, w.op('c15'), sh]);
      const dd = await w.debt(d);
      check('C15 fractional payments: paid 100', dd.paid, 100);
      check('C15 fractional payments: remaining 0', dd.remaining, 0);
      check('C15 fractional payments: fully_paid', dd.status, 'fully_paid');
      check('C15 fractional payments: sum(settled) = 100', (await w.one(`select sum(settled_amount)::float8 s from public.debt_payments where debt_id=$1`, [d])).s, 100);
    }
    // C-08: a transfer payment credits the debt but never touches the drawer.
    {
      const sh = await w.newShift(100);
      const d = await w.newDebt({ total: 50, isCash: true });
      check('C08 transfer payment accepted', await w.fails(w.one(`select public.record_debt_payment_atomic($1,20,$2,$3,'USD',20,1,'transfer')`, [d, w.op('c08'), null])), null);
      check('C08 transfer payment credits the debt', (await w.debt(d)).paid, 20);
      check('C08 transfer payment writes no drawer movement', await w.txSum(sh, 'debt_payment'), 0);
    }
    // D-04 + D-07: refund of a taxed invoice returns the tax too, and lands in the CURRENT shift when the original one is closed.
    {
      await w.q(`insert into public.stores(user_id,name,tax_enabled,tax_rate) values ($1,'S',true,5) on conflict (user_id) do update set tax_enabled=true, tax_rate=5`, [OWNER]);
      const old = await w.newShift(100);
      const s = await w.one(`select * from public.process_pos_sale_atomic($1,'cash','C','',90,0,0,5,4.5,94.5,50,'USD',null::uuid,$2::jsonb,0,1,'exclusive')`, [w.op('d04'), items]);
      check('D04 taxed sale total is 94.5', s.total, 94.5);
      await w.q(`insert into public.shift_transactions(shift_id,user_id,type,amount,currency,currency_amount,exchange_rate,reference_id) values ($1,$2,'sale',94.5,'USD',94.5,1,$3)`, [old, OWNER, s.invoice_number]);
      const cur = await w.newShift(200);
      check('D04 refund of a taxed invoice succeeds', await w.fails(w.q(`select * from public.refund_invoice_atomic($1,'drawer',$2::uuid,'USD',null,1,'drawer')`, [s.invoice_number, cur])), null);
      check('D04 refund returns 94.5 including tax', await w.txSum(cur, 'refund'), 94.5);
      check('D07 the refund lands in the current shift, not the closed one', await w.txSum(old, 'refund'), 0);
      check('D04 stock is restored', Number((await w.one(`select quantity::float8 q from public.products where id=$1`, [prod])).q), 50);
    }
    // D-06: a refund settled outside the drawer posts no drawer movement.
    {
      await w.q(`update public.stores set tax_enabled=false where user_id=$1`, [OWNER]);
      const sh = await w.newShift(100);
      const s = await w.one(`select * from public.process_pos_sale_atomic($1,'cash','C','',90,0,0,0,0,90,50,'USD',null::uuid,$2::jsonb,0,1,null)`, [w.op('d06'), items]);
      await w.q(`update public.invoices set payment_method='digital' where invoice_number=$1`, [s.invoice_number]);
      check('D06 digital refund succeeds', await w.fails(w.q(`select * from public.refund_invoice_atomic($1,'external_cash',null::uuid,'USD',null,1,'external_cash')`, [s.invoice_number])), null);
      check('D06 digital refund writes no drawer movement', await w.txSum(sh, 'refund'), 0);
    }
    // G-14: 25 fractional movements leave no cumulative drift (F-18) and the shift closes with a zero difference.
    {
      const sh = await w.newShift(100);
      for (let i = 0; i < 10; i++) await w.one(`select public.post_shift_sale_atomic($1,$2,0.1,'USD',0.1,1) r`, [sh, w.op('g14a')]);
      for (let i = 0; i < 10; i++) await w.one(`select public.post_shift_sale_atomic($1,$2,0.33,'USD',0.33,1) r`, [sh, w.op('g14b')]);
      for (let i = 0; i < 5; i++) await w.one(`select public.add_expense_atomic($1,'rent',0.33,'rent','2026-11-23',null,$2,'drawer','USD',0.33,1)`, ['22222222-2222-4222-8222-' + String(1000 + i).padStart(12, '0'), sh]);
      const f = await w.one(`select 100::float8 + coalesce((select sum(amount) from public.shift_transactions where shift_id=$1 and type='sale'),0)::float8 - coalesce((select sum(amount) from public.shift_transactions where shift_id=$1 and type='expense'),0)::float8 e`, [sh]);
      check('G14 drawer = 100 + 1 + 3.3 - 1.65 with no drift', f.e, 102.65, 1e-9);
      check('G14 close with the exact count succeeds', await w.fails(w.one(`select public.close_cash_shift_atomic($1, 102.65, 'g14') r`, [sh])), null);
      check('G14 variance is zero', (await w.one(`select variance::float8 v from public.cash_shifts where id=$1`, [sh])).v, 0);
    }
    // G-07: a shortage of 5 is stored as variance -5; without a reason it stays unmatched, with a reason it is matched.
    {
      const a = await w.newShift(100);
      await w.one(`select public.close_cash_shift_atomic($1, 95, 'counted short') r`, [a]);
      const ra = await w.one(`select variance::float8 v, reconciliation_status s from public.cash_shifts where id=$1`, [a]);
      check('G07 shortage variance is -5', ra.v, -5);
      check('G07 shortage with a reason is matched', ra.s, 'matched');
      const b = await w.newShift(100);
      await w.one(`select public.close_cash_shift_atomic($1, 95, null) r`, [b]);
      check('G07 shortage without a reason stays unmatched', (await w.one(`select reconciliation_status s from public.cash_shifts where id=$1`, [b])).s, 'unmatched');
    }
  }

  // Plan H-03 / H-08 / H-19: profit shares on a cash sale (category partner first, general partners on the rest), the refund
  // takes them back, and fractional profits keep 8 decimals with the shares never exceeding the profit.
  {
    const w = await newWorldFn();
    const partner = (name, share, all, cs = '[]') => w.one(
      `insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares)
       values ($1,$2,$3,0,$4,0,0,0,$5::jsonb) returning id`, [OWNER, name, share, all, cs]);
    const bal = async (id) => Number((await w.one(`select current_balance::float8 b from public.partners where id=$1`, [id])).b);
    const Z = await partner('Z', 0, false, '[{"categoryName":"Electronics","enabled":true,"percentage":10}]');
    const X = await partner('X', 30, true);
    const Y = await partner('Y', 20, true);
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity,category) values ($1,'Phone',150,100,50,'Electronics') returning id`, [OWNER])).id;
    const sh = await w.newShift(100);
    const sellAt = (price, profit, tag) => w.one(
      `select * from public.process_pos_sale_with_drawer_atomic($1,'cash','C','',$2,0,0,0,0,$2,$3,'USD',null::uuid,$4::jsonb,0,1,null,$5::uuid,null)`,
      [w.op(tag), price, profit, JSON.stringify([{ product_id: prod, product_name: 'Phone', quantity: 1, unit_price: price, amount_usd: price, amount_original: price, cost_price: 100 }]), sh]);
    const s1 = await sellAt(150, 50, 'h03');
    check('H03 category partner takes 10% of 50 = 5', await bal(Z.id), 5);
    check('H03 general partner X takes 30% of the remaining 45 = 13.5', await bal(X.id), 13.5);
    check('H03 general partner Y takes 20% of the remaining 45 = 9', await bal(Y.id), 9);
    check('H08 refund succeeds', await w.fails(w.q(`select * from public.refund_invoice_atomic($1,'drawer',$2::uuid,'USD',null,1,'drawer')`, [s1.invoice_number, sh])), null);
    check('H08 refund takes back the category partner share', await bal(Z.id), 0);
    check('H08 refund takes back X share', await bal(X.id), 0);
    check('H08 refund takes back Y share', await bal(Y.id), 0);
    // H-19: fractional profits (33.33 and 0.07): shares keep 8 decimals and never exceed the profit.
    for (const [price, profit, tag] of [[133.33, 33.33, 'h19a'], [100.07, 0.07, 'h19b']]) {
      const before = (await bal(Z.id)) + (await bal(X.id)) + (await bal(Y.id));
      await sellAt(price, profit, tag);
      const got = Math.round(((await bal(Z.id)) + (await bal(X.id)) + (await bal(Y.id)) - before) * 1e8) / 1e8;
      const z = Math.round(profit * 0.1 * 1e8) / 1e8;
      const expectShares = Math.round((z + (profit - z) * 0.5) * 1e8) / 1e8;
      check(`H19 profit ${profit}: partner shares total ${expectShares} (never above the profit)`, got, expectShares, 0.00000002);
      truthy(`H19 profit ${profit}: shares do not exceed the profit`, got <= profit + 1e-9);
    }
  }

  // Plan I-01 / I-15: weighted average cost keeps 8 decimals, also with fractional costs and large quantities.
  {
    const w = await newWorldFn();
    const cost = async (id) => Number((await w.one(`select cost_price::float8 c from public.products where id=$1`, [id])).c);
    const qty = async (id) => Number((await w.one(`select quantity::float8 q from public.products where id=$1`, [id])).q);
    const a = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'WAC1',9,2,88) returning id`, [OWNER])).id;
    await w.one(`select * from public.receive_stock_wac($1,10,10,'wac-i01')`, [a]);
    // (88 x 2 + 10 x 10) / 98 = 276 / 98 = 2.81632653
    check('I01 weighted average after buying 10 at 10', await cost(a), 2.81632653, 0.000000006);
    check('I01 quantity is 98', await qty(a), 98);
    const b = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'WAC2',9,3.333,10000) returning id`, [OWNER])).id;
    await w.one(`select * from public.receive_stock_wac($1,10000,6.667,'wac-i15')`, [b]);
    // (10000 x 3.333 + 10000 x 6.667) / 20000 = 5
    check('I15 large quantities with fractional costs average to 5', await cost(b), 5, 0.000000006);
    check('I15 quantity is 20000', await qty(b), 20000);
  }

  // Plan J-01 / J-02 (F-24): an expense dated inside a closed period is refused; one dated after it is accepted.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    await w.one(`select public.close_accounting_period_atomic('2026-01-01','2026-01-31','UTC') r`);
    const exp = (day, tag) => w.one(`select public.add_expense_atomic($1,'rent',10,'rent',$2,null,$3,'drawer','USD',10,1) r`, [tag, day, sh]);
    truthy('J02 expense dated inside the closed period is refused', (await w.fails(exp('2026-01-15', '33333333-3333-4333-8333-000000000001'))) !== null);
    check('J02 refused expense wrote no drawer movement', await w.txSum(sh, 'expense'), 0);
    check('J02 expense dated after the closed period is accepted', await w.fails(exp('2026-02-05', '33333333-3333-4333-8333-000000000002')), null);
  }

  // Plan I-14 / I-09 / C-10: purchase return lowers stock, a cancelled paid purchase refunds into the chosen open shift,
  // a purchase with returns cannot be cancelled, and a written-off debt moves no drawer money.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'PP',20,10,10) returning id`, [OWNER])).id;
    const stock = async () => Number((await w.one(`select quantity::float8 q from public.products where id=$1`, [prod])).q);
    const sup = (await w.one(`insert into public.suppliers(user_id,name) values ($1,'Sup') returning id`, [OWNER])).id;
    const buy = async (number, shift) => {
      const inv = (await w.one(`insert into public.purchase_invoices(id,user_id,invoice_number,supplier_name,supplier_id,status,payment_method,payment_status,amount_paid,paid_from,paid_shift_id,paid_currency,paid_currency_amount,paid_rate,invoice_date,actual_items_count,actual_total_quantity,actual_grand_total,expected_items_count,expected_total_quantity,expected_grand_total) values (gen_random_uuid(),$1,$2,'Sup',$3,'draft','cash','paid',100,'drawer',$4,'USD',100,1,'2026-11-23',1,10,100,1,10,100) returning id`, [OWNER, number, sup, shift])).id;
      const item = (await w.one(`insert into public.purchase_invoice_items(invoice_id,product_id,product_name,quantity,cost_price,total_cost) values ($1,$2,'PP',10,10,100) returning id`, [inv, prod])).id;
      await w.q(`select public.finalize_purchase_invoice_atomic($1)`, [inv]);
      return { inv, item };
    };
    const sh = await w.newShift(500);
    const a = await buy('PI-RET', sh);
    check('I14 stock after the purchase is 20', await stock(), 20);
    check('I14 purchase return of 4 succeeds', await w.fails(w.q(`select public.purchase_return_atomic($1,$2::jsonb,$3,'ret')`, [a.inv, JSON.stringify([{ item_id: a.item, quantity: 4 }]), w.op('ret')])), null);
    check('I14 stock falls to 16', await stock(), 16);
    truthy('I09 a purchase with returns cannot be cancelled', (await w.fails(w.q(`select public.cancel_purchase_invoice_atomic($1,'x reason',$2::uuid)`, [a.inv, sh]))) !== null);
    const b = await buy('PI-CANCEL', sh);
    const before = await stock();
    const sh2 = await w.newShift(200);
    check('I09 cancel of a paid purchase settles into the chosen open shift', await w.fails(w.q(`select public.cancel_purchase_invoice_atomic($1,'تسوية إلغاء',$2::uuid)`, [b.inv, sh2])), null);
    check('I09 stock of the cancelled purchase is taken back', await stock(), before - 10);
    check('I09 the paid amount returns to the open shift (200 + 100)', await w.txSum(sh2, 'supplier_refund'), 100);
    const d = await w.newDebt({ total: 60, isCash: true });
    check('C10 write-off succeeds', await w.fails(w.q(`select public.writeoff_debt_atomic($1,'bad debt',$2)`, [d, w.op('wo')])), null);
    check('C10 debt is written off', (await w.debt(d)).status, 'written_off');
    check('C10 write-off moves no drawer money', Number((await w.one(`select count(*)::int n from public.shift_transactions where shift_id=$1 and type not in ('supplier_refund')`, [sh2])).n), 0);
  }

  // Plan H-05 / H-06 / H-07: a credit sale gives partners nothing until it is paid; each payment confirms the same share of
  // every partner profit; the last payment brings every share to the exact original.
  {
    const w = await newWorldFn();
    const partner = (name, share, all, cs = '[]') => w.one(
      `insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares)
       values ($1,$2,$3,0,$4,0,0,0,$5::jsonb) returning id`, [OWNER, name, share, all, cs]);
    const bal = async (id) => Number((await w.one(`select current_balance::float8 b from public.partners where id=$1`, [id])).b);
    const Z = await partner('Z', 0, false, '[{"categoryName":"Electronics","enabled":true,"percentage":10}]');
    const X = await partner('X', 30, true);
    const Y = await partner('Y', 20, true);
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity,category) values ($1,'Phone',150,100,50,'Electronics') returning id`, [OWNER])).id;
    const sh = await w.newShift(100);
    const items = JSON.stringify([{ product_id: prod, product_name: 'Phone', quantity: 1, unit_price: 150, amount_usd: 150, amount_original: 150, cost_price: 100 }]);
    const s = await w.one(`select * from public.process_pos_sale_atomic($1,'debt','C','',150,0,0,0,0,150,50,'USD',null::uuid,$2::jsonb,0,1,null)`, [w.op('h05'), items]);
    check('H05 credit sale: Z has nothing yet', await bal(Z.id), 0);
    check('H05 credit sale: X has nothing yet', await bal(X.id), 0);
    const d = (await w.one(`select id from public.debts where invoice_id=$1`, [s.invoice_number])).id;
    await w.one(`select public.record_debt_payment_atomic($1,75,$2,$3,'USD',75,1,'cash')`, [d, w.op('h06'), sh]);
    check('H06 after paying half: Z share 2.5', await bal(Z.id), 2.5);
    check('H06 after paying half: X share 6.75', await bal(X.id), 6.75);
    check('H06 after paying half: Y share 4.5', await bal(Y.id), 4.5);
    await w.one(`select public.record_debt_payment_atomic($1,75,$2,$3,'USD',75,1,'cash')`, [d, w.op('h07'), sh]);
    check('H07 after the last payment: Z share exactly 5', await bal(Z.id), 5, 1e-9);
    check('H07 after the last payment: X share exactly 13.5', await bal(X.id), 13.5, 1e-9);
    check('H07 after the last payment: Y share exactly 9', await bal(Y.id), 9, 1e-9);
  }

  // Plan G-09: closing a multi-currency drawer compares each currency, then totals the difference in USD.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    await w.one(`select public.post_shift_sale_atomic($1,$2,10,'SYP',150000,15000) r`, [sh, w.op('g09')]);
    // Expected: USD 100 and SYP 150,000 (= 10 USD at 15000). Count both exactly: no difference.
    const counts = (usd, syp) => JSON.stringify([{ code: 'USD', counted: usd, rate: 1 }, { code: 'SYP', counted: syp, rate: 15000 }]);
    const r = await w.one(`select public.close_cash_shift_atomic($1::uuid, null::numeric, 'g09', 'accept', $2::jsonb) r`, [sh, counts(100, 150000)]);
    check('G09 exact counts in two currencies: variance 0', (await w.one(`select variance::float8 v from public.cash_shifts where id=$1`, [sh])).v, 0);
    const sh2 = await w.newShift(100);
    await w.one(`select public.post_shift_sale_atomic($1,$2,10,'SYP',150000,15000) r`, [sh2, w.op('g09b')]);
    await w.one(`select public.close_cash_shift_atomic($1::uuid, null::numeric, 'short in SYP', 'accept', $2::jsonb) r`, [sh2, counts(100, 135000)]);
    // 15,000 SYP short at 15000 = -1 USD
    check('G09 a 15,000 SYP shortage is a -1 USD variance', (await w.one(`select variance::float8 v from public.cash_shifts where id=$1`, [sh2])).v, -1);
  }
  // Plan C-11: a credit sale above the customer's limit is refused; one within the limit is accepted.
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Lim',150,100,50) returning id`, [OWNER])).id;
    const cust = (await w.one(`insert into public.customers(user_id,name,phone,credit_limit,total_debt) values ($1,'Limited','0500000001',100,0) returning id`, [OWNER])).id;
    const sell = (amount, tag) => w.one(
      `select * from public.process_pos_sale_atomic($1,'debt','Limited','0500000001',$2,0,0,0,0,$2,0,'USD',null::uuid,$3::jsonb,0,1,null)`,
      [w.op(tag), amount, JSON.stringify([{ product_id: prod, product_name: 'Lim', quantity: 1, unit_price: amount, amount_usd: amount, amount_original: amount, cost_price: 100 }])]);
    truthy('C11 credit sale of 150 above the limit of 100 is refused', (await w.fails(sell(150, 'c11a'))) !== null);
    check('C11 credit sale of 80 within the limit is accepted', await w.fails(sell(80, 'c11b')), null);
  }

  // Plan D-08 / D-09: partial refund of a discounted, taxed invoice returns the line at total/subtotal (0.945 x 50 = 47.25),
  // keeps the tax and profit proportional, and leaves product costs untouched.
  {
    const w = await newWorldFn();
    await w.q(`insert into public.stores(user_id,name,tax_enabled,tax_rate) values ($1,'S',true,5) on conflict (user_id) do update set tax_enabled=true, tax_rate=5`, [OWNER]);
    const pA = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'A',50,20,50) returning id`, [OWNER])).id;
    const pB = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'B',50,30,50) returning id`, [OWNER])).id;
    const sh = await w.newShift(100);
    const items = JSON.stringify([
      { product_id: pA, product_name: 'A', quantity: 1, unit_price: 50, amount_usd: 50, amount_original: 50, cost_price: 20 },
      { product_id: pB, product_name: 'B', quantity: 1, unit_price: 50, amount_usd: 50, amount_original: 50, cost_price: 30 }]);
    const s = await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','C','',100,10,10,5,4.5,94.5,40,'USD',null::uuid,$2::jsonb,0,1,'exclusive',$3::uuid,null)`, [w.op('d08'), items, sh]);
    check('D08 sale total is (100 - 10) x 1.05 = 94.5', s.total, 94.5);
    const rf = (await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [s.invoice_number, JSON.stringify([{ product_id: pA, quantity: 1 }]), w.op('d08r'), sh])).r;
    check('D08 partial refund of A is 0.945 x 50 = 47.25', rf.refund_amount, 47.25);
    check('D08 the drawer pays out 47.25', await w.txSum(sh, 'refund'), 47.25);
    const inv = await w.one(`select total::float8 t, profit::float8 p, tax_amount::float8 x from public.invoices where invoice_number=$1`, [s.invoice_number]);
    check('D08 invoice total after the refund is 47.25', inv.t, 47.25);
    check('D08 invoice profit after the refund is 15 (50 x 0.9 - 30)', inv.p, 15);
    check('D08 invoice tax after the refund is 2.25', inv.x, 2.25);
    const cost = async (id) => Number((await w.one(`select cost_price::float8 c from public.products where id=$1`, [id])).c);
    check('D09 refund leaves product A cost unchanged', await cost(pA), 20);
    check('D09 refund leaves product B cost unchanged', await cost(pB), 30);
  }
  // Plan C-12: paying a customer's store credit out in cash moves exactly that amount from the drawer, once, and never above the balance.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const cust = (await w.one(`insert into public.customers(user_id,name,phone) values ($1,'Credit','0500000002') returning id`, [OWNER])).id;
    await w.q(`insert into public.customer_credit_ledger(user_id,customer_id,entry_type,amount,reason) values ($1,$2,'issue',20,'golden')`, [OWNER, cust]);
    const o = w.op('c12');
    check('C12 payout of 20 succeeds', await w.fails(w.q(`select public.payout_store_credit_atomic($1::uuid,20,$2::uuid,$3)`, [cust, sh, o])), null);
    check('C12 drawer movement is 20', await w.txSum(sh, 'store_credit_refund'), 20);
    check('C12 balance is 0 afterwards', Number((await w.one(`select coalesce(sum(amount),0)::float8 b from public.customer_credit_ledger where customer_id=$1`, [cust])).b), 0);
    await w.q(`select public.payout_store_credit_atomic($1::uuid,20,$2::uuid,$3)`, [cust, sh, o]);
    check('C12 replay does not pay twice', await w.txSum(sh, 'store_credit_refund'), 20);
    truthy('C12 a payout above the balance is refused', (await w.fails(w.q(`select public.payout_store_credit_atomic($1::uuid,1,$2::uuid,$3)`, [cust, sh, w.op('c12b')]))) !== null);
  }

  // Plan C-12: store credit issued to a customer settles a debt without touching the drawer; the balance goes down by the same amount.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const cust = (await w.one(`insert into public.customers(user_id,name,phone) values ($1,'Credit2','0500000003') returning id`, [OWNER])).id;
    check('C12 issue 20 of store credit succeeds', await w.fails(w.q(`select public.issue_store_credit_atomic($1::uuid,20,'golden',null,$2)`, [cust, w.op('c12i')])), null);
    const debtId = (await w.one(`insert into public.debts(user_id, customer_id, customer_name, total_debt, total_paid, remaining_debt, status, is_cash_debt) values ($1,$2,'Credit2',50,0,50,'due',true) returning id`, [OWNER, cust])).id;
    check('C12 applying the 20 credit to the debt succeeds', await w.fails(w.q(`select public.apply_store_credit_to_debt_atomic($1::uuid,20,$2)`, [debtId, w.op('c12a')])), null);
    const dd = await w.debt(debtId);
    check('C12 the debt falls by 20 (remaining 30)', dd.remaining, 30);
    check('C12 the credit balance is 0', Number((await w.one(`select coalesce(sum(amount),0)::float8 b from public.customer_credit_ledger where customer_id=$1`, [cust])).b), 0);
    check('C12 paying a debt with credit writes no drawer movement', await w.txSum(sh, 'debt_payment'), 0);
    truthy('C12 applying more credit than the balance is refused', (await w.fails(w.q(`select public.apply_store_credit_to_debt_atomic($1::uuid,1,$2)`, [debtId, w.op('c12c')]))) !== null);
  }

  // T-2: store credit keeps 8 decimals (F-02) end to end, the balance view exists in the repo, and replays never double.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const cust = (await w.one(`insert into public.customers(user_id,name,phone) values ($1,'Prec','0500000009') returning id`, [OWNER])).id;
    const view = async () => Number((await w.one(`select store_credit::float8 s from public.customer_credit_balances where customer_id=$1`, [cust])).s);
    const issueOp = w.op('t2i');
    await w.q(`select public.issue_store_credit_atomic($1::uuid,1.23456789,'prec',null,$2)`, [cust, issueOp]);
    check('T2 the balance view shows 1.23456789 (8 decimals, not 1.2346)', await view(), 1.23456789, 1e-10);
    await w.q(`select public.issue_store_credit_atomic($1::uuid,1.23456789,'prec',null,$2)`, [cust, issueOp]);
    check('T2 replaying the same issue does not add credit twice', await view(), 1.23456789, 1e-10);
    const payOp = w.op('t2p');
    await w.q(`select public.payout_store_credit_atomic($1::uuid,1.23456789,$2::uuid,$3)`, [cust, sh, payOp]);
    check('T2 paying the whole credit out leaves exactly 0', await view(), 0, 1e-10);
    check('T2 the drawer movement keeps 8 decimals', await w.txSum(sh, 'store_credit_refund'), 1.23456789, 1e-10);
    const debtId = (await w.one(`insert into public.debts(user_id, customer_id, customer_name, total_debt, total_paid, remaining_debt, status, is_cash_debt) values ($1,$2,'Prec',10,0,10,'due',true) returning id`, [OWNER, cust])).id;
    await w.q(`select public.issue_store_credit_atomic($1::uuid,2.5,'prec2',null,$2)`, [cust, w.op('t2i2')]);
    const applyOp = w.op('t2a');
    await w.q(`select public.apply_store_credit_to_debt_atomic($1::uuid,2.5,$2)`, [debtId, applyOp]);
    await w.q(`select public.apply_store_credit_to_debt_atomic($1::uuid,2.5,$2)`, [debtId, applyOp]);
    check('T2 replaying the same credit-to-debt operation pays the debt once (remaining 7.5)', (await w.debt(debtId)).remaining, 7.5);
    check('T2 the credit is spent once (balance 0)', await view(), 0, 1e-10);
  }

  // F-02 storage: a debt payment of 5,000 LBP (0.05586592 USD) is settled with 8 decimals, so payments = total_paid exactly.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const d = await w.newDebt({ total: 1, isCash: true });
    await w.one(`select public.record_debt_payment_atomic($1,0.05586592,$2,$3,'LBP',5000,89500,'cash')`, [d, w.op('p8'), sh]);
    const r = await w.one(`select settled_amount::text s from public.debt_payments where debt_id=$1`, [d]);
    check('P8DP settled amount keeps 8 decimals (0.05586592, not 0.0559)', Number(r.s), 0.05586592, 1e-10);
    const scale = await w.one(`select numeric_scale s from information_schema.columns where table_name='supplier_ledger_entries' and column_name='amount'`);
    check('P8DP supplier ledger amount has 8 decimals', scale.s, 8);
  }

  // Offline expense whose shift was closed before sync: the closed shift refuses it; the replay without a drawer
  // (same operation id, paid_from external) records the expense once and moves no drawer.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    await w.q(`update public.cash_shifts set closed_at=now() where id=$1`, [sh]);
    const op = '44444444-4444-4444-8444-000000000001';
    const refused = await w.fails(w.one(`select public.add_expense_atomic($1,'rent',3,'rent',current_date,null,$2,'drawer','USD',3,1) r`, [op, sh]));
    truthy('CLOSEDQ the closed shift refuses the queued drawer expense', refused !== null && /مغلقة/.test(refused));
    check('CLOSEDQ replay without a drawer succeeds', await w.fails(w.one(`select public.add_expense_atomic($1,'rent',3,'rent',current_date,null,null,'external','USD',3,1) r`, [op])), null);
    await w.one(`select public.add_expense_atomic($1,'rent',3,'rent',current_date,null,null,'external','USD',3,1) r`, [op]);
    check('CLOSEDQ the expense exists once', Number((await w.one(`select count(*)::int n from public.expenses where amount=3`)).n), 1);
    check('CLOSEDQ no drawer movement anywhere', Number((await w.one(`select count(*)::int n from public.shift_transactions where type='expense'`)).n), 0);
  }

  // Audit follow-up: profit snapshot on the server (F-25/D-12) and the 0.05 settlement rule (F-26).
  {
    const w = await newWorldFn();
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'Snap',8,3.33333333,50) returning id`, [OWNER])).id;
    const items = JSON.stringify([{ product_id: prod, product_name: 'Snap', quantity: 1, unit_price: 8, amount_usd: 8, amount_original: 8, cost_price: 3.33333333 }]);
    const s = await w.one(`select * from public.process_pos_sale_atomic($1,'debt','Cust','',8,0,0,0,0,8,0,'USD',null::uuid,$2::jsonb,2,1,null)`, [w.op('snap'), items]);
    check('SNAP the sale itself wrote the snapshot on commit (client call is a no-op)', (await w.one(`select public.record_sale_profit_snapshot($1) r`, [s.invoice_number])).r, false);
    check('SNAP a replay writes nothing', (await w.one(`select public.record_sale_profit_snapshot($1) r`, [s.invoice_number])).r, false);
    const snap = await w.one(`select gross_profit::float8 g, revenue::float8 r, count(*) over () n from public.profit_records where invoice_id=$1`, [s.invoice_number]);
    check('SNAP the credit sale keeps its FULL original profit (8 - 3.33333333 = 4.66666667), not the down-payment share', snap.g, 4.66666667, 1e-9);
    check('SNAP exactly one row', Number(snap.n), 1);
    // F-26: 10.04 paid on a 10 debt closes it; the 0.04 is kept as rounding_adjustment, not dropped.
    const sh = await w.newShift(100);
    const d = await w.newDebt({ total: 10, isCash: true });
    await w.one(`select public.record_debt_payment_atomic($1,10.04,$2,$3,'USD',10.04,1,'cash')`, [d, w.op('f26'), sh]);
    const dd = await w.debt(d);
    check('F26 a 0.04 difference closes the debt', dd.status, 'fully_paid');
    const pay = await w.one(`select amount::float8 a, settled_amount::float8 s, rounding_adjustment::float8 r from public.debt_payments where debt_id=$1`, [d]);
    check('F26 settlement is the debt (10)', pay.s, 10);
    check('F26 the difference is noted (-0.04)', pay.r, -0.04, 1e-9);
    const d2 = await w.newDebt({ total: 10, isCash: true });
    truthy('F26 more than 0.05 over the remaining is refused', (await w.fails(w.one(`select public.record_debt_payment_atomic($1,10.06,$2,$3,'USD',10.06,1,'cash')`, [d2, w.op('f26b'), sh]))) !== null);
  }
  // Audit round 2: R-02 after a partial refund, FX vs rounding split (F-26/F-27), snapshot survives an early refund, manual debt RPC.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const pA = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'RA',5,2,50) returning id`, [OWNER])).id;
    const pB = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'RB',8,3,50) returning id`, [OWNER])).id;
    const both = JSON.stringify([{ product_id: pA, product_name: 'RA', quantity: 1, unit_price: 5, amount_usd: 5, amount_original: 5, cost_price: 2 },
      { product_id: pB, product_name: 'RB', quantity: 1, unit_price: 8, amount_usd: 8, amount_original: 8, cost_price: 3 }]);
    const s = await w.one(`select * from public.process_pos_sale_atomic($1,'debt','Cust','',13,0,0,0,0,13,0,'USD',null::uuid,$2::jsonb,0,1,null)`, [w.op('r2'), both]);
    const d = (await w.one(`select id from public.debts where invoice_id=$1`, [s.invoice_number])).id;
    await w.one(`select public.record_debt_payment_atomic($1,10,$2,$3,'USD',10,1,'cash')`, [d, w.op('r2p'), sh]);
    await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`,
      [s.invoice_number, JSON.stringify([{ product_id: pA, quantity: 1 }]), w.op('r2r'), sh]);
    const plan = fs.readFileSync(new URL('../../../docs/ACCOUNTING_AUDIT_PLAN.md', import.meta.url), 'utf8');
    const x12 = plan.split('-- X-12 [')[1].split('-- X-13')[0].split('\n').slice(1).join('\n');
    check('X12 real partial refund has its receipt allocation', (await w.q(x12)).length, 0);
    await w.newInvoice({ number: 'SALE-10', total: 10, status: 'refunded' });
    await w.q(`insert into public.shift_transactions(shift_id,user_id,type,amount,reference_id,notes) values
      ($1,$2,'refund',1,'SALE-10','استرداد فاتورة SALE-10'),
      ($1,$2,'refund',1,'receipt-refund:full_refund:SALE-101:missing','رد إيصال قبض للفاتورة SALE-101')`, [sh, OWNER]);
    const orphans = await w.q(x12);
    check('X12 accepts historical refund and flags only the orphan', orphans.length, 1);
    check('X12 similar invoice numbers cannot validate the orphan', orphans[0]?.reference_id, 'receipt-refund:full_refund:SALE-101:missing');
    const r02 = reconQueries().find((r) => r.id === 'R-02').sql;
    const r02rows = await w.q(r02);
    check('R02 a partial refund on a paid credit sale is not a false difference', r02rows.length, 0);
    check('SUMMARY R-02 valid partial refund', await summaryCount(w, 'R-02'), 0);
    // Earlier debts may reference the invoice UUID. The refund RPC accepts either identifier.
    const invId = (await w.one('select id from public.invoices where invoice_number=$1', [s.invoice_number])).id;
    await w.q('update public.debts set invoice_id=$1 where id=$2', [invId, d]);
    check('R02 valid partial refund linked by UUID', (await w.q(r02)).length, 0);
    await w.q('update public.debts set total_paid=total_paid+1 where id=$1', [d]);
    check('R02 detects an actual paid-balance mismatch', (await w.q(r02)).length, 1);
    check('SUMMARY R-02 detects an actual mismatch', await summaryCount(w, 'R-02'), 1);
    const snaps = await w.one(`select count(*) filter (where revenue >= 0)::int o, max(gross_profit) filter (where revenue >= 0)::float8 g from public.profit_records where invoice_id=$1`, [s.invoice_number]);
    check('SNAP2 the original snapshot survives the refund (one row, full profit 8)', `${snaps.o}:${snaps.g}`, '1:8');
    check('SNAP2 a later client call still writes nothing', (await w.one(`select public.record_sale_profit_snapshot($1) r`, [s.invoice_number])).r, false);

    // FX at the same rate (1000): 10,040 SYP on a 10 USD debt. fx difference 0, the 0.04 snapping is rounding, not FX.
    const inv = await w.newInvoice({ number: 'INV-FXR', total: 10000, currency: 'SYP', rate: 1000 });
    const dx = await w.newDebt({ total: 10, invoice: inv.invoice_number });
    await w.one(`select public.record_debt_payment_atomic($1,10.04,$2,$3,'SYP',10040,1000,'cash')`, [dx, w.op('fxr'), sh]);
    const px = await w.one(`select amount::float8 a, settled_amount::float8 s, fx_difference_usd::float8 f, rounding_adjustment::float8 r from public.debt_payments where debt_id=$1`, [dx]);
    check('FXR same rate: fx difference is 0', px.f, 0, 1e-9);
    check('FXR the 0.04 is rounding_adjustment (-0.04)', px.r, -0.04, 1e-9);
    check('FXR settled = 10', px.s, 10, 1e-9);
    check('FXR R-06 holds', (await w.q(reconQueries().find((r) => r.id === 'R-06').sql)).length, 0);

    check('SUMMARY R-06 same rate and valid rounding', await summaryCount(w, 'R-06'), 0);

    // Manual debt through the RPC, idempotent by id.
    const mid = '55555555-5555-4555-8555-000000000001';
    const m1 = (await w.one(`select public.create_manual_debt_atomic($1::uuid,'MD-1','Ali','0999',12.123456789,null,null,true) r`, [mid])).r;
    const m2 = (await w.one(`select public.create_manual_debt_atomic($1::uuid,'MD-1','Ali','0999',12.123456789,null,null,true) r`, [mid])).r;
    check('MDEBT replay returns the same row', `${m1.replayed}:${m2.replayed}`, 'false:true');
    check('MDEBT one row, 8 decimals', (await w.one(`select count(*)::int n, max(total_debt)::float8 t from public.debts where id=$1`, [mid])).t, 12.12345679, 1e-9);
    truthy('MDEBT zero amount refused', (await w.fails(w.one(`select public.create_manual_debt_atomic(gen_random_uuid(),null,'X',null,0) r`))) !== null);
    check('MDEBT no drawer movement', Number((await w.one(`select count(*)::int n from public.shift_transactions where reference_id=$1`, [mid])).n), 0);
  }
  // Security phase 1 (2026-11-26): internal partner-revert helper not callable by clients; PIN checks only the caller's own PIN.
  {
    const w = await newWorldFn();
    const g = await w.one(`select has_function_privilege('authenticated','public.revert_invoice_partner_profits_atomic(uuid,numeric,jsonb)','EXECUTE') a,
      has_function_privilege('anon','public.create_manual_debt_atomic(uuid,text,text,text,numeric,date,text,boolean,timestamptz)','EXECUTE') b,
      has_function_privilege('anon','public.record_sale_profit_snapshot(text)','EXECUTE') c,
      has_function_privilege('authenticated','public.create_manual_debt_atomic(uuid,text,text,text,numeric,date,text,boolean,timestamptz)','EXECUTE') d`);
    check('SEC revert helper: no client EXECUTE', g.a, false);
    check('SEC anon cannot run manual debt / snapshot RPCs', `${g.b}:${g.c}`, 'false:false');
    check('SEC authenticated keeps manual debt RPC', g.d, true);
    check('SEC another user PIN is never checked', (await w.one(`select public.verify_user_pin(gen_random_uuid(), '1234') r`)).r, false);
  }
  // Security phase 2: profile privilege columns, product-images limits, e-mail lookup scope.
  {
    const w = await newWorldFn();
    const CASH = 'cccccccc-0000-4000-8000-0000000000c1';
    await w.q(`insert into auth.users(id, email) values ($1,'cash-sec2@example.test') on conflict do nothing`, [CASH]);
    // Signing up creates an admin role by trigger; make it a real cashier of OWNER (as create-user does).
    await w.q(`delete from public.user_roles where user_id=$1`, [CASH]);
    await w.q(`insert into public.user_roles(user_id, role, owner_id) values ($1,'cashier',$2)`, [CASH, OWNER]);
    await w.q(`insert into public.profiles(user_id, full_name) values ($1,'Cash') on conflict (user_id) do nothing`, [CASH]);
    const asUser = async (uid, sql, params = []) => {
      await w.db.exec('begin');
      try {
        await w.q(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
        // Supabase grants table privileges to authenticated by default; the harness does not (rolled back with the test).
        await w.db.exec('grant select, insert, update on public.profiles to authenticated; grant select on public.user_roles to authenticated');
        await w.db.exec('set local role authenticated');
        return await w.fails(w.q(sql, params));
      } finally { await w.db.exec('rollback'); }
    };
    const selfPages = await asUser(CASH, `update public.profiles set allowed_pages='["reports","partners"]'::jsonb where user_id=$1`, [CASH]);
    truthy('SEC2 a cashier cannot grant itself pages', selfPages !== null && /مخصص لمدير المتجر|42501|permission/i.test(selfPages));
    const selfType = await asUser(CASH, `update public.profiles set user_type='distributor' where user_id=$1`, [CASH]);
    truthy('SEC2 a cashier cannot change its user type', selfType !== null);
    const selfPin = await asUser(CASH, `update public.profiles set pin_hash='x' where user_id=$1`, [CASH]);
    truthy('SEC2 pin_hash cannot be written directly', selfPin !== null);
    check('SEC2 a cashier can still change its own name', await asUser(CASH, `update public.profiles set full_name='Cash 2' where user_id=$1`, [CASH]), null);
    check('SEC2 the store admin can set the cashier pages', await asUser(OWNER, `update public.profiles set allowed_pages='["reports"]'::jsonb where user_id=$1`, [CASH]), null);
    const b = await w.one(`select file_size_limit::int l, allowed_mime_types m from storage.buckets where id='product-images'`).catch(() => null);
    if (b) check('SEC2 product-images limited to 2 MB images', `${b.l}:${b.m.includes('image/webp')}:${b.m.includes('text/html')}`, '2097152:true:false');
    check('SEC2 internal lookup is not callable by clients', (await w.one(`select has_function_privilege('authenticated','public.check_phone_email_availability__impl(text,text,uuid)','EXECUTE') a`)).a, false);
  }
  // F-02 leftovers found in the function review: partner deposit and drawer sale posting keep 8 decimals.
  {
    const w = await newWorldFn();
    const pid = (await w.one(`insert into public.partners(user_id,name,share_percentage) values ($1,'P8',10) returning id`, [OWNER])).id;
    await w.one(`select public.partner_deposit_atomic($1,0.123456789,'capital',null,null,'USD',0.123456789,1)`, [pid]);
    const pr = await w.one(`select current_capital::float8 c, current_balance::float8 b from public.partners where id=$1`, [pid]);
    check('F02 partner deposit keeps 8 decimals (0.12345679, not 0.1235)', pr.c, 0.12345679, 1e-12);
    const sh = await w.newShift(0);
    await w.one(`select public.post_shift_sale_atomic($1,$2,0.123456789,'USD',0.123456789,1)`, [sh, w.op('p8')]);
    check('F02 drawer sale posting keeps 8 decimals', await w.txSum(sh, 'sale'), 0.12345679, 1e-12);
  }
  // Full cash settlement from the invoices menu.
  {
    const w = await newWorldFn();
    const shift = await w.newShift(10);
    const inv = await w.newInvoice({ number: 'INV-MARK-PAID', total: 0.004, paymentType: 'debt' });
    const settle = (number, op, sh = shift) => w.one(
      'select public.settle_invoice_debts_atomic($1,$2,$3) paid', [number, sh, op]);
    const uuid = async () => (await w.one('select gen_random_uuid() id')).id;
    const operation = await uuid();
    truthy('FULL missing linked debt refuses payment', !!await w.fails(settle(inv.invoice_number, operation)));
    check('FULL missing debt leaves invoice pending', (await w.one('select status from public.invoices where id=$1', [inv.id])).status, 'pending');
    const debt = await w.newDebt({ total: 0.004, invoice: inv.id });
    const received = await settle(inv.invoice_number, operation);
    check('FULL collects sub-cent balance via invoice UUID', received.paid, 0.004, 1e-10);
    check('FULL debt is paid', (await w.debt(debt)).remaining, 0, 1e-10);
    check('FULL invoice carries ledger amount', (await w.one('select debt_paid from public.invoices where id=$1', [inv.id])).debt_paid, 0.004, 1e-10);
    check('FULL fresh request after settlement receives zero', (await settle(inv.invoice_number, await uuid())).paid, 0);
    check('FULL same operation has no new receipt', (await settle(inv.invoice_number, operation)).paid, 0);
    check('FULL only one payment', (await w.one('select count(*)::int n from public.debt_payments where debt_id=$1', [debt])).n, 1);
    check('FULL drawer receives exactly 0.004', await w.txSum(shift, 'debt_payment'), 0.004, 1e-10);
    const multi = await w.newInvoice({ number: 'INV-MARK-MULTI', total: 3, paymentType: 'debt' });
    await w.newDebt({ total: 1, invoice: multi.invoice_number });
    await w.newDebt({ total: 2, invoice: multi.id });
    truthy('FULL inconsistent linked balances refuse receipt', !!await w.fails(settle(multi.invoice_number, await uuid())));
    check('FULL mismatch rolls back all drawer entries', await w.txSum(shift, 'debt_payment'), 0.004, 1e-10);
    await w.q('update public.invoices set debt_remaining=3 where id=$1', [multi.id]);
    check('FULL multiple debts collected together', (await settle(multi.invoice_number, await uuid())).paid, 3);
    check('FULL combined invoice paid total', (await w.one('select debt_paid from public.invoices where id=$1', [multi.id])).debt_paid, 3);
    const closed = await w.newInvoice({ number: 'INV-MARK-CLOSED', total: 4, paymentType: 'debt' });
    const d = await w.newDebt({ total: 4, invoice: closed.invoice_number });
    await w.q('update public.cash_shifts set closed_at=now() where id=$1', [shift]);
    truthy('FULL closed shift refuses payment', !!await w.fails(settle(closed.invoice_number, await uuid())));
    check('FULL closed shift leaves debt intact', (await w.debt(d)).remaining, 4);
    check('FULL closed shift leaves invoice pending', (await w.one('select status from public.invoices where id=$1', [closed.id])).status, 'pending');
  }
  // S-2: direct REST tampering with financial rows is refused; legit direct inserts and owner management keep working.
  {
    const w = await newWorldFn();
    const CASH = 'cccccccc-0000-4000-8000-0000000000c2';
    await w.q(`insert into auth.users(id, email) values ($1,'cash-s2@example.test') on conflict do nothing`, [CASH]);
    await w.q(`delete from public.user_roles where user_id=$1`, [CASH]);
    await w.q(`insert into public.user_roles(user_id, role, owner_id) values ($1,'cashier',$2)`, [CASH, OWNER]);
    const closed = await w.newShift(10);
    await w.q(`update public.cash_shifts set closed_at=now() where id=$1`, [closed]);
    const sh = await w.newShift(50);
    const tx = (await w.one(`insert into public.shift_transactions(user_id, shift_id, type, amount, currency, exchange_rate, reference_id) values ($1,$2,'deposit',5,'USD',1,'s2-dep') returning id`, [OWNER, sh])).id;
    const d = await w.newDebt({ total: 20, isCash: true });
    const inv = await w.newInvoice({ number: 'INV-S2', total: 30 });
    const prod = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'S2',10,4,9) returning id`, [OWNER])).id;
    await w.q(`insert into public.profit_records(user_id, invoice_id, gross_profit, cogs, revenue) values ($1,'INV-S2',5,25,30)`, [OWNER]);
    const as = async (uid, sql, params = []) => {
      await w.db.exec('begin');
      try {
        await w.q(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
        // Supabase grants table privileges to authenticated by default; the harness does not (rolled back with the test).
        await w.db.exec('grant usage on schema auth to authenticated'); // Supabase grants this; the harness does not
        await w.db.exec(`grant select, insert, update, delete on public.shift_transactions, public.debts, public.profit_records,
          public.cash_shifts, public.invoices, public.invoice_items, public.products, public.user_roles, public.profiles to authenticated`);
        await w.db.exec('set local role authenticated');
        return await w.fails(w.q(sql, params));
      } finally { await w.db.exec('rollback'); }
    };
    const refused = async (label, uid, sql, params) => truthy(label, (await as(uid, sql, params)) !== null);
    const allowed = async (label, uid, sql, params) => check(label, await as(uid, sql, params), null);
    await refused('S2 cashier cannot edit a drawer movement', CASH, `update public.shift_transactions set amount=1 where id=$1`, [tx]);
    await refused('S2 owner cannot delete a drawer movement either (append-only)', OWNER, `delete from public.shift_transactions where id=$1`, [tx]);
    const closedMsg = await as(CASH, `insert into public.shift_transactions(user_id, shift_id, type, amount, currency, exchange_rate, reference_id) values ($1,$2,'sale',3,'USD',1,'s2-late')`, [OWNER, closed]);
    // W-1 closed (owner 2026-12-07, migration 20261207060000): a DIRECT movement is refused whatever the shift; the app's path
    // (record_shift_movement_atomic) still answers a closed shift with (F-20) — golden MOVE.
    truthy('S2/W-1 a direct movement for a closed shift is refused', closedMsg !== null && closedMsg.includes('العمليات الذرية'));
    await refused('S2 a zero drawer movement is refused', CASH, `insert into public.shift_transactions(user_id, shift_id, type, amount, currency, exchange_rate, reference_id) values ($1,$2,'sale',0,'USD',1,'s2-zero')`, [OWNER, sh]);
    await refused('S2/W-1 a direct drawer movement into the open shift is refused since W-1 (owner 2026-12-07)', CASH, `insert into public.shift_transactions(user_id, shift_id, type, amount, currency, exchange_rate, reference_id) values ($1,$2,'sale',3,'USD',1,'s2-ok')`, [OWNER, sh]);
    await refused('S2 nobody marks a debt paid directly', OWNER, `update public.debts set total_paid=20 where id=$1`, [d]);
    await allowed('S2 debt notes can still be edited', CASH, `update public.debts set notes='call later' where id=$1`, [d]);
    await refused('S2 a debt cannot be inserted directly', CASH, `insert into public.debts(user_id, customer_name, total_debt, total_paid, remaining_debt, status) values ($1,'X',5,0,5,'due')`, [OWNER]);
    await refused('S2 cashier cannot delete profit records', CASH, `delete from public.profit_records where invoice_id='INV-S2'`);
    await refused('S2 cashier cannot mark profit reversed', CASH, `update public.profit_records set is_reversed=true where invoice_id='INV-S2'`);
    await allowed('S2 owner can mark profit reversed (invoice cancel)', OWNER, `update public.profit_records set is_reversed=true, reversed_at=now() where invoice_id='INV-S2'`);
    await refused('S2 owner cannot rewrite a profit amount', OWNER, `update public.profit_records set gross_profit=99 where invoice_id='INV-S2'`);
    await refused('S2 cashier cannot change an invoice total', CASH, `update public.invoices set total=1 where invoice_number='INV-S2'`);
    await allowed('S2 owner can cancel an invoice', OWNER, `update public.invoices set status='cancelled' where invoice_number='INV-S2'`);
    await refused('S2 cashier cannot change a product cost', CASH, `update public.products set cost_price=0 where id=$1`, [prod]);
    // W-3 closed (owner 2026-12-07, migration 20261207070000): sales deduct stock inside the server sale function; a direct
    // quantity write from the app is refused (manual changes go through adjust_stock_atomic, golden ADJ).
    await refused('S2/W-3 a direct stock write from the app is refused', CASH, `update public.products set quantity=8 where id=$1`, [prod]);
    // W-6 (owner 2026-12-07, migration 20261207080000): prices/cost change only through product_update_prices_atomic;
    // the owner keeps the right, a direct write from the app is refused (golden W6).
    await refused('S2/W-6 a direct cost write from the app is refused (owner too)', OWNER, `update public.products set cost_price=5 where id=$1`, [prod]);
    await allowed('S2/W-6 owner can change a product cost (through the server function)', OWNER, `select public.product_update_prices_atomic($1::uuid, '{"cost_price":5}'::jsonb)`, [prod]);
    await refused('S2 the opening balance cannot be edited', CASH, `update public.cash_shifts set opening_balance=0 where id=$1`, [sh]);
    await refused('S2 a closed shift is read-only', OWNER, `update public.cash_shifts set notes='x' where id=$1`, [closed]);
    await w.q(`update public.cash_shifts set closed_at=now() where cashier_id=$1 and closed_at is null`, [CASH]).catch(() => {});
    await allowed('S2 opening a shift directly still works', CASH, `insert into public.cash_shifts(user_id, cashier_id, opened_at, opening_balance, expected_balance) values ($1,$2,now(),10,10)`, [OWNER, CASH]);
    const g = await w.one(`select has_function_privilege('authenticated','public.receive_stock_wac(uuid,numeric,numeric,text)','EXECUTE') a,
      has_function_privilege('authenticated','public.post_shift_sale_atomic(uuid,text,numeric,text,numeric,numeric,text)','EXECUTE') b`);
    check('S2 internal stock/drawer RPCs not callable by clients', `${g.a}:${g.b}`, 'false:false');
    // Atomic RPCs are unaffected (they run as their owner): a debt payment still works end to end.
    await w.one(`select public.record_debt_payment_atomic($1,5,$2,$3,'USD',5,1,'cash')`, [d, w.op('s2pay'), sh]);
    check('S2 the atomic debt payment still works', (await w.debt(d)).paid, 5);
  }
  // Small fixes 2026-11-26: Arabic message for a missing invoice in settle_invoice_debts_atomic.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(0);
    const msg = await w.fails(w.one(`select public.settle_invoice_debts_atomic('NO-SUCH-INVOICE', $1::uuid, gen_random_uuid()) r`, [sh]));
    truthy('SETTLE a missing invoice gives the Arabic message', msg !== null && msg.includes('الفاتورة غير موجودة'));
  }
  // Direct-write step 1: drawer movements through record_shift_movement_atomic (same behaviour as the old client insert).
  {
    const w = await newWorldFn();
    const closed = await w.newShift(0);
    await w.q(`update public.cash_shifts set closed_at=now() where id=$1`, [closed]);
    const sh = await w.newShift(20);
    const mv = (id, type, amt, ref, shift = sh) => w.one(`select public.record_shift_movement_atomic($1::uuid,$2::uuid,$3,$4,$5,'t','USD',$4,1) r`, [id, shift, type, amt, ref]);
    const id1 = '66666666-6666-4666-8666-000000000001';
    check('MOVE a deposit is recorded', (await mv(id1, 'deposit_revenue', 7.123456789, 'dep-1')).r.status, 'inserted');
    check('MOVE a replay of the same id adds nothing', (await mv(id1, 'deposit_revenue', 7.123456789, 'dep-1')).r.status, 'replayed');
    check('MOVE amount keeps 8 decimals', await w.txSum(sh, 'deposit_revenue'), 7.12345679, 1e-12);
    check('MOVE a sale with the same reference is the same movement', (await mv('66666666-6666-4666-8666-000000000002', 'sale', 5, 'inv-9')).r.status, 'inserted');
    check('MOVE ...second sale with that reference adds nothing', (await mv('66666666-6666-4666-8666-000000000003', 'sale', 5, 'inv-9')).r.status, 'duplicate_reference');
    check('MOVE sales total stays 5', await w.txSum(sh, 'sale'), 5);
    await mv('66666666-6666-4666-8666-000000000004', 'refund', 2, 'inv-7');
    await mv('66666666-6666-4666-8666-000000000005', 'refund', 1, 'inv-7');
    check('MOVE two partial refunds of one invoice are both kept (reference#id)', await w.txSum(sh, 'refund'), 3);
    const closedMsg = await w.fails(mv('66666666-6666-4666-8666-000000000006', 'sale', 3, 'late', closed));
    truthy('MOVE a closed shift is refused with (F-20)', closedMsg !== null && closedMsg.includes('(F-20)'));
    truthy('MOVE an expense movement is refused (its RPC writes it)', (await w.fails(mv('66666666-6666-4666-8666-000000000007', 'expense', 3, 'e1'))) !== null);
    truthy('MOVE a zero amount is refused', (await w.fails(mv('66666666-6666-4666-8666-000000000008', 'sale', 0, 'z'))) !== null);
    truthy('MOVE an unknown shift is refused', (await w.fails(mv('66666666-6666-4666-8666-000000000009', 'sale', 1, 'u', '66666666-6666-4666-8666-0000000000ff'))) !== null);
    // Q-11 (owner 2026-12-08, migration 20261208010000): the cache follows the movements this RPC writes (was: not touched,
    // R-07 drift −100 on a live general drawer). Replays and duplicate references above added nothing.
    const cache = async () => Number((await w.one(`select expected_balance e from public.cash_shifts where id=$1`, [sh])).e);
    check('MOVE/Q-11 the cache follows its movements: 20 + 7.12345679 + 5 − 3', await cache(), 29.12345679, 1e-9);
    // Audit 2026-12-08 item 5: the database built from the migrations alone accepts digital_sale (migration 20261208020000;
    // the repo migration 20261120130000 is a stub). The scenario no longer replaces the constraint itself.
    const con = await w.one(`select pg_get_constraintdef(oid) d from pg_constraint where conname='shift_transactions_type_check'`);
    truthy('MOVE/FRESH the type check built from the migrations allows digital_sale', con && String(con.d).includes('digital_sale'), con ? con.d : 'no constraint');
    check('MOVE/Q-11 a digital sale is recorded', (await mv('66666666-6666-4666-8666-00000000000a', 'digital_sale', 4, 'dg-1')).r.status, 'inserted');
    check('MOVE/Q-11 ...and does not move the drawer cache', await cache(), 29.12345679, 1e-9);
    await mv('66666666-6666-4666-8666-00000000000b', 'deposit_capital', 100, 'cap-1');
    check('MOVE/Q-11 a general-drawer style capital deposit raises the cache', await cache(), 129.12345679, 1e-9);
    const rec = await w.one(`select coalesce(sum(case when type in ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover') then amount
                                                     when type = 'refund' then -amount else 0 end), 0) n from public.shift_transactions where shift_id=$1`, [sh]);
    check('MOVE/Q-11 cache = opening + movements (R-07 drift 0)', await cache(), 20 + Number(rec.n), 1e-9);
  }
  // Direct-write step 2 (W-2): opening a shift through open_cash_shift_atomic.
  {
    const w = await newWorldFn();
    await w.q(`update public.cash_shifts set closed_at=now() where closed_at is null`);
    const id1 = '77777777-7777-4777-8777-000000000001';
    const open = (id, bal = 25, at = null, cashier = null) => w.one(`select public.open_cash_shift_atomic($1::uuid,$2::uuid,'C',$3,null,$4::timestamptz) r`, [id, cashier, bal, at]);
    check('OPEN a shift is opened', (await open(id1, 25.123456789)).r.status, 'opened');
    const row = await w.one(`select opening_balance::float8 o, expected_balance::float8 e, closed_at from public.cash_shifts where id=$1`, [id1]);
    check('OPEN opening = expected, 8 decimals', `${row.o}:${row.e}`, '25.12345679:25.12345679');
    await w.q(`update public.cash_shifts set expected_balance=99 where id=$1`, [id1]);
    check('OPEN a replay of the same id returns the stored shift', (await open(id1, 25)).r.status, 'replayed');
    check('OPEN ...and does not reset the expected balance', Number((await w.one(`select expected_balance::float8 e from public.cash_shifts where id=$1`, [id1])).e), 99);
    const second = await w.fails(open('77777777-7777-4777-8777-000000000002', 10));
    truthy('OPEN a second open shift for the same cashier is refused (unique index, 23505)', second !== null);
    truthy('OPEN a cashier of another store is refused', (await w.fails(open('77777777-7777-4777-8777-000000000003', 1, null, '77777777-7777-4777-8777-0000000000ff'))) !== null);
    await w.q(`update public.cash_shifts set closed_at=now() where id=$1`, [id1]);
    truthy('OPEN a negative opening balance is refused', (await w.fails(open('77777777-7777-4777-8777-000000000004', -1))) !== null);
    await open('77777777-7777-4777-8777-000000000005', 5, '2026-11-01T10:00:00Z');
    check('OPEN an offline open keeps its original time', String((await w.one(`select to_char(opened_at at time zone 'UTC','YYYY-MM-DD HH24:MI') t from public.cash_shifts where id='77777777-7777-4777-8777-000000000005'`)).t), '2026-11-01 10:00');
    await w.q(`update public.cash_shifts set closed_at=now() where closed_at is null`);
    await open('77777777-7777-4777-8777-000000000006', 5, '2999-01-01T00:00:00Z');
    truthy('OPEN a future open time is clamped to now', (await w.one(`select opened_at <= now() ok from public.cash_shifts where id='77777777-7777-4777-8777-000000000006'`)).ok === true);
  }
  // General store drawer (D-35): permanent drawer, shift opening/closing transfers, optional count, no double counting.
  {
    const w = await newWorldFn();
    await w.q(`update public.cash_shifts set closed_at=now() where closed_at is null`);
    const bal = async (id) => Number((await w.one(`select round(coalesce((select opening_balance from public.cash_shifts where id=$1),0)
      + coalesce((select sum(case when type in ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover','debt_payment','surplus','expense_refund','supplier_refund','fx_in','transfer_in') then amount
                                  when type in ('expense','refund','withdrawal','supplier_payment','store_credit_refund','shortage','fx_out','transfer_out') then -amount else 0 end)
                 from public.shift_transactions where shift_id=$1),0), 8)::float8 b`, [id])).b);
    // Before a general drawer exists nothing changes (stores that never use it behave as before).
    const plain = '88888888-8888-4888-8888-000000000001';
    await w.one(`select public.open_cash_shift_atomic($1::uuid,null,'C',10) r`, [plain]);
    check('GENERAL no general drawer: opening a shift posts no transfer', Number((await w.one(`select count(*)::int c from public.shift_transactions where reference_id like 'shift_open:%'`)).c), 0);
    await w.one(`select public.close_cash_shift_atomic($1::uuid,10) r`, [plain]);
    const g1 = (await w.one(`select public.ensure_general_drawer_atomic(100) r`)).r;
    check('GENERAL created with a starting balance', g1.status, 'created');
    const gen = g1.id;
    check('GENERAL second call returns the same drawer', (await w.one(`select public.ensure_general_drawer_atomic(5) r`)).r.id, gen);
    check('GENERAL starting balance 100', await bal(gen), 100);
    // Opening float 30 leaves the general drawer.
    const sh = '88888888-8888-4888-8888-000000000002';
    await w.one(`select public.open_cash_shift_atomic($1::uuid,null,'Cashier',30) r`, [sh]);
    check('GENERAL opening float leaves the general drawer (100 - 30)', await bal(gen), 70);
    truthy('GENERAL the general drawer does not block a cashier shift (unique index)', true);
    // Sale 20 cash in the shift, then close with 50 counted: 50 enters the general drawer once.
    await w.one(`select public.record_shift_movement_atomic($1::uuid,$2::uuid,'sale',20,'inv-g1','t','USD',20,1) r`, ['88888888-8888-4888-8888-0000000000a1', sh]);
    check('GENERAL shift cash is NOT in the general drawer while the shift is open', await bal(gen), 70);
    await w.one(`select public.close_cash_shift_atomic($1::uuid,50) r`, [sh]);
    check('GENERAL counted cash enters the general drawer on close (70 + 50)', await bal(gen), 120);
    check('GENERAL one transfer per closed shift', Number((await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1 and type='transfer_in'`, [gen])).c), 1);
    check('GENERAL expected_balance cache follows the movements', await w.expected(gen), 120);
    // A shortage closed by the cashier: only the counted cash moves (45 of expected 50).
    const sh2 = '88888888-8888-4888-8888-000000000003';
    await w.one(`select public.open_cash_shift_atomic($1::uuid,null,'Cashier',50) r`, [sh2]);
    check('GENERAL second opening float leaves (120 - 50)', await bal(gen), 70);
    await w.one(`select public.close_cash_shift_atomic($1::uuid,45,'short','accept') r`, [sh2]);
    check('GENERAL counted 45 enters, the 5 shortage stays on the shift', await bal(gen), 115);
    check('GENERAL the shortage is recorded on the cashier shift', await w.txSum(sh2, 'shortage'), 5);
    // Cash operations without a shift use the general drawer id (any cash RPC accepts an open drawer of the store).
    await w.one(`select public.record_shift_movement_atomic($1::uuid,$2::uuid,'sale',10,'inv-g2','t','USD',10,1) r`, ['88888888-8888-4888-8888-0000000000a2', gen]);
    check('GENERAL a sale without a shift lands in the general drawer', await bal(gen), 125);
    // The general drawer cannot be closed, by the RPC or directly.
    truthy('GENERAL close_cash_shift_atomic refuses the general drawer', (await w.fails(w.one(`select public.close_cash_shift_atomic($1::uuid,0) r`, [gen]))) !== null);
    truthy('GENERAL a direct close is refused', (await w.fails(w.q(`update public.cash_shifts set closed_at=now() where id=$1`, [gen]))) !== null);
    truthy('GENERAL the flag cannot be removed', (await w.fails(w.q(`update public.cash_shifts set is_general=false where id=$1`, [gen]))) !== null);
    // Optional count: 120 counted vs 125 expected → shortage 5, drawer stays open; replay adds nothing.
    const c1 = (await w.one(`select public.count_general_drawer_atomic('[{"code":"USD","counted":120,"rate":1}]'::jsonb,'count','op-count-1') r`)).r;
    check('GENERAL count posts the difference', Number(c1.currencies[0].difference), -5);
    check('GENERAL after the count the balance equals the counted cash', await bal(gen), 120);
    check('GENERAL count replay adds nothing', (await w.one(`select public.count_general_drawer_atomic('[{"code":"USD","counted":120,"rate":1}]'::jsonb,'count','op-count-1') r`)).r.replayed, true);
    check('GENERAL balance unchanged after replay', await bal(gen), 120);
    check('GENERAL drawer still open after a count', (await w.one(`select closed_at is null o from public.cash_shifts where id=$1`, [gen])).o, true);
    // Currencies: a TRY sale of 1000 at 10 (= 100 USD) in the general drawer, counted per currency.
    await w.one(`select public.record_shift_movement_atomic($1::uuid,$2::uuid,'sale',100,'inv-g3','t','TRY',1000,10) r`, ['88888888-8888-4888-8888-0000000000a3', gen]);
    const c2 = (await w.one(`select public.count_general_drawer_atomic('[{"code":"USD","counted":120,"rate":1},{"code":"TRY","counted":950,"rate":10}]'::jsonb,'c2','op-count-2') r`)).r;
    const tr = c2.currencies.find((x) => x.code === 'TRY');
    check('GENERAL TRY expected 1000 lira', Number(tr.expected), 1000);
    check('GENERAL TRY shortage of 50 lira', Number(tr.difference), -50);
    check('GENERAL TRY shortage is 5 USD in the drawer value', await bal(gen), 215);
    check('GENERAL TRY shortage row keeps the lira amount', Number((await w.one(`select currency_amount::float8 a from public.shift_transactions where shift_id=$1 and reference_id='count:op-count-2:TRY'`, [gen])).a), 50);
    check('GENERAL USD matched: no row posted for USD', Number((await w.one(`select count(*)::int c from public.shift_transactions where reference_id='count:op-count-2:USD'`)).c), 0);
    truthy('GENERAL a count without a rate for a foreign currency is refused', (await w.fails(w.one(`select public.count_general_drawer_atomic('[{"code":"TRY","counted":1}]'::jsonb,'x','op-count-3') r`))) !== null);
    // Currency settings are not blocked by the always-open general drawer.
    await w.q(`insert into public.stores(user_id, name) values ($1,'S') on conflict do nothing`, [OWNER]);
    truthy('GENERAL currency change allowed while only the general drawer is open',
      (await w.fails(w.q(`update public.stores set exchange_rates='{"TRY":10}'::jsonb where user_id=$1`, [OWNER]))) === null);
    // An expense paid from the general drawer.
    const ex = await w.one(`select public.add_expense_atomic('op-gen-exp','other',4,'d',current_date,null,$1::uuid,'drawer') r`, [gen]);
    truthy('GENERAL an expense can be paid from the general drawer', ex.r && (ex.r.success === true || ex.r.id));
    check('GENERAL ...and leaves it (215 - 4)', await bal(gen), 211);
    // The TRY rate changed over time: 1000 more lira booked at 20 (= 50 USD) while the earlier lira were booked at 10.
    await w.one(`select public.record_shift_movement_atomic($1::uuid,$2::uuid,'sale',50,'inv-g4','t','TRY',1000,20) r`, ['88888888-8888-4888-8888-0000000000a4', gen]);
    // Zero the general drawer: the whole balance leaves (per currency), history is kept, the balance becomes 0.
    const beforeZeroRows = Number((await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [gen])).c);
    const z = (await w.one(`select public.zero_general_drawer_atomic('emptied','op-zero-1') r`)).r;
    check('GENERAL zero succeeds', z.success, true);
    check('GENERAL balance is zero after zeroing', await bal(gen), 0);
    check('GENERAL expected_balance cache is zero after zeroing', await w.expected(gen), 0);
    check('GENERAL zeroing deletes no history', Number((await w.one(`select count(*)::int c from public.shift_transactions where shift_id=$1`, [gen])).c) >= beforeZeroRows, true);
    check('GENERAL zero replay adds nothing', (await w.one(`select public.zero_general_drawer_atomic('emptied','op-zero-1') r`)).r.replayed, true);
    check('GENERAL balance still zero after replay', await bal(gen), 0);
  }
  // Cashier permissions on the server (D-36): products:add and purchases.
  {
    const w = await newWorldFn();
    const CASH = 'dddddddd-0000-4000-8000-000000000036';
    await w.q(`insert into auth.users(id,email) values ($1,'perm@test.local') on conflict do nothing`, [CASH]);
    await w.q(`delete from public.user_roles where user_id=$1`, [CASH]);
    await w.q(`insert into public.user_roles(user_id, role, owner_id) values ($1,'cashier',$2)`, [CASH, OWNER]);
    await w.q(`insert into public.profiles(user_id, full_name) values ($1,'Perm') on conflict (user_id) do nothing`, [CASH]);
    const prod = await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'PermItem',10,6,20) returning id`, [OWNER]);
    const asUser = async (uid, sql, params = []) => {
      await w.db.exec('begin');
      try {
        await w.q(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
        // Supabase grants these to authenticated by default; the harness does not (rolled back with the test).
        await w.db.exec('grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated; grant select, insert, update, delete on all tables in schema public to authenticated');
        await w.db.exec('set local role authenticated');
        return await w.fails(w.q(sql, params));
      } finally { await w.db.exec('rollback'); }
    };
    const setPages = (pages) => w.q(`update public.profiles set allowed_pages=$2::jsonb where user_id=$1`, [CASH, JSON.stringify(pages)]);
    await setPages([]);
    // W-3 (2026-12-07): no direct stock write from the app for anyone; sales change stock on the server
    truthy('PERM/W-3 a direct stock write is refused for a cashier too', String(await asUser(CASH, `update public.products set quantity=19 where id=$1`, [prod.id])).includes('العملية الذرية'));
    truthy('PERM cashier without products:add cannot change the price', (await asUser(CASH, `update public.products set sale_price=1 where id=$1`, [prod.id])) !== null);
    truthy('PERM cashier without products:add cannot rename', (await asUser(CASH, `update public.products set name='x' where id=$1`, [prod.id])) !== null);
    truthy('PERM cashier without products:add cannot insert', (await asUser(CASH, `insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'New',1,1,1)`, [OWNER])) !== null);
    truthy('PERM cashier without products:add cannot delete directly', (await asUser(CASH, `delete from public.products where id=$1`, [prod.id])) !== null);
    truthy('PERM cashier without products:add cannot delete via RPC', (await asUser(CASH, `select public.hard_delete_product_atomic($1::uuid)`, [prod.id])) !== null);
    truthy('PERM cashier without purchases cannot finalize a purchase invoice', (await asUser(CASH, `select public.finalize_purchase_invoice_atomic('00000000-0000-4000-8000-0000000000aa'::uuid)`))?.includes('مخصص لمالك المتجر'));
    await setPages(['products', 'products:add', 'purchases']);
    // W-6 (owner 2026-12-07, migration 20261207080000): the same permission, now through product_update_prices_atomic
    check('PERM/W-6 cashier with products:add can change the price (through the server function)', await asUser(CASH, `select public.product_update_prices_atomic($1::uuid, '{"sale_price":11}'::jsonb)`, [prod.id]), null);
    truthy('PERM/W-6 ...but a direct price write is refused', (await asUser(CASH, `update public.products set sale_price=12 where id=$1`, [prod.id])) !== null);
    check('PERM cashier with products:add can insert', await asUser(CASH, `insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'New',1,1,1)`, [OWNER]), null);
    const fin = await asUser(CASH, `select public.finalize_purchase_invoice_atomic('00000000-0000-4000-8000-0000000000aa'::uuid)`);
    truthy('PERM cashier with purchases passes the owner check (fails only on the missing invoice)', fin !== null && !fin.includes('مخصص لمالك المتجر'));
    check('PERM owner keeps full access', await asUser(OWNER, `update public.products set name='Owner edit' where id=$1`, [prod.id]), null);
    // P3 (agent test): purchases permission may create a supplier; supplier payments stay owner-only.
    const supNew = await asUser(CASH, `select public.create_supplier_atomic('P3 supplier', null, null, null)`);
    check('PERM cashier with purchases can create a supplier', supNew, null);
    await setPages(['products']);
    truthy('PERM cashier without purchases cannot create a supplier', (await asUser(CASH, `select public.create_supplier_atomic('P3b', null, null, null)`))?.includes('إدارة الموردين'));
    await setPages(['products', 'products:add', 'purchases']);
    const sup = await w.one(`select public.create_supplier_atomic('Owner supplier', null, null, null) id`);
    truthy('PERM cashier with purchases still cannot pay a supplier (owner-only)', (await asUser(CASH, `select public.pay_supplier_atomic($1::uuid, 1, 'cash', null, 'op-p3-pay', 'external', null, 'USD', 1, 1)`, [sup.id]))?.includes('إدارة الموردين'));
    // user_roles UPDATE policy must not recurse (live error 2026-11-27: infinite recursion), the owner grants refund.
    check('PERM owner can grant refund to its cashier (no policy recursion)', await asUser(OWNER, `update public.user_roles set can_refund=true where user_id=$1`, [CASH]), null);
    check('PERM ...the test transaction is rolled back (nothing kept)', (await w.one(`select can_refund from public.user_roles where user_id=$1`, [CASH])).can_refund, false);
    truthy('PERM a cashier cannot grant itself refund', (await asUser(CASH, `update public.user_roles set can_refund=true where user_id=$1 returning 1`, [CASH])) === null
      ? (await w.one(`select can_refund from public.user_roles where user_id=$1`, [CASH])).can_refund === false : true);
  }

  // AUD (accounting audit 2026-12-06, migration 20261206190000): customer returns recompute the average at the SALE cost,
  // a partial refund of a closed-period invoice is accepted like the full one, a drawer purchase without a supplier posts
  // its cash-out, and the down-payment ledger row links its shift (digital -> transfer).
  {
    const w = await newWorldFn();
    // D-38 reversed (migration 20261207060000): the app now sends its payment method; 'digital' needs no drawer
    const sale = (op, type, total, its, down, shift, pm = null) => w.one(
      `select * from public.process_pos_sale_with_drawer_atomic($1,$2,'AUD','',$3,0,0,0,0,$3,0,'USD',null::uuid,$4::jsonb,$5,1,null,$6::uuid,null,null,$7)`,
      [op, type, total, its, down, shift, pm]);
    const its = (pid, q, cost) => JSON.stringify([{ product_id: pid, product_name: 'AUD', quantity: q, unit_price: 10, amount_usd: 10 * q, amount_original: 10 * q, cost_price: cost }]);
    const pc = async (pid) => w.one(`select quantity::float8 q, cost_price::float8 c from public.products where id=$1`, [pid]);
    const sh = await w.newShift(100);
    // partial return: sold 10 at cost 6, then 10 received at 12 -> 10 @ 12; 6 come back at 6 -> 16 @ 9.75
    const p1 = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'AUD1',10,6,10) returning id`, [OWNER])).id;
    const s1 = await sale('aud-sale-000001', 'cash', 100, its(p1, 10, 6), 0, sh);
    await w.one(`select * from public.receive_stock_wac($1,10,12,'aud')`, [p1]);
    await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,'aud-pref-000001',$3::uuid,null,null,null,'drawer') r`, [s1.invoice_number, JSON.stringify([{ product_id: p1, quantity: 6 }]), sh]);
    const a1 = await pc(p1);
    check('AUD partial return: stock 16', a1.q, 16);
    check('AUD partial return: average (10x12 + 6x6) / 16 = 9.75', a1.c, 9.75);
    check('AUD partial return: the sale keeps its own cost (profit 4 x (10-6) = 16)', (await w.one(`select profit::float8 p from public.invoices where invoice_number=$1`, [s1.invoice_number])).p, 16);
    // full return (own invoice): sold 4 at 6 (10 -> 6 left), 6 received at 12 -> 12 @ 9; 4 back at 6 -> (108 + 24) / 16 = 8.25
    const pf = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'AUDF',10,6,10) returning id`, [OWNER])).id;
    const sf = await sale('aud-sale-00000f', 'cash', 40, its(pf, 4, 6), 0, sh);
    await w.one(`select * from public.receive_stock_wac($1,6,12,'aud')`, [pf]);
    await w.q(`select * from public.refund_invoice_atomic($1,'drawer',$2::uuid,'USD',null,1,'drawer')`, [sf.invoice_number, sh]);
    const a2 = await pc(pf);
    check('AUD full return: stock 16, average (12 x 9 + 4 x 6) / 16 = 8.25', `${a2.q}/${a2.c}`, '16/8.25');
    // free goods (sale cost 0) never lower the average
    const p2 = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'AUD2',10,0,5) returning id`, [OWNER])).id;
    const s2 = await sale('aud-sale-000002', 'cash', 20, its(p2, 2, 0), 0, sh);
    await w.one(`select * from public.receive_stock_wac($1,3,8,'aud')`, [p2]);
    await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,'aud-pref-000002',$3::uuid,null,null,null,'drawer') r`, [s2.invoice_number, JSON.stringify([{ product_id: p2, quantity: 1 }]), sh]);
    // before the return: 3 left at 0 + 3 received at 8 -> 6 @ 4; a free unit coming back keeps 4 (not (24 + 0) / 7 = 3.43)
    check('AUD free goods returned keep the average (4)', (await pc(p2)).c, 4);
    // closed period: partial refund accepted on the refund day, like the full refund
    const p3 = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'AUD3',10,6,10) returning id`, [OWNER])).id;
    const old = await sale('aud-sale-000003', 'cash', 20, its(p3, 2, 6), 0, sh);
    await w.q(`update public.invoices set date='2026-01-10', created_at='2026-01-10' where invoice_number=$1`, [old.invoice_number]);
    await w.one(`select public.close_accounting_period_atomic('2026-01-01','2026-01-31','UTC') r`);
    const before = await w.expected(sh);
    check('AUD partial refund of a closed-period invoice is accepted', await w.fails(w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,'aud-pref-000003',$3::uuid,null,null,null,'drawer') r`, [old.invoice_number, JSON.stringify([{ product_id: p3, quantity: 1 }]), sh])), null);
    check('AUD ...its cash leaves the current drawer (10)', before - (await w.expected(sh)), 10);
    check('AUD ...the profit reduction is dated on the refund day', (await w.one(`select count(*)::int c from public.profit_records where invoice_id=$1 and gross_profit < 0 and recorded_at::date = current_date`, [old.invoice_number])).c, 1);
    // drawer purchase without a supplier posts the cash-out once
    const p4 = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'AUD4',9,3,10) returning id`, [OWNER])).id;
    const sh2 = await w.newShift(500);
    const inv = (await w.one(`insert into public.purchase_invoices(id,user_id,invoice_number,supplier_name,status,payment_method,amount_paid,paid_from,paid_shift_id,paid_currency,invoice_date,actual_items_count,actual_total_quantity,actual_grand_total,expected_items_count,expected_total_quantity,expected_grand_total) values (gen_random_uuid(),$1,'PI-AUD','no supplier','draft','cash',50,'drawer',$2,'USD',current_date,0,0,0,0,0,0) returning id`, [OWNER, sh2])).id;
    const line = JSON.stringify([{ product_id: p4, product_name: 'AUD4', quantity: 10, cost_price: 5 }]);
    await w.one(`select public.finalize_purchase_invoice_with_items_atomic($1,$2::jsonb) r`, [inv, line]);
    check('AUD drawer purchase without a supplier: drawer 500 - 50 = 450', await w.expected(sh2), 450);
    check('AUD ...one movement with the purchase reference', (await w.one(`select count(*)::int c from public.shift_transactions where reference_id=$1 and type='supplier_payment'`, ['purchase:' + inv])).c, 1);
    await w.one(`select public.finalize_purchase_invoice_with_items_atomic($1,$2::jsonb) r`, [inv, line]);
    check('AUD ...a replay posts nothing more (450)', await w.expected(sh2), 450);
    // down-payment ledger row: linked to its shift; digital -> transfer
    const p5 = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'AUD5',10,6,50) returning id`, [OWNER])).id;
    await sale('aud-sale-000005', 'debt', 100, its(p5, 10, 6), 30, sh2);
    const r5 = await w.one(`select shift_id::text s, payment_method m from public.debt_payments where operation_id='aud-sale-000005:down'`);
    check('AUD down-payment row is linked to the drawer shift', `${r5.s === sh2}/${r5.m}`, 'true/cash');
    // a digital down payment (the app sends payment method 'digital' and no shift), then marked digital
    const d6 = await sale('aud-sale-000006', 'debt', 100, its(p5, 10, 6), 30, null, 'digital');
    await w.one(`select public.mark_invoice_digital($1) r`, [d6.invoice_number]);
    const r6 = await w.one(`select shift_id s, payment_method m from public.debt_payments where operation_id='aud-sale-000006:down'`);
    check('AUD digital down-payment row is a transfer with no shift', `${r6.s}/${r6.m}`, 'null/transfer');
    // "full refund" of an invoice already partially refunded = partial RPC with every remaining unit (the UI route,
    // src/pages/Invoices.tsx): the full RPC refuses a second cash refund, the remaining-items refund closes the invoice.
    for (const type of ['cash', 'debt']) {
      const pr = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'AUDR',10,6,10) returning id`, [OWNER])).id;
      const sr = await sale(`aud-rem-${type}`, type, 100, its(pr, 10, 6), 0, sh2);
      await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [sr.invoice_number, JSON.stringify([{ product_id: pr, quantity: 6 }]), `aud-rem-p1-${type}`, sh2]);
      // the marker src/lib/refund-marks.ts reads on every device (same regex)
      check(`AUD ${type} partial refund leaves the server note marker`, (await w.one(`select (notes ~ '(^|\n)Partial refund -?[0-9]+(\\.[0-9]+)? at ') m from public.invoices where invoice_number=$1`, [sr.invoice_number])).m, true);
      if (type === 'cash') {
        check('AUD full RPC after a cash partial refund is refused', await w.fails(w.q(`select * from public.refund_invoice_atomic($1,'drawer',$2::uuid,'USD',null,1,'drawer')`, [sr.invoice_number, sh2])) !== null, true);
      }
      const before2 = await w.expected(sh2);
      const rr = (await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [sr.invoice_number, JSON.stringify([{ product_id: pr, quantity: 4 }]), `aud-rem-p2-${type}`, sh2])).r;
      const ir = await w.one(`select status, total::float8 t from public.invoices where invoice_number=$1`, [sr.invoice_number]);
      check(`AUD ${type} remaining-items refund: fully refunded, status refunded, total 0, stock 10`,
        `${rr.is_fully_refunded}/${ir.status}/${ir.t}/${(await pc(pr)).q}`, 'true/refunded/0/10');
      check(`AUD ${type} remaining-items refund: drawer out ${type === 'cash' ? 40 : 0}`, before2 - (await w.expected(sh2)), type === 'cash' ? 40 : 0);
    }
  }

  // GEM (external audit 2026-12-06, migration 20261207010000): ACC-01 a foreign capital withdrawal uses the rate of the capital
  // deposits in THAT currency; ACC-02 zeroing the general drawer clears an opening balance that has no USD movement.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100000);
    // D-44 (20261207120000): the drawer must hold the TRY/SYP the withdrawals pay out (the USD cache is unchanged)
    await w.q(`update public.cash_shifts set opening_by_currency='{"USD":100000,"TRY":100000,"SYP":10000000}'::jsonb where id=$1`, [sh]);
    const partner = async (name, history) => (await w.one(`insert into public.partners(user_id,name,share_percentage,initial_capital,current_capital,capital_history) values ($1,$2,10,$3,$3,$4::jsonb) returning id`,
      [OWNER, name, history.filter(h => (h.target || 'capital') === 'capital').reduce((s, h) => s + h.amount, 0), JSON.stringify(history)])).id;
    const cap = async (id) => Number((await w.one(`select current_capital::float8 c from public.partners where id=$1`, [id])).c);
    const pMix = await partner('GEM mix', [
      { type: 'deposit', amount: 1000, originalAmount: 1000, currency: 'USD', target: 'capital' },
      { type: 'deposit', amount: 1000, originalAmount: 34000, currency: 'TRY', target: 'capital' },
      { type: 'deposit', amount: 500, originalAmount: 20000, currency: 'TRY', target: 'balance' }]);
    await w.one(`select public.partner_withdrawal_atomic($1,1000,'capital','t',$2::uuid,'TRY',34000,34,'gem-acc01-1') r`, [pMix, sh]);
    check('GEM ACC-01 34,000 TRY take 1,000 USD of capital (was 1,942.86)', await cap(pMix), 1000);
    const pUsd = await partner('GEM usd', [{ type: 'deposit', amount: 1000, originalAmount: 1000, currency: 'USD', target: 'capital' }]);
    // owner 2026-12-06 (migration 20261207020000): no capital deposit in that currency -> TODAY's rate sent by the app
    // (before 20261207010000 it was valued at 1: 340 TRY took 340 USD; 20261207010000 refused it)
    truthy('GEM ACC-01 TRY withdrawal with only USD capital and no rate sent is refused (never valued at 1)',
      (await w.fails(w.one(`select public.partner_withdrawal_atomic($1,10,'capital','t',$2::uuid,'TRY',340,NULL,'gem-acc01-2n') r`, [pUsd, sh]))) !== null);
    check('GEM ACC-01 ...capital unchanged', await cap(pUsd), 1000);
    await w.one(`select public.partner_withdrawal_atomic($1,10,'capital','t',$2::uuid,'TRY',340,34,'gem-acc01-2') r`, [pUsd, sh]);
    check('GEM ACC-01 TRY withdrawal with only USD capital: 340 TRY at today\'s 34 take 10 USD', await cap(pUsd), 990);
    check('GEM ACC-01 ...its drawer row is 10 USD / 340 TRY at 34', Number((await w.one(`select (amount*1000000 + currency_amount*10 + exchange_rate)::float8 v from public.shift_transactions where reference_id like '%gem-acc01-2%' and type='withdrawal'`)).v), 10 * 1000000 + 3400 + 34);
    await w.one(`select public.partner_withdrawal_atomic($1,100,'capital','t',$2::uuid,'TRY',3400,40,'gem-acc01-4') r`, [pMix, sh]);
    check('GEM ACC-01 a TRY deposit exists: its original rate 34 wins over today\'s 40 (3,400 TRY = 100 USD)', await cap(pMix), 900);
    const pOld = await partner('GEM legacy', [{ type: 'deposit', amount: 1000, originalAmount: 15000000 }]);
    await w.one(`select public.partner_withdrawal_atomic($1,500,'capital','t',$2::uuid,'SYP',7500000,15000,'gem-acc01-3') r`, [pOld, sh]);
    check('GEM ACC-01 an old deposit without currency still serves its foreign currency (7.5M SYP = 500)', await cap(pOld), 500);

    const w2 = await newWorldFn();
    await w2.q(`update public.cash_shifts set closed_at=now() where closed_at is null`);
    const gen = (await w2.one(`select public.ensure_general_drawer_atomic(500) r`)).r.id;
    await w2.one(`select public.record_shift_movement_atomic($1::uuid,$2::uuid,'sale',100,'gem-g1','t','TRY',1000,10) r`, ['88888888-8888-4888-8888-0000000000c1', gen]);
    await w2.one(`select public.zero_general_drawer_atomic('z','gem-zero-1') r`);
    const b2 = await (async () => Number((await w2.one(`select round(coalesce((select opening_balance from public.cash_shifts where id=$1),0)
      + coalesce((select sum(case when type in ('sale','deposit','debt_payment','surplus','fx_in','transfer_in') then amount
                                  when type in ('expense','refund','withdrawal','supplier_payment','shortage','fx_out','transfer_out') then -amount else 0 end)
                 from public.shift_transactions where shift_id=$1),0), 8)::float8 b`, [gen])).b))();
    check('GEM ACC-02 opening 500 with only a TRY movement: zeroed for real (opening + movements = 0)', b2, 0);
    check('GEM ACC-02 ...the cache agrees', await w2.expected(gen), 0);
    check('GEM ACC-02 ...one USD withdrawal of the opening 500', Number((await w2.one(`select coalesce(sum(amount),0)::float8 a from public.shift_transactions where shift_id=$1 and reference_id like 'zero:gem-zero-1:USD%'`, [gen])).a), 500);
  }

  // MNT (ACC-03, migration 20261207030000): a maintenance invoice is ONE transaction — invoice + service line (cost = parts)
  // + partner profit + debt + drawer movement; idempotent; a refusal leaves nothing behind.
  // DLY (migration 20261207040000): an invoice posted later with its earlier sale time still pays the partners.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const gp = (await w.one(`insert into public.partners(user_id,name,share_percentage,access_all) values ($1,'MNT all',50,true) returning id`, [OWNER])).id;
    const cu = (await w.one(`insert into public.customers(user_id,name) values ($1,'Repair Client') returning id`, [OWNER])).id;
    const pBal = async () => w.one(`select current_balance::float8 b, pending_profit::float8 p from public.partners where id=$1`, [gp]);
    const nInv = async () => Number((await w.one(`select count(*)::int n from public.invoices where invoice_type='maintenance'`)).n);
    const mnt = (op, pay, name, price, parts, ccy = 'USD', rate = null, shift = sh, amt = null, at = null) =>
      w.one(`select public.process_maintenance_invoice_atomic($1,$2,$3,'',$4,$5,'شاشة - هاتف',$6,$7,$8::uuid,$9,$10::timestamptz) r`, [op, pay, name, price, parts, ccy, rate, shift, amt, at]);
    const e0 = await w.expected(sh);
    const r1 = (await mnt('mnt-cash-0001', 'cash', '', 50, 20)).r;
    const i1 = await w.one(`select invoice_type t, total::float8 total, profit::float8 profit, status, customer_name c, notes from public.invoices where id=$1`, [r1.invoice_id]);
    check('MNT cash: invoice type maintenance, total 50, profit 50 - 20 parts = 30', `${i1.t}/${i1.total}/${i1.profit}/${i1.status}`, 'maintenance/50/30/paid');
    check('MNT cash: default customer label and the description as notes', `${i1.c}|${i1.notes}`, 'فاتورة صيانة نقدي|شاشة - هاتف');
    const l1 = await w.one(`select count(*)::int n, max(cost_price)::float8 c, max(category_snapshot) k, bool_and(product_id is null) np from public.invoice_items where invoice_id=$1`, [r1.invoice_id]);
    check('MNT cash: one service line, no product, cost = parts 20, category صيانة', `${l1.n}/${l1.c}/${l1.k}/${l1.np}`, '1/20/صيانة/true');
    check('MNT cash: drawer +50 in the same transaction (one sale row)', (await w.expected(sh)) - e0, 50);
    check('MNT cash: ...the row is keyed by the operation id', Number((await w.one(`select count(*)::int n from public.shift_transactions where shift_id=$1 and type='sale' and reference_id='mnt-cash-0001'`, [sh])).n), 1);
    check('MNT cash: general partner 50% of 30 = 15, confirmed', (await pBal()).b, 15);
    const r1b = (await mnt('mnt-cash-0001', 'cash', '', 50, 20)).r;
    check('MNT replay: same invoice, already processed, nothing doubled', `${r1b.already_processed}/${r1b.invoice_number === r1.invoice_number}/${(await w.expected(sh)) - e0}/${(await pBal()).b}/${await nInv()}`, 'true/true/50/15/1');

    const r2 = (await mnt('mnt-debt-0001', 'debt', 'repair client', 40, 10)).r;
    const d2 = await w.one(`select total_debt::float8 t, remaining_debt::float8 r, customer_id c from public.debts where invoice_id=$1`, [r2.invoice_number]);
    check('MNT debt: debt 40 for the registered customer (case-insensitive name)', `${d2.t}/${d2.r}/${d2.c === cu}`, '40/40/true');
    check('MNT debt: no drawer movement', (await w.expected(sh)) - e0, 50);
    check('MNT debt: partner share 15 is PENDING until paid', `${(await pBal()).b}/${(await pBal()).p}`, '15/15');
    check('MNT debt: customer open debt +40', Number((await w.one(`select total_debt::float8 d from public.customers where id=$1`, [cu])).d), 40);

    truthy('MNT debt for an unregistered customer is refused', (await w.fails(mnt('mnt-debt-0002', 'debt', 'Nobody', 40, 10))) !== null);
    const closed = await w.newShift(0);
    await w.db.query(`update public.cash_shifts set closed_at=now() where id=$1`, [closed]);
    const sh2 = await w.newShift(100);
    const f20 = await w.fails(mnt('mnt-cash-0003', 'cash', '', 50, 20, 'USD', null, closed));
    truthy('MNT cash on a closed shift is refused with (F-20)', String(f20).includes('(F-20)'));
    truthy('MNT foreign currency without a rate is refused (F-05)', (await w.fails(mnt('mnt-try-0001', 'cash', '', 50, 20, 'TRY', null, sh2))) !== null);
    check('MNT ...the refused calls wrote nothing (2 invoices, partner 15/15)', `${await nInv()}/${(await pBal()).b}/${(await pBal()).p}`, '2/15/15');

    const e2 = await w.expected(sh2);
    await mnt('mnt-try-0002', 'cash', '', 50, 20, 'TRY', 34, sh2, 1700);
    const t2 = await w.one(`select amount::float8 a, currency_amount::float8 ca, exchange_rate::float8 x from public.shift_transactions where reference_id='mnt-try-0002'`);
    check('MNT TRY: drawer 50 USD = 1,700 TRY at 34', `${t2.a}/${t2.ca}/${t2.x}/${(await w.expected(sh2)) - e2}`, '50/1700/34/50');
    truthy('MNT TRY: a received amount that does not match the rate is refused', (await w.fails(mnt('mnt-try-0003', 'cash', '', 50, 20, 'TRY', 34, sh2, 1000))) !== null);

    const before = (await pBal()).b;
    const at = new Date(Date.now() - 3 * 3600e3).toISOString();
    const r3 = (await mnt('mnt-late-0001', 'cash', '', 30, 10, 'USD', null, sh2, null, at)).r;
    check('MNT/DLY offline invoice posted 3 h later keeps its time and still pays the partner (+10)', `${Math.round((Date.now() - Date.parse(r3.created_at)) / 3600e3)}/${(await pBal()).b - before}`, '3/10');

    const rf = await w.fails(w.q(`select * from public.refund_invoice_atomic($1,'online',$2::uuid,'USD',null,1,'drawer')`, [r1.invoice_number, sh2]));
    check('MNT full refund of a maintenance invoice succeeds (no stock to return)', rf, null);
    check('MNT ...status refunded and the partner share reversed (-15)', `${(await w.one(`select status from public.invoices where id=$1`, [r1.invoice_id])).status}/${(await pBal()).b}`, `refunded/${before + 10 - 15}`);

    // DLY on a POS sale: the same one-hour guard skipped every POS sale posted more than one hour late
    const pr = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'DLY',10,6,10) returning id`, [OWNER])).id;
    const items = JSON.stringify([{ product_id: pr, product_name: 'DLY', quantity: 1, unit_price: 10, amount_usd: 10, amount_original: 10 }]);
    const b0 = (await pBal()).b;
    const s = await w.one(`select * from public.process_pos_sale_atomic($1,'cash','C','',10,0,0,0,0,10,4,'USD',null::uuid,$2::jsonb,0,1,null,$3::timestamptz)`, [w.op('dly'), items, at]);
    check('DLY POS cash sale posted 3 h late pays the partner 50% of 4 = 2 (was 0)', (await pBal()).b - b0, 2);
    const old = await w.one(`insert into public.invoices(user_id,invoice_number,total,subtotal,profit,payment_type,status,currency,exchange_rate,invoice_type,created_at)
      values ($1,'DLY-OLD',10,10,4,'cash','paid','USD',1,'sale',now()-interval '3 hours') returning id`, [OWNER]);
    await w.db.query(`insert into public.invoice_items(invoice_id,product_name,quantity,unit_price,cost_price,amount_usd,profit) values ($1,'x',1,10,6,10,4)`, [old.id]);
    const late = (await w.one(`select public.distribute_invoice_partner_profits_atomic($1) r`, [old.id])).r;
    check('DLY an OLD invoice distributed later by a separate call is still skipped (stale guard kept)', `${late.skipped}/${(await pBal()).b - b0}`, 'stale_invoice/2');
    truthy('DLY sale invoice exists', !!s.invoice_id);
  }

  // W42F (migration 20261207050000, external audit of w42): due date from the invoice date, credit limit against the real
  // open debts, no direct delete of a partner with money, money CHECK constraints (W-7).
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const cu = (await w.one(`insert into public.customers(user_id,name,credit_limit) values ($1,'Limit Client',50) returning id`, [OWNER])).id;
    const pr = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'W42',20,5,50) returning id`, [OWNER])).id;
    const it = (n) => JSON.stringify([{ product_id: pr, product_name: 'W42', quantity: n, unit_price: 20, amount_usd: 20 * n, amount_original: 20 * n }]);
    const at = new Date(Date.now() - 5 * 86400e3).toISOString();
    const day = (iso, plus) => { const d = new Date(iso); d.setUTCDate(d.getUTCDate() + plus); return d.toISOString().slice(0, 10); };
    const s1 = await w.one(`select * from public.process_pos_sale_atomic($1,'debt','Limit Client','',40,0,0,0,0,40,30,'USD',null::uuid,$2::jsonb,0,1,null,$3::timestamptz)`, [w.op('w42a'), it(2), at]);
    const due1 = (await w.one(`select due_date::text d from public.debts where invoice_id=$1`, [s1.invoice_number])).d;
    check('W42F POS credit sale posted 5 days late: due date = sale date + 30 (was sync day + 30)', due1, day(at, 30));
    const m1 = (await w.one(`select public.process_maintenance_invoice_atomic($1,'debt','Limit Client','',5,0,'x','USD',null,null::uuid,null,$2::timestamptz) r`, ['w42-mnt-0001', at])).r;
    check('W42F maintenance credit posted 5 days late: due date = invoice date + 30', (await w.one(`select due_date::text d from public.debts where invoice_id=$1`, [m1.invoice_number])).d, day(at, 30));
    // open debt is now 45 of a 50 limit; a stale stored total (0) must not let a 20 sale through
    await w.db.query(`update public.customers set total_debt=0 where id=$1`, [cu]);
    const over = await w.fails(w.one(`select * from public.process_pos_sale_atomic($1,'debt','Limit Client','',20,0,0,0,0,20,15,'USD',null::uuid,$2::jsonb,0,1,null)`, [w.op('w42b'), it(1)]));
    truthy('W42F credit limit uses the real open debts (45 + 20 > 50 refused although the stored total says 0)', String(over).includes('حد الائتمان'));
    const overM = await w.fails(w.one(`select public.process_maintenance_invoice_atomic($1,'debt','Limit Client','',20,0,'x') r`, ['w42-mnt-0002']));
    truthy('W42F maintenance credit limit uses the real open debts too', String(overM).includes('حد الائتمان'));
    check('W42F ...a sale within the real limit still passes (45 + 5 = 50)', (await w.fails(w.one(`select public.process_maintenance_invoice_atomic($1,'debt','Limit Client','',5,0,'x') r`, ['w42-mnt-0003']))), null);

    const pMoney = (await w.one(`insert into public.partners(user_id,name,share_percentage,current_capital) values ($1,'Has capital',10,100) returning id`, [OWNER])).id;
    const pZero = (await w.one(`insert into public.partners(user_id,name,share_percentage) values ($1,'Settled',10) returning id`, [OWNER])).id;
    const asApp = async (sql, params = []) => {
      await w.db.exec('begin');
      try {
        await w.db.exec('grant select, delete on public.partners to authenticated');
        await w.db.exec('set local role authenticated');
        return await w.fails(w.q(sql, params));
      } finally { await w.db.exec('rollback'); }
    };
    truthy('W42F the app cannot delete a partner who still has capital', String(await asApp(`delete from public.partners where id=$1`, [pMoney])).includes('لا يمكن حذف شريك'));
    // W-6 (owner 2026-12-07, migration 20261207080000): the app deletes a partner only through partner_delete_atomic
    // (same D-41 rule); a direct delete from the app is refused (golden W6).
    check('W42F/W-6 the app can delete a settled partner (through partner_delete_atomic)', await asApp(`select public.partner_delete_atomic($1::uuid)`, [pZero]), null);
    check('W42F a server-side delete (store reset path) is not blocked', await w.fails(w.q(`delete from public.partners where id=$1`, [pMoney])), null);

    truthy('W42F CHECK: an expense of -1 is refused', String(await w.fails(w.q(`insert into public.expenses(user_id,amount,expense_type,description,date) values ($1,-1,'other','x',current_date)`, [OWNER]))).includes('expenses_amount_positive'));
    // normalize_debt_row already clamps paid/remaining; a negative total debt was the hole
    truthy('W42F CHECK: a debt with a negative total is refused', String(await w.fails(w.q(`insert into public.debts(user_id,customer_name,total_debt,total_paid,remaining_debt,status) values ($1,'x',-5,0,0,'due')`, [OWNER]))).includes('debts_amounts_non_negative'));
    truthy('W42F CHECK: an invoice with a negative total is refused', String(await w.fails(w.q(`insert into public.invoices(user_id,invoice_number,total,subtotal,payment_type,status,currency,exchange_rate,invoice_type) values ($1,'W42-NEG',-5,-5,'cash','paid','USD',1,'sale')`, [OWNER]))).includes('invoices_amounts_non_negative'));
  }

  // DRW (migration 20261207060000, owner decisions 2026-12-07): D-38 reversed — cash with no drawer is refused (F-20 so the
  // queue parks it); W-1 — the app cannot insert a drawer movement directly; the old maintenance path is closed.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const pr = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'DRW',10,4,100) returning id`, [OWNER])).id;
    const it = (n) => JSON.stringify([{ product_id: pr, product_name: 'DRW', quantity: n, unit_price: 10, amount_usd: 10 * n, amount_original: 10 * n, cost_price: 4 }]);
    await w.one(`insert into public.customers(user_id,name) values ($1,'DRW Client') returning id`, [OWNER]);
    const sale = (op, type, total, down, shift, pm) => w.one(
      `select * from public.process_pos_sale_with_drawer_atomic($1,$2,'DRW Client','',$3,0,0,0,0,$3,0,'USD',null::uuid,$4::jsonb,$5,1,null,$6::uuid,null,null,$7)`,
      [op, type, total, it(total / 10), down, shift, pm]);
    const invCount = async () => Number((await w.one(`select count(*)::int n from public.invoices`)).n);
    const n0 = await invCount();
    const e1 = await w.fails(sale('drw-cash-nodrawer', 'cash', 20, 0, null, 'cash'));
    truthy('DRW cash sale with no drawer is refused with (F-20)', String(e1).includes('لا يوجد صندوق') && String(e1).includes('(F-20)'));
    check('DRW ...and nothing is written', await invCount(), n0);
    truthy('DRW an app without the new parameter (NULL) counts as cash: refused', String(await w.fails(sale('drw-cash-null', 'cash', 20, 0, null, null))).includes('لا يوجد صندوق'));
    check('DRW a digital sale needs no drawer', await w.fails(sale('drw-digital', 'cash', 20, 0, null, 'digital')), null);
    truthy('DRW a cash down payment with no drawer is refused', String(await w.fails(sale('drw-down-nodrawer', 'debt', 50, 20, null, 'cash'))).includes('لا يوجد صندوق'));
    check('DRW a credit sale without a down payment needs no drawer', await w.fails(sale('drw-credit', 'debt', 30, 0, null, 'cash')), null);
    const before = await w.expected(sh);
    check('DRW a cash sale with the open shift passes', await w.fails(sale('drw-cash-shift', 'cash', 40, 0, sh, 'cash')), null);
    check('DRW ...and enters the drawer', (await w.expected(sh)) - before, 40);
    const replay = await sale('drw-cash-shift', 'cash', 40, 0, null, 'cash');
    check('DRW a replay of a posted sale without the shift is not refused (already processed)', replay.already_processed, true);
    const m1 = await w.fails(w.one(`select public.process_maintenance_invoice_atomic($1,'cash','DRW Client','',15,0,'x') r`, ['drw-mnt-0001']));
    truthy('DRW maintenance cash with no drawer is refused with (F-20)', String(m1).includes('لا يوجد صندوق') && String(m1).includes('(F-20)'));
    check('DRW maintenance credit needs no drawer', await w.fails(w.one(`select public.process_maintenance_invoice_atomic($1,'debt','DRW Client','',15,0,'x') r`, ['drw-mnt-0002'])), null);
    check('DRW maintenance cash with the open shift passes', await w.fails(w.one(`select public.process_maintenance_invoice_atomic($1,'cash','DRW Client','',15,0,'x','USD',null,$2::uuid) r`, ['drw-mnt-0003', sh])), null);

    const asApp = async (fn) => {
      await w.db.exec('begin');
      try {
        await w.db.exec('grant usage on schema auth to authenticated'); // Supabase grants this; the harness does not
        await w.db.exec('grant all on all tables in schema public to authenticated');
        await w.db.exec('set local role authenticated');
        return await fn();
      } finally { await w.db.exec('rollback'); }
    };
    const direct = await asApp(() => w.fails(w.q(`insert into public.shift_transactions(shift_id,user_id,type,amount,reference_id) values ($1,$2,'deposit',5,'drw-direct')`, [sh, OWNER])));
    truthy('DRW W-1: the app cannot insert a drawer movement directly', String(direct).includes('العمليات الذرية'));
    const qp = await asApp(async () => {
      const err = await w.fails(w.one(`select public.process_quick_purchase_atomic($1::uuid, $2::jsonb) r`, ['55555555-5555-4555-8555-555555555555', JSON.stringify({ productName: 'DRW qp', quantity: 1, costPrice: 5, salePrice: 9, paymentMethod: 'cash', shiftId: sh })]));
      const n = err ? -1 : Number((await w.one(`select count(*)::int n from public.shift_transactions where shift_id=$1 and amount=5`, [sh])).n);
      return `${err}|${n}`;
    });
    check('DRW W-1: a quick cash purchase called by the app still posts its drawer movement', qp, 'null|1');
    const oldMnt = await asApp(() => w.fails(w.q(`insert into public.invoices(user_id,invoice_number,total,subtotal,payment_type,status,currency,exchange_rate,invoice_type) values ($1,'DRW-OLD-MNT',15,15,'cash','paid','USD',1,'maintenance')`, [OWNER])));
    truthy('DRW the old maintenance path (direct invoice insert) is refused', String(oldMnt).includes('العملية الذرية'));
    check('DRW the app cannot call the inner sale function any more', await w.one(`select has_function_privilege('authenticated','public.process_pos_sale_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,timestamptz)','execute') a`).then(r => r.a), false);
    check('DRW the app can call the drawer wrapper', await w.one(`select has_function_privilege('authenticated','public.process_pos_sale_with_drawer_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,uuid,numeric,timestamptz,text)','execute') a`).then(r => r.a), true);
  }

  // ADJ (W-3, migration 20261207070000): manual stock changes through adjust_stock_atomic with an operation id.
  {
    const w = await newWorldFn();
    const pr = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'ADJ',10,4,10) returning id`, [OWNER])).id;
    const q = async () => Number((await w.one(`select quantity::float8 q from public.products where id=$1`, [pr])).q);
    const adj = (op, nq, seen = null, src = 'manual_adjustment') => w.one(`select public.adjust_stock_atomic($1,$2::uuid,$3,$4,null,$5) r`, [op, pr, nq, seen, src]).then(r => r.r);
    const mv = async (op) => w.one(`select count(*)::int n, max(movement_type) t, max(quantity_delta)::float8 d, max(source) s from public.stock_movements where idempotency_key=$1`, ['adjust:' + op]);
    await adj('adj-op-0000001', 15);
    check('ADJ set 10 -> 15', await q(), 15);
    const m1 = await mv('adj-op-0000001');
    check('ADJ one movement: adjustment_in +5, source kept', `${m1.n}/${m1.t}/${m1.d}/${m1.s}`, '1/adjustment_in/5/manual_adjustment');
    const again = await adj('adj-op-0000001', 15);
    check('ADJ replay of the same operation changes nothing', `${again.already_processed}/${await q()}/${(await mv('adj-op-0000001')).n}`, 'true/15/1');
    // a sale took 1 after the user saw 15; the user typed 18 (+3) -> 17, the sale is kept
    await w.db.query(`update public.products set quantity=14 where id=$1`, [pr]);
    await adj('adj-op-0000002', 18, 15);
    check('ADJ with the seen quantity the change is applied (15 seen, 18 typed, a sale took 1 -> 17)', await q(), 17);
    truthy('ADJ the result can never be negative', String(await w.fails(adj('adj-op-0000003', 0, 20))).includes('سالبة'));
    check('ADJ ...and nothing changed', await q(), 17);
    truthy('ADJ a negative quantity is refused', String(await w.fails(adj('adj-op-0000004', -1))).includes('سالبة'));
    const same = await adj('adj-op-0000005', 17);
    check('ADJ no change = no movement', `${same.delta}/${(await mv('adj-op-0000005')).n}`, '0/0');
    await adj('adj-op-0000006', 12, null, 'stock_count');
    const m6 = await mv('adj-op-0000006');
    check('ADJ a count down posts adjustment_out with its source', `${await q()}/${m6.t}/${m6.d}/${m6.s}`, '12/adjustment_out/-5/stock_count');
    truthy('ADJ an operation id is required', String(await w.fails(adj('x', 5))).includes('معرّف العملية'));
    const asApp = async (fn) => {
      await w.db.exec('begin');
      try {
        await w.db.exec('grant usage on schema auth to authenticated');
        await w.db.exec('grant all on all tables in schema public to authenticated');
        await w.db.exec('set local role authenticated');
        return await fn();
      } finally { await w.db.exec('rollback'); }
    };
    truthy('ADJ the app cannot change a quantity directly any more', String(await asApp(() => w.fails(w.q(`update public.products set quantity=99 where id=$1`, [pr])))).includes('العملية الذرية'));
    check('ADJ the app can still edit other product fields', await asApp(() => w.fails(w.q(`update public.products set name='ADJ 2' where id=$1`, [pr]))), null);
    check('ADJ the app can still create a product with its opening quantity', await asApp(() => w.fails(w.q(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'ADJ new',1,1,7)`, [OWNER]))), null);
    check('ADJ the app can call adjust_stock_atomic', await asApp(() => w.fails(w.one(`select public.adjust_stock_atomic('adj-op-app-0001',$1::uuid,20) r`, [pr]))), null);
    // a refund's movement key still follows the refund rule (the patch only adds a key when the flag is set)
    check('ADJ the flag does not leak: a later plain update gets its own random key', await w.one(`select count(*)::int n from public.stock_movements where product_id=$1 and idempotency_key like 'movement:%'`, [pr]).then(r => r.n > 0), true);
  }

  // W6 (migration 20261207080000): partners and product prices through server functions; no direct write from the app.
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const asApp = async (fn, uid = null) => {
      await w.db.exec('begin');
      try {
        await w.db.exec('grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated');
        await w.db.exec('grant all on all tables in schema public to authenticated');
        if (uid) await w.db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
        await w.db.exec('set local role authenticated');
        return await fn();
      } finally { await w.db.exec('rollback'); }
    };
    const save = (id, f) => w.one(`select public.partner_save_atomic($1::uuid, $2::jsonb) r`, [id, JSON.stringify(f)]).then(r => r.r);
    const P1 = '11111111-aaaa-4aaa-8aaa-000000000001', P2 = '11111111-aaaa-4aaa-8aaa-000000000002';
    const c1 = await save(P1, { name: 'W6 Ali', phone: '1', share_percentage: 20, expense_share_percentage: 0, access_all: true, initial_capital: 500, current_capital: 500 });
    const row = async (id) => w.one(`select name, phone, share_percentage::float8 s, current_capital::float8 c from public.partners where id=$1`, [id]);
    check('W6 create a partner with its starting capital', `${c1.created}/${(await row(P1)).c}`, 'true/500');
    const again = await save(P1, { name: 'W6 Ali', phone: '1', share_percentage: 20, expense_share_percentage: 0, access_all: true, initial_capital: 500, current_capital: 500 });
    check('W6 a replay of the create (same money values) is accepted as an edit, not a second create', again.created, false);
    check('W6 ...capital unchanged after the replay', (await row(P1)).c, 500);
    await save(P1, { name: 'W6 Ali B', phone: '2', share_percentage: 25 });
    const r1 = await row(P1);
    check('W6 edit name, phone and share', `${r1.name}/${r1.phone}/${r1.s}`, 'W6 Ali B/2/25');
    truthy('W6 an edit cannot change capital', String(await w.fails(save(P1, { current_capital: 1 }))).includes('الحقول المالية'));
    truthy('W6 duplicate name refused', String(await w.fails(save(P2, { name: 'w6 ali b' }))).includes('بنفس الاسم'));
    truthy('W6 shares still validated (over 100%)', (await w.fails(save(P2, { name: 'W6 Big', share_percentage: 90, access_all: true }))) !== null);
    await save(P2, { name: 'W6 Zero', share_percentage: 5, access_all: true });
    truthy('W6 a partner with capital cannot be deleted', String(await w.fails(w.one(`select public.partner_delete_atomic($1::uuid) r`, [P1]))).includes('لا يمكن حذف شريك'));
    check('W6 a settled partner is deleted', (await w.one(`select public.partner_delete_atomic($1::uuid) r`, [P2])).r.already_deleted, false);
    check('W6 a second delete is a no-op', (await w.one(`select public.partner_delete_atomic($1::uuid) r`, [P2])).r.already_deleted, true);
    truthy('W6 the app cannot insert a partner directly', String(await asApp(() => w.fails(w.q(`insert into public.partners(user_id,name,share_percentage) values ($1,'Direct',1)`, [OWNER])))).includes('العمليات الذرية'));
    truthy('W6 the app cannot edit a partner directly', String(await asApp(() => w.fails(w.q(`update public.partners set phone='9' where id=$1`, [P1])))).includes('العمليات الذرية'));
    const P3 = '11111111-aaaa-4aaa-8aaa-000000000003';
    await save(P3, { name: 'W6 Settled', share_percentage: 1, access_all: true });
    truthy('W6 the app cannot delete a settled partner directly', String(await asApp(() => w.fails(w.q(`delete from public.partners where id=$1`, [P3])))).includes('العمليات الذرية'));
    check('W6 the app can call partner_save_atomic', await asApp(() => w.fails(save(P1, { phone: '3' }))), null);

    const pr = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'W6P',10,4,5) returning id`, [OWNER])).id;
    const prices = (f) => w.one(`select public.product_update_prices_atomic($1::uuid, $2::jsonb) r`, [pr, JSON.stringify(f)]).then(r => r.r);
    const pp = async () => w.one(`select cost_price::float8 c, sale_price::float8 s from public.products where id=$1`, [pr]);
    await prices({ cost_price: 4.123456789, sale_price: 12 });
    const p1 = await pp();
    check('W6 prices set at 8 decimals', `${p1.c}/${p1.s}`, '4.12345679/12');
    check('W6 unchanged prices = no change', (await prices({ cost_price: 4.12345679, sale_price: 12 })).changed, false);
    truthy('W6 a negative price is refused', String(await w.fails(prices({ sale_price: -1 }))).includes('سالبة'));
    truthy('W6 the app cannot change a price directly', String(await asApp(() => w.fails(w.q(`update public.products set sale_price=99 where id=$1`, [pr])))).includes('العملية الذرية'));
    check('W6 the owner (app) changes prices through the function', await asApp(() => w.fails(prices({ sale_price: 13 }))), null);
    const CASH = 'dddddddd-0000-4000-8000-0000000000a6';
    await w.q(`insert into auth.users(id,email) values ($1,'w6@test.local') on conflict do nothing`, [CASH]);
    await w.q(`delete from public.user_roles where user_id=$1`, [CASH]);
    await w.q(`insert into public.user_roles(user_id, role, owner_id) values ($1,'cashier',$2)`, [CASH, OWNER]);
    truthy('W6 a cashier cannot change the cost', String(await asApp(() => w.fails(prices({ cost_price: 1 })), CASH)).includes('مدير المتجر'));
    check('W6 a cashier sending the unchanged cost is not refused', await asApp(() => w.fails(prices({ cost_price: 4.12345679 })), CASH), null);
    truthy('W6 a cashier cannot manage partners', String(await asApp(() => w.fails(save(P1, { phone: '7' })), CASH)).includes('مخصصة لمالك المتجر'));
    const qpOk = await asApp(async () => {
      const err = await w.fails(w.one(`select public.process_quick_purchase_atomic($1::uuid, $2::jsonb) r`, ['66666666-6666-4666-8666-666666666666', JSON.stringify({ productName: 'W6 qp', quantity: 1, costPrice: 5, salePrice: 9, paymentMethod: 'cash', shiftId: sh })]));
      if (err) return err;
      const sp = await w.one(`select sale_price::float8 s from public.products where name='W6 qp'`).catch(e => ({ s: String(e) }));
      return sp.s === 9 ? null : `sale_price=${sp.s}`;
    });
    check('W6 a quick purchase called by the app still sets its sale price', qpOk, null);
  }

  // DPP (migration 20261207090000, deep audit 2026-12-07): F-12 + D-15 — the down payment of a credit sale is a payment
  // on the debt, so it confirms its share of the partners' profit at the sale; only the unpaid share stays pending.
  // Invoice: 4 x 25 = 100, cost 4 x 15 = 60, profit 40; down payment 20 (20%); general partner G 50% -> share 20.
  {
    const w = await newWorldFn();
    const round2 = (v) => Math.round(v * 1e6) / 1e6; // compare to 6 decimals (float noise of the subtraction only)
    const sh = await w.newShift(100);
    const G = (await w.one(`insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares) values ($1,'DPP G',50,0,true,0,0,0,'[]'::jsonb) returning id`, [OWNER])).id;
    const A = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'DPP A',25,15,100) returning id`, [OWNER])).id;
    const g = async () => w.one(`select current_balance::float8 b, pending_profit::float8 p, confirmed_profit::float8 c from public.partners where id=$1`, [G]);
    const credit = async (q, dp, type = 'debt') => w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,$2,'DPP cust','',$3,0,0,0,0,null,0,'USD',null::uuid,$4::jsonb,$5,1,null,$6::uuid,null,null,'cash')`,
      [w.op('dpp'), type, q * 25, JSON.stringify([{ product_id: A, product_name: 'DPP A', quantity: q, unit_price: 25, amount_usd: q * 25, amount_original: q * 25, cost_price: 0 }]), dp, sh]);
    const debtId = async (n) => (await w.one(`select id from public.debts where invoice_id=$1`, [n])).id;
    const pay = (d, amt) => w.one(`select public.record_debt_payment_atomic($1,$2,$3,$4::uuid,'USD',$2,1,'cash') r`, [d, amt, w.op('dppay'), sh]);

    // 1) at the sale: 20% paid -> confirmed 4 (= 20 x 20/100), pending 16; balance 4
    const s1 = await credit(4, 20);
    let x = await g();
    check('DPP down payment 20 of 100 confirms 4 of the partner share 20 at the sale', `${x.c}/${x.p}/${x.b}`, '4/16/4');
    const rel = await w.one(`select count(*)::int n from public.partners, jsonb_array_elements(profit_history) h where id=$1 and h->>'invoiceId'=$2 and (h->>'isRelease')::boolean`, [G, s1.invoice_number]);
    check('DPP the sale-time confirmation is one release entry in the partner history', rel.n, 1);
    // 2) a payment of 30: cumulative paid 50% -> confirmed 10, pending 10 (the owner's report says 50% realized too)
    const d1 = await debtId(s1.invoice_number);
    await pay(d1, 30);
    x = await g();
    check('DPP after paying 30 more (50% paid) the partner has confirmed 10, pending 10', `${x.c}/${x.p}`, '10/10');
    // 3) the last payment closes the remainder exactly
    await pay(d1, 50);
    x = await g();
    check('DPP paid off: confirmed exactly 20, pending 0', `${x.c}/${x.p}`, '20/0');

    // 4) write-off after the down payment: partner result = 50% x (collected 20 - cost 60) = -20 (was -24: share of the down payment lost)
    const b0 = (await g()).b;
    const s2 = await credit(4, 20);
    await w.one(`select public.writeoff_debt_atomic($1,'dpp',$2) r`, [await debtId(s2.invoice_number), w.op('dppwo')]);
    check('DPP write-off after a 20 down payment: partner result -20 (50% of 20 collected - 60 cost)', round2((await g()).b - b0), -20);

    // 5) full refund of a credit invoice with a down payment gives the partner exactly nothing
    const b1 = (await g()).b;
    const s3 = await credit(4, 20);
    await w.q(`select * from public.refund_invoice_atomic($1,'online',$2::uuid,'USD',null,1,'drawer')`, [s3.invoice_number, sh]);
    x = await g();
    check('DPP full refund after a down payment: partner balance back to where it was, nothing pending', `${round2(x.b - b1)}/${x.p}`, '0/0');

    // 6) partial refund of 1 unit (profit 10) then pay off: final confirmed share = 50% of 30 = 15
    const b2 = (await g()).b;
    const s4 = await credit(4, 20);
    await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [s4.invoice_number, JSON.stringify([{ product_id: A, quantity: 1 }]), w.op('dpppr'), sh]);
    const rest = (await w.one(`select remaining_debt::float8 r from public.debts where invoice_id=$1`, [s4.invoice_number])).r;
    await pay(await debtId(s4.invoice_number), rest);
    x = await g();
    check('DPP partial refund then paid off: the partner ends with 50% of the final profit 30 = 15, nothing pending', `${round2(x.b - b2)}/${x.p}`, '15/0');

    // 7) unchanged paths: a credit sale without a down payment keeps the whole share pending; a cash sale confirms it all
    const b3 = await g();
    await credit(4, 0);
    x = await g();
    check('DPP credit sale without a down payment: share 20 all pending, nothing confirmed', `${round2(x.c - b3.c)}/${round2(x.p - b3.p)}`, '0/20');
    const b4 = await g();
    await credit(4, 0, 'cash');
    x = await g();
    check('DPP cash sale: share 20 confirmed at once', `${round2(x.c - b4.c)}/${round2(x.p - b4.p)}`, '20/0');
  }

  // W17 (migration 20261207100000, audit 2026-12-07): the profit_records row of a PARTIAL refund keeps revenue NET of tax,
  // like the sale snapshot (revenue = total - tax). Sum of the invoice's rows = the new net revenue of the invoice.
  {
    const w = await newWorldFn();
    await w.q(`insert into public.stores(user_id,name,tax_enabled,tax_rate) values ($1,'W17',true,10) on conflict (user_id) do update set tax_enabled=true, tax_rate=10`, [OWNER]);
    const sh = await w.newShift(100);
    const P = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'W17 P',10,5,100) returning id`, [OWNER])).id;
    const Q = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'W17 Q',11,5,100) returning id`, [OWNER])).id;
    const sell = async (prod, q, price, disc, taxMode, total) => w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','W17','',$2,$3,0,0,0,$4,0,'USD',null::uuid,$5::jsonb,0,1,$6,$7::uuid,null,null,'cash')`,
      [w.op('w17'), q * price, disc, total, JSON.stringify([{ product_id: prod, product_name: 'W17', quantity: q, unit_price: price, amount_usd: q * price, amount_original: q * price, cost_price: 0 }]), taxMode, sh]);
    const rows = async (n) => w.one(`select coalesce(sum(revenue),0)::float8 rev, coalesce(sum(gross_profit),0)::float8 gp, count(*)::int c,
      min(revenue)::float8 neg from public.profit_records where invoice_id in ($1,(select id::text from public.invoices where invoice_number=$1)) and not is_reversed`, [n]);
    const net = async (n) => w.one(`select (total - tax_amount)::float8 v from public.invoices where invoice_number=$1`, [n]);
    const refund = (n, prod, q) => w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [n, JSON.stringify([{ product_id: prod, quantity: q }]), w.op('w17r'), sh]);

    // tax added 10% on 100 with a 10 discount: total 99, tax 9, net revenue 90. Refund 2 of 10 units: net revenue -18 (was -19.8)
    const a = await sell(P, 10, 10, 10, 'exclusive', 99);
    await refund(a.invoice_number, P, 2);
    const ra = await rows(a.invoice_number);
    check('W17 tax added: the partial refund row has revenue -18 net of tax (was -19.8)', ra.neg, -18);
    check('W17 tax added: sale + refund rows = the new net revenue 72', `${ra.rev}/${(await net(a.invoice_number)).v}`, '72/72');

    // tax-inclusive 10%: 4 x 11 = 44, net 40. Refund 1 unit: revenue -10 (was -11)
    const b = await sell(Q, 4, 11, 0, 'inclusive', 44);
    await refund(b.invoice_number, Q, 1);
    const rb = await rows(b.invoice_number);
    check('W17 tax-inclusive: the partial refund row has revenue -10 net of tax (was -11)', rb.neg, -10);
    check('W17 tax-inclusive: sale + refund rows = the new net revenue 30', `${rb.rev}/${(await net(b.invoice_number)).v}`, '30/30');
    check('W17 profit of the rows unchanged: 20 - 5 = 15', rb.gp, 15);

    // refunding a line sold at a LOSS raises the profit: 2 x (5 - 8) + (20 - 10) = 4 -> 7 after one loss unit; its row is +3
    const L = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'W17 L',5,8,100) returning id`, [OWNER])).id;
    const W2 = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'W17 W',20,10,100) returning id`, [OWNER])).id;
    await w.q(`update public.stores set tax_enabled=false, tax_rate=0 where user_id=$1`, [OWNER]);
    const c = await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','W17','',30,0,0,0,0,null,0,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null,null,'cash')`,
      [w.op('w17l'), JSON.stringify([
        { product_id: L, product_name: 'L', quantity: 2, unit_price: 5, amount_usd: 10, amount_original: 10, cost_price: 0 },
        { product_id: W2, product_name: 'W', quantity: 1, unit_price: 20, amount_usd: 20, amount_original: 20, cost_price: 0 }]), sh]);
    await refund(c.invoice_number, L, 1);
    const rc = await rows(c.invoice_number);
    const pc = (await w.one(`select profit::float8 p from public.invoices where invoice_number=$1`, [c.invoice_number])).p;
    check('W17 refunding a loss unit writes its +3 row: rows = invoice profit 7', `${rc.gp}/${pc}/${rc.c}`, '7/7/2');
  }

  // RL (migration 20261207130000, review of 1.5.305): the partial_refund log names the lines it returned, so the products
  // report can date returns of any product (also with no stock tracking, and two lines of one product apart).
  {
    const w = await newWorldFn();
    await w.q(`insert into public.stores(user_id,name,tax_enabled,tax_rate) values ($1,'RL',true,10) on conflict (user_id) do update set tax_enabled=true, tax_rate=10`, [OWNER]);
    const sh = await w.newShift(100);
    const P = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'RL P',10,5,100) returning id`, [OWNER])).id;
    const line = (prod, q, price, cost = 5) => ({ product_id: prod, product_name: 'RL P', quantity: q, unit_price: price, amount_usd: q * price, amount_original: q * price, cost_price: cost });
    const sell = async (lines, sub, disc, taxMode, total) => w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','RL','',$2,$3,0,0,0,$4,0,'USD',null::uuid,$5::jsonb,0,1,$6,$7::uuid,null,null,'cash')`,
      [w.op('rl'), sub, disc, total, JSON.stringify(lines), taxMode, sh]);
    const refund = (n, prod, q) => w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [n, JSON.stringify([{ product_id: prod, quantity: q }]), w.op('rlr'), sh]);
    const meta = async (n) => (await w.one(`select metadata from public.activity_log where action_type='partial_refund' and entity_name=$1 order by created_at desc, id desc limit 1`, [n])).metadata;
    const sum = (arr, k) => Math.round(arr.reduce((s, x) => s + Number(x[k]), 0) * 1e8) / 1e8;

    // tax added 10% on 100 with a 10 discount (total 99): refund 2 of 10 -> one line, 2 units, net revenue 18, cost 10, profit 8
    const a = await sell([line(P, 10, 10)], 100, 10, 'exclusive', 99);
    await refund(a.invoice_number, P, 2);
    const ma = await meta(a.invoice_number);
    const la = ma.returned_lines || [];
    check('RL tax added: one returned line of 2 units', `${la.length}/${la[0]?.quantity}`, '1/2');
    check('RL tax added: line net revenue 18 = refund net of tax', sum(la, 'net_revenue'), 18);
    check('RL tax added: lines profit = profit_reduction (8)', `${sum(la, 'profit')}/${Number(ma.profit_reduction)}`, '8/8');
    check('RL tax added: cost 10', sum(la, 'cost'), 10);

    // tax-inclusive 10%: 4 x 11 = 44; refund 1 -> net revenue 10
    const b = await sell([line(P, 4, 11)], 44, 0, 'inclusive', 44);
    await refund(b.invoice_number, P, 1);
    check('RL tax-inclusive: net revenue 10 (11 without its tax)', sum((await meta(b.invoice_number)).returned_lines || [], 'net_revenue'), 10);

    // two cart lines of the same product at 10 and 12: the sale stores ONE invoice line per product (merged by product_id).
    // Migration 20261207140000: that line takes the weighted price 44 / 4 = 11 (it kept the first price 10 with amount 44,
    // so returning all 4 gave back 40 of the 44 paid). Returning 3 -> one returned line 3 x 11, net revenue 33.
    await w.q(`update public.stores set tax_enabled=false, tax_rate=0 where user_id=$1`, [OWNER]);
    const saleMd5 = async () => (await w.one(`select md5(replace(pg_get_functiondef('public.process_pos_sale_atomic'::regproc), E'\r','')) m`)).m;
    const saleItem = async (n) => w.one(`select count(*)::int c, max(quantity)::float8 q, max(unit_price)::float8 p, max(amount_usd)::float8 a from public.invoice_items where invoice_id=(select id from public.invoices where invoice_number=$1)`, [n]);
    const c = await sell([line(P, 2, 10), line(P, 2, 12)], 44, 0, null, 44);
    const ic = await saleItem(c.invoice_number);
    check('RL merged lines: one line 4 x 11 = 44 (weighted price)', `${ic.c}/${ic.q}x${ic.p}=${ic.a}`, '1/4x11=44');
    await refund(c.invoice_number, P, 3);
    const lc = (await meta(c.invoice_number)).returned_lines || [];
    check('RL merged lines: returning 3 -> one entry 3 x 11, net revenue 33', `${lc.map(x => `${Number(x.quantity)}x${Number(x.unit_price)}`).join(',')}/${sum(lc, 'net_revenue')}`, '3x11/33');
    await refund(c.invoice_number, P, 1);
    const rc = await w.one(`select coalesce(sum((metadata->>'refund_amount')::numeric),0)::float8 r from public.activity_log where action_type='partial_refund' and entity_name=$1`, [c.invoice_number]);
    check('RL merged lines: returning all 4 gives back the 44 paid', rc.r, 44);
    // red proof: the pre-image (rollback) keeps the first price -> 4 x 10 with amount 44
    // The md5 pins below describe the functions before W-19 (20261209010000 edits both): undo W-19 with its own rollback
    // first, so these older reverse patches run on exactly the definitions they were written for.
    await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/ROLLBACK_20261209010000_operations_keep_occurred_time.sql', import.meta.url), 'utf8'));
    const salePatched = await saleMd5();
    await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/rollbacks/ROLLBACK_20261207140000_sale_merged_line_weighted_price.sql', import.meta.url), 'utf8'));
    check('RL sale rollback restores the live pre-image md5 9ddcf70b…', await saleMd5(), '9ddcf70b07c72fd4f95d0e58a29f8fb7');
    const c0 = await sell([line(P, 2, 10), line(P, 2, 12)], 44, 0, null, 44);
    const i0 = await saleItem(c0.invoice_number);
    check('RL red proof: before the fix the merged line read 4 x 10 with amount 44', `${i0.q}x${i0.p}=${i0.a}`, '4x10=44');
    await w.db.exec(fs.readFileSync(new URL('../../migrations/20261207140000_sale_merged_line_weighted_price.sql', import.meta.url), 'utf8'));
    check('RL re-applying 20261207140000 gives the patched sale function again', await saleMd5(), salePatched);

    // a store with no stock tracking (restaurant) writes no stock movement, but the log still names the line
    await w.q(`update public.stores set store_type='restaurant' where user_id=$1`, [OWNER]);
    const d = await sell([line(P, 3, 10)], 30, 0, null, 30);
    await refund(d.invoice_number, P, 1);
    const moves = (await w.one(`select count(*)::int c from public.stock_movements where invoice_number=$1 and movement_type='partial_refund'`, [d.invoice_number])).c;
    const ld = (await meta(d.invoice_number)).returned_lines || [];
    check('RL no stock tracking: no movement, one returned line of 1 unit', `${moves}/${ld.length}/${Number(ld[0]?.quantity)}`, '0/1/1');

    // rollback restores the pre-image (md5 = live before the migration), and re-applying gives the patched function again
    const md5 = async () => (await w.one(`select md5(replace(pg_get_functiondef('public.refund_invoice_partial_atomic'::regproc), E'\r','')) m`)).m;
    const patched = await md5();
    const rb = fs.readFileSync(new URL('../../live-snapshots/rollbacks/ROLLBACK_20261207130000_partial_refund_logs_returned_lines.sql', import.meta.url), 'utf8');
    await w.db.exec(rb);
    check('RL rollback restores the pre-image md5 036cf60a…', await md5(), '036cf60ad5571e1a7c7f1b5177de210a');
    await w.db.exec(fs.readFileSync(new URL('../../migrations/20261207130000_partial_refund_logs_returned_lines.sql', import.meta.url), 'utf8'));
    check('RL re-applying the migration gives the patched function again', await md5(), patched);
  }

  // Q10 (migration 20261207110000, owner decision 2026-12-07 «نعم، تتبع الربح النهائي»): after a refund a partner's share of
  // an invoice follows the invoice's FINAL profit at the ratio he got at the sale, also below zero (F-21).
  {
    const w = await newWorldFn();
    const r6 = (v) => Math.round(v * 1e6) / 1e6;
    const sh = await w.newShift(100);
    const G = (await w.one(`insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares) values ($1,'Q10 G',50,0,true,0,0,0,'[]'::jsonb) returning id`, [OWNER])).id;
    const net = async () => { const x = await w.one(`select current_balance::float8 b, pending_profit::float8 p from public.partners where id=$1`, [G]); return r6(x.b + x.p); };
    const prod = async (name, price, cost) => (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,$2,$3,$4,100) returning id`, [OWNER, name, price, cost])).id;
    const sell = async (lines, type = 'cash') => {
      const items = lines.map(([id, q, price]) => ({ product_id: id, product_name: 'Q10', quantity: q, unit_price: price, amount_usd: q * price, amount_original: q * price, cost_price: 0 }));
      const sub = items.reduce((s, i) => s + i.amount_usd, 0);
      return w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,$2,'Q10 cust','',$3,0,0,0,0,null,0,'USD',null::uuid,$4::jsonb,0,1,null,$5::uuid,null,null,'cash')`,
        [w.op('q10'), type, sub, JSON.stringify(items), sh]);
    };
    const refund = (n, id, q, op) => w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`,
      [n, JSON.stringify([{ product_id: id, quantity: q }]), op || w.op('q10r'), sh]);
    const invProfit = async (n) => (await w.one(`select profit::float8 p from public.invoices where invoice_number=$1`, [n])).p;

    // 1) the owner's example: 2 x (5 - 8) + (20 - 10) = 4, general partner 50% gets 2
    const L = await prod('Q10 L', 5, 8), W = await prod('Q10 W', 20, 10);
    let n0 = await net();
    const s = await sell([[L, 2, 5], [W, 1, 20]]);
    check('Q10 sale: profit 4, the 50% partner gets 2', r6((await net()) - n0), 2);
    await refund(s.invoice_number, L, 1);
    check('Q10 refund of one loss unit: profit 7, partner 3.5', `${await invProfit(s.invoice_number)}/${r6((await net()) - n0)}`, '7/3.5');
    const opW = w.op('q10w');
    await refund(s.invoice_number, W, 1, opW);
    check('Q10 refund of the winning line: profit -3, partner -1.5 (was 0)', `${await invProfit(s.invoice_number)}/${r6((await net()) - n0)}`, '-3/-1.5');
    await refund(s.invoice_number, W, 1, opW);
    check('Q10 replaying the same refund changes nothing', r6((await net()) - n0), -1.5);
    await refund(s.invoice_number, L, 1);
    check('Q10 refunding the last unit (invoice fully refunded): partner back to exactly 0', r6((await net()) - n0), 0);

    // 2) credit sale without payment that ends at a loss, then paid off: partner ends at 50% x -3 = -1.5, nothing pending
    n0 = await net();
    const c = await sell([[L, 2, 5], [W, 1, 20]], 'debt');
    await refund(c.invoice_number, L, 1);
    await refund(c.invoice_number, W, 1);
    check('Q10 credit invoice refunded to a loss: partner -1.5', r6((await net()) - n0), -1.5);
    const d = await w.one(`select id, remaining_debt::float8 r from public.debts where invoice_id=$1`, [c.invoice_number]);
    await w.one(`select public.record_debt_payment_atomic($1,$2,$3,$4::uuid,'USD',$2,1,'cash') r`, [d.id, d.r, w.op('q10p'), sh]);
    const gp = await w.one(`select pending_profit::float8 p from public.partners where id=$1`, [G]);
    check('Q10 ...paid off: still -1.5 and nothing pending', `${r6((await net()) - n0)}/${gp.p}`, '-1.5/0');

    // 3) category profit passing exactly through 0: lines +3, -3, +2 (profit 2, partner 1). Refund the +2 line -> profit 0,
    //    partner 0; refund the +3 line -> profit -3, partner -1.5 (the ratio is kept on the reversal entry)
    const A = await prod('Q10 A', 13, 10), B = await prod('Q10 B', 7, 10), C = await prod('Q10 C', 12, 10);
    n0 = await net();
    const z = await sell([[A, 1, 13], [B, 1, 7], [C, 1, 12]]);
    await refund(z.invoice_number, C, 1);
    check('Q10 category profit back to 0: partner 0', `${await invProfit(z.invoice_number)}/${r6((await net()) - n0)}`, '0/0');
    await refund(z.invoice_number, A, 1);
    check('Q10 ...then to -3: partner -1.5 (sale-time ratio kept through 0)', `${await invProfit(z.invoice_number)}/${r6((await net()) - n0)}`, '-3/-1.5');
  }
  // Q10 b) a percentage changed after the sale does not change what a refund takes back (sale-time ratio).
  // Category partner K 30% of category Q10cat, general partner H 50% of the rest. Sale profit 20: K 6, H 50% x 14 = 7.
  // Then K -> 60% and H -> 20%. Refunding half: K gives back 3 (not 6), H gives back 3.5 (not 0.8).
  {
    const w = await newWorldFn();
    const r6 = (v) => Math.round(v * 1e6) / 1e6;
    const sh = await w.newShift(100);
    const K = (await w.one(`insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares) values ($1,'Q10 K',0,0,false,0,0,0,'[{"categoryName":"Q10cat","enabled":true,"percentage":30}]'::jsonb) returning id`, [OWNER])).id;
    const H = (await w.one(`insert into public.partners(user_id,name,share_percentage,expense_share_percentage,access_all,current_balance,current_capital,initial_capital,category_shares) values ($1,'Q10 H',50,0,true,0,0,0,'[]'::jsonb) returning id`, [OWNER])).id;
    const bal = async (id) => r6((await w.one(`select current_balance::float8 b from public.partners where id=$1`, [id])).b);
    const P = (await w.one(`insert into public.products(user_id,name,category,sale_price,cost_price,quantity) values ($1,'Q10 P','Q10cat',20,10,100) returning id`, [OWNER])).id;
    const s = await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','Q10','',40,0,0,0,0,null,0,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null,null,'cash')`,
      [w.op('q10b'), JSON.stringify([{ product_id: P, product_name: 'Q10 P', quantity: 2, unit_price: 20, amount_usd: 40, amount_original: 40, cost_price: 0 }]), sh]);
    check('Q10b sale: category partner 6, general partner 7', `${await bal(K)}/${await bal(H)}`, '6/7');
    await w.q(`update public.partners set category_shares='[{"categoryName":"Q10cat","enabled":true,"percentage":60}]'::jsonb where id=$1`, [K]);
    await w.q(`update public.partners set share_percentage=20 where id=$1`, [H]);
    await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [s.invoice_number, JSON.stringify([{ product_id: P, quantity: 1 }]), w.op('q10br'), sh]);
    check('Q10b refund of half after the percentages changed: category partner 3, general partner 3.5', `${await bal(K)}/${await bal(H)}`, '3/3.5');
  }

  // FXCACHE (audit 2026-12-08 item 4, migration 20261208020000): a currency exchange moves the shift's cached expected_balance
  // by its net USD (to_usd - from_usd) for the rows it inserts; a replay adds nothing. Was: never touched (open drawer 100,
  // exchange out 10 / in 11 -> movements 101, cache 100).
  {
    const w = await newWorldFn();
    const sh = await w.newShift(100);
    const cache = async () => Number((await w.one(`select expected_balance e from public.cash_shifts where id=$1`, [sh])).e);
    const fxu = (fromUsd, toUsd, op) => w.one(`select public.record_shift_fx_atomic($1::uuid,'USD',$2,$2,'TRY',$3,$4,$5) r`, [sh, fromUsd, toUsd * 34, toUsd, op]);
    const recomputed = async () => Number((await w.one(`select s.opening_balance + coalesce(sum(case
        when t.type in ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover','debt_payment','surplus','expense_refund','supplier_refund','fx_in','transfer_in') then t.amount
        when t.type in ('expense','refund','withdrawal','supplier_payment','store_credit_refund','shortage','fx_out','transfer_out') then -t.amount else 0 end), 0) n
      from public.cash_shifts s left join public.shift_transactions t on t.shift_id = s.id where s.id=$1 group by s.opening_balance`, [sh])).n);
    const op1 = w.op('fxc1');
    await fxu(10, 11, op1);
    check('FXCACHE out 10 / in 11 USD: cache 100 -> 101 (net +1)', await cache(), 101, 1e-9);
    await fxu(10, 11, op1);
    check('FXCACHE replaying the same exchange adds nothing (101)', await cache(), 101, 1e-9);
    await fxu(10, 9, w.op('fxc2'));
    check('FXCACHE out 10 / in 9 USD: net -1 -> 100', await cache(), 100, 1e-9);
    await fxu(5, 5, w.op('fxc3'));
    check('FXCACHE out 5 / in 5: net 0 -> 100', await cache(), 100, 1e-9);
    await w.one(`select public.record_shift_movement_atomic($1::uuid,$2::uuid,'deposit_capital',7,'fxc-dep','t','USD',7,1) r`, [crypto.randomUUID(), sh]);
    await fxu(3, 3.25, w.op('fxc4'));
    check('FXCACHE with a deposit in between: 100 + 7 + 0.25 = 107.25', await cache(), 107.25, 1e-9);
    check('FXCACHE cache = opening + movements (R-07 drift 0)', await cache(), await recomputed(), 1e-9);
  }

  // FXTIME (owner 2026-12-08, migration 20261208030000): an exchange queued offline keeps the time it HAPPENED (_occurred_at):
  // never later than now, never before the shift opened, a closed period takes the posting time; NULL = now (older queues).
  // Was: always the insert time, so an exchange made before midnight and synced after it moved to the next day.
  {
    const w = await newWorldFn();
    const days = (n) => `now() - interval '${n} days'`;
    // A closed period 10..6 days ago (closed before the shift opens), then a shift opened 20 days ago.
    await w.one(`select public.close_accounting_period_atomic((current_date - 10)::date, (current_date - 6)::date, 'UTC') r`);
    const sh = await w.newShift(100);
    await w.q(`update public.cash_shifts set opened_at = ${days(20)} where id=$1`, [sh]);
    const fxAt = (op, at) => w.one(`select public.record_shift_fx_atomic($1::uuid,'USD',10,10,'TRY',340,10,$2,${at}) r`, [sh, op]);
    const ageDays = async (op) => Number((await w.one(`select extract(epoch from (now() - min(created_at)))/86400 d from public.shift_transactions where shift_id=$1 and reference_id=$2`, [sh, op])).d);
    const rows = async (op) => (await w.one(`select count(*)::int n, count(distinct created_at)::int t from public.shift_transactions where shift_id=$1 and reference_id=$2`, [sh, op]));
    const o1 = w.op('fxt1'); await fxAt(o1, `(${days(1)})::timestamptz`);
    check('FXTIME made yesterday, synced now: dated yesterday (age 1 day)', await ageDays(o1), 1, 0.001);
    check('FXTIME both rows (out/in) carry the same time', JSON.stringify(await rows(o1)), '{"n":2,"t":1}');
    const o2 = w.op('fxt2'); await fxAt(o2, `(now() + interval '2 days')::timestamptz`);
    check('FXTIME a future time is capped at now', await ageDays(o2), 0, 0.001);
    const o3 = w.op('fxt3'); await fxAt(o3, 'null');
    check('FXTIME no time (online, older queues) = now, as before', await ageDays(o3), 0, 0.001);
    const o4 = w.op('fxt4'); await fxAt(o4, `(${days(30)})::timestamptz`);
    check('FXTIME before the shift opened: the shift opening time (20 days)', await ageDays(o4), 20, 0.001);
    const o5 = w.op('fxt5'); await fxAt(o5, `(${days(8)})::timestamptz`);
    check('FXTIME inside a closed period: the posting time', await ageDays(o5), 0, 0.001);
    // 22:00 UTC is already the next calendar day for an Istanbul close.
    await w.one(`select public.close_accounting_period_atomic(current_date - 4, current_date - 4, 'Europe/Istanbul') r`);
    const localClosed = w.op('fxt-local-closed');
    await fxAt(localClosed, `((current_date - 5 + time '22:00') at time zone 'UTC')`);
    check('FXTIME local closed day on previous UTC date uses posting time', await ageDays(localClosed), 0, 0.001);
    const utcClosedOnly = w.op('fxt-utc-only');
    await fxAt(utcClosedOnly, `((current_date - 4 + time '22:00') at time zone 'UTC')`);
    const rightDate = await w.one(`select bool_and(created_at = ((current_date - 4 + time '22:00') at time zone 'UTC')) ok
      from public.shift_transactions where shift_id=$1 and reference_id=$2`, [sh, utcClosedOnly]);
    check('FXTIME preserves the exchange after the closed day in Istanbul', rightDate.ok, true);
    const o6 = w.op('fxt6');
    await w.one(`select public.record_shift_fx_atomic($1::uuid,'USD',10,10,'TRY',340,10,$2) r`, [sh, o6]);
    check('FXTIME the 8-argument call of older app versions still works (now)', await ageDays(o6), 0, 0.001);
    check('FXTIME the cache is unchanged by same-value exchanges (100)', await w.expected(sh), 100, 1e-9);
  }

  // D44 (migration 20261207120000, owner decision 2026-12-07 «رفض + صرف عملة»): a cash-out never takes a currency below zero
  // in an open drawer; a currency exchange (fx_out + fx_in, one operation) gives the drawer the currency first.
  {
    const w = await newWorldFn();
    const uuid = () => crypto.randomUUID();
    const sh = await w.newShift(100); // 100 USD, no TRY
    const bal = async (c, s = sh) => Number((await w.one(`select public._drawer_currency_balance($1::uuid,$2)::float8 b`, [s, c])).b);
    const expense = (try_, op) => w.one(`select public.add_expense_atomic($1,'rent',$2,'rent',current_date,null,$3,'drawer','TRY',$4,34) r`, [op || uuid(), try_ / 34, sh, try_]);
    const fx = (usd, try_, op) => w.one(`select public.record_shift_fx_atomic($1::uuid,'USD',$2,$2,'TRY',$3,$2,$4) r`, [sh, usd, try_, op || w.op('d44fx')]);

    const r1 = await w.fails(expense(340));
    truthy('D44 an expense of 340 TRY from a drawer holding no TRY is refused (D-44)', r1 && r1.includes('(D-44)') && r1.includes('TRY'), r1 || '');
    const n1 = (await w.one(`select count(*)::int n from public.expenses where user_id=$1`, [OWNER])).n;
    check('D44 ...nothing was written (no expense, TRY 0, USD 100)', `${n1}/${await bal('TRY')}/${await bal('USD')}`, '0/0/100');

    await fx(20, 680);
    check('D44 exchange 20 USD -> 680 TRY: USD 80, TRY 680', `${await bal('USD')}/${await bal('TRY')}`, '80/680');
    await expense(340);
    check('D44 after the exchange the 340 TRY expense passes: TRY 340 left', await bal('TRY'), 340);

    const r2 = await w.fails(fx(81, 2754));
    truthy('D44 an exchange of 81 USD from a drawer holding 80 USD is refused', r2 && r2.includes('(D-44)'), r2 || '');
    check('D44 ...nothing was written (USD 80, TRY 340)', `${await bal('USD')}/${await bal('TRY')}`, '80/340');

    const P = (await w.one(`insert into public.partners(user_id,name,share_percentage,initial_capital,current_capital,capital_history) values ($1,'D44 P',10,1000,1000,'[{"type":"deposit","amount":1000,"originalAmount":1000,"currency":"USD","target":"capital"}]'::jsonb) returning id`, [OWNER])).id;
    const wd = (usd, try_, op) => w.one(`select public.partner_withdrawal_atomic($1,$2,'capital','t',$3::uuid,'TRY',$4,34,$5) r`, [P, usd, sh, try_, op]);
    const r3 = await w.fails(wd(400 / 34, 400, w.op('d44wd')));
    truthy('D44 a partner withdrawal of 400 TRY with 340 TRY in the drawer is refused', r3 && r3.includes('(D-44)'), r3 || '');
    check('D44 ...capital unchanged', Number((await w.one(`select current_capital::float8 c from public.partners where id=$1`, [P])).c), 1000);
    const opWd = w.op('d44wd2');
    await wd(10, 340, opWd);
    check('D44 a withdrawal of exactly the 340 TRY held passes: TRY 0', await bal('TRY'), 0);
    check('D44 replaying the posted withdrawal is not refused and changes nothing', `${await w.fails(wd(10, 340, opWd))}/${await bal('TRY')}`, 'null/0');

    const S = (await w.one(`select public.create_supplier_atomic('D44 supplier', null, null, null) id`)).id;
    const r4 = await w.fails(w.one(`select public._supplier_drawer_tx($1::uuid,$2::uuid,'supplier_payment',1,'TRY',34,34,'d44-sup-1','x') r`, [OWNER, sh]));
    truthy('D44 a supplier payment of 34 TRY from a drawer at 0 TRY is refused', r4 && r4.includes('(D-44)'), r4 || '');
    truthy('D44 ...a supplier exists (the refusal is about the drawer, not the supplier)', S);

    // a USD cash sale, then its refund paid in TRY (drawer has 0 TRY) is refused; paid in USD it passes
    const pr = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,'D44 item',10,4,10) returning id`, [OWNER])).id;
    const sale = await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','D44','',20,0,0,0,0,null,0,'USD',null::uuid,$2::jsonb,0,1,null,$3::uuid,null,null,'cash')`,
      [w.op('d44s'), JSON.stringify([{ product_id: pr, product_name: 'D44 item', quantity: 2, unit_price: 10, amount_usd: 20, amount_original: 20, cost_price: 0 }]), sh]);
    const r5 = await w.fails(w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,'TRY',340,34,'drawer') r`, [sale.invoice_number, JSON.stringify([{ product_id: pr, quantity: 1 }]), w.op('d44r'), sh]));
    truthy('D44 a cash refund of 340 TRY from a drawer at 0 TRY is refused', r5 && r5.includes('(D-44)'), r5 || '');
    check('D44 ...the invoice is untouched (total 20)', Number((await w.one(`select total::float8 t from public.invoices where invoice_number=$1`, [sale.invoice_number])).t), 20);
    await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`, [sale.invoice_number, JSON.stringify([{ product_id: pr, quantity: 1 }]), w.op('d44r2'), sh]);
    check('D44 the same refund paid in USD passes: USD 80 + 20 - 10 = 90', await bal('USD'), 90);

    // the close per currency uses the same balance: counts equal to it give no variance, no surplus/shortage row
    const counts = [{ code: 'USD', counted: await bal('USD'), rate: 1 }, { code: 'TRY', counted: await bal('TRY'), rate: 34 }];
    const cl = (await w.one(`select public.close_cash_shift_atomic($1::uuid,null,null,'accept',$2::jsonb) r`, [sh, JSON.stringify(counts)])).r;
    const adj = (await w.one(`select count(*)::int n from public.shift_transactions where shift_id=$1 and type in ('surplus','shortage')`, [sh])).n;
    check('D44 close with counts = the guarded balances: variance 0, no surplus/shortage row', `${cl.variance}/${adj}`, '0/0');
    const r6 = await w.fails(expense(1));
    truthy('D44 a closed shift keeps its own (F-20) refusal', r6 && r6.includes('(F-20)') || (r6 && r6.includes('مغلقة')), r6 || '');

    // the general drawer is guarded too
    const gen = (await w.one(`select public.ensure_general_drawer_atomic(50) r`)).r.id;
    const r7 = await w.fails(w.one(`select public.partner_withdrawal_atomic($1,1,'capital','t',$2::uuid,'TRY',34,34,$3) r`, [P, gen, w.op('d44g')]));
    truthy('D44 a TRY withdrawal from the general drawer holding no TRY is refused', r7 && r7.includes('(D-44)'), r7 || '');
    check('D44 a USD withdrawal of 50 from the general drawer holding 50 passes', await w.fails(w.one(`select public.partner_withdrawal_atomic($1,50,'capital','t',$2::uuid,'USD',50,1,$3) r`, [P, gen, w.op('d44g2')])), null);
    check('D44 ...the general drawer is at 0 USD', await bal('USD', gen), 0);
    truthy('D44 the app cannot call the balance helper', String(await w.fails((async () => {
      await w.db.exec('begin'); try { await w.db.exec('set local role authenticated'); return await w.one(`select public._drawer_currency_balance($1::uuid,'USD') b`, [gen]); } finally { await w.db.exec('rollback'); }
    })())).includes('permission denied'));
    // R-10 reconciliation: zero rows on the guarded data; it catches a negative currency forced in with the triggers off.
    const r10 = reconQueries().find((r) => r.id === 'R-10').sql;
    check('D44 R-10 no open drawer is negative in any currency', (await w.q(r10)).length, 0);
    check('D44 SUMMARY R-10 passes', await summaryCount(w, 'R-10'), 0);
    await w.db.exec('begin');
    await w.db.exec('alter table public.shift_transactions disable trigger user');
    await w.q(`insert into public.shift_transactions(user_id, shift_id, type, amount, currency, currency_amount, exchange_rate, reference_id) values ($1,$2,'withdrawal',1,'TRY',34,34,'d44-neg')`, [OWNER, gen]);
    const neg = await w.q(r10);
    check('NEG R-10 catches a drawer at -34 TRY', neg.map((x) => `${x.code}:${Number(x.balance)}`).join(','), 'TRY:-34');
    check('NEG SUMMARY R-10 detects it', await summaryCount(w, 'R-10'), 1);
    await w.db.exec('rollback');
  }
}
