// Engine <-> server cross-check (review of 1.5.305: "make the engine/server cross-check durable"). Part of finance:sql.
// Each scenario runs the REAL server functions (sale, debt payment, partial refund, full refund) on PGlite, then feeds what
// the app reads (invoice row, debt payments, partial_refund logs, profit_records snapshot) to the REAL client profit engine
// (src/lib/profit-engine.ts, loaded with tsx) and compares, transaction by transaction, with the server's own accounting
// events (_invoice_accounting_state -> invoice_accounting_events: net revenue and realized profit per transaction) and the
// pending profit after the last one. Every client timestamp gets its own fake day so each transaction is one engine day.
import { tsImport } from 'tsx/esm/api';
import { OWNER } from './world.mjs';

export async function runEngineXcheck(k, newWorldFn) {
  const check = (name, got, want) => k.check(`XC ${name}`, got, want);
  const engine = await tsImport('../../../src/lib/profit-engine.ts', import.meta.url);
  const w = await newWorldFn();
  const r8 = (v) => Math.round(Number(v) * 1e8) / 1e8;
  let seq = 0;

  async function scenario(label, { payment = 'debt', down = 0, tax = null, steps }) {
    seq += 1;
    const sh = await w.newShift(1000);
    await w.q(`insert into public.stores(user_id,name,tax_enabled,tax_rate) values ($1,'XC',$2,$3)
               on conflict (user_id) do update set tax_enabled=$2, tax_rate=$3`, [OWNER, tax !== null, tax ?? 0]);
    const pA = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,$2,50,30,10) returning id`, [OWNER, `XC A${seq}`])).id;
    const pB = (await w.one(`insert into public.products(user_id,name,sale_price,cost_price,quantity) values ($1,$2,50,40,10) returning id`, [OWNER, `XC B${seq}`])).id;
    const items = JSON.stringify([
      { product_id: pA, product_name: 'A', quantity: 1, unit_price: 50, amount_usd: 50, amount_original: 50, cost_price: 30 },
      { product_id: pB, product_name: 'B', quantity: 1, unit_price: 50, amount_usd: 50, amount_original: 50, cost_price: 40 }]);
    const total = tax !== null ? 100 * (1 + tax / 100) : 100;
    const s = await w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,$2,'XC','',100,0,0,0,0,$3,0,'USD',null::uuid,$4::jsonb,$5,1,$6,$7::uuid,null,null,'cash')`,
      [w.op('xs'), payment, total, items, down, tax !== null ? 'exclusive' : null, sh]);
    const num = s.invoice_number;
    const debtId = payment === 'debt' ? (await w.one(`select id from public.debts where invoice_id=$1`, [num])).id : null;
    for (const st of steps) {
      if (st.pay) await w.one(`select public.record_debt_payment_atomic($1,$2,$3,$4,'USD',$2,1,'cash')`, [debtId, st.pay, w.op('xp'), sh]);
      else if (st.refund) await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`,
        [num, JSON.stringify([{ product_id: st.refund === 'A' ? pA : pB, quantity: 1 }]), w.op('xr'), sh]);
      else if (st.full) await w.q(`select * from public.refund_invoice_atomic($1,'drawer',$2::uuid,'USD',null,1,'drawer')`, [num, sh]);
    }
    const inv = await w.one(`select id, status, total::float8 total, tax_amount::float8 tax, tax_rate::float8 tax_rate, profit::float8 profit, debt_paid::float8 debt_paid,
      paid_at_sale::float8 pas, payment_type, created_at from public.invoices where invoice_number=$1`, [num]);
    const pays = debtId ? await w.q(`select coalesce(nullif(settled_amount,0),amount)::float8 a, created_at from public.debt_payments where debt_id=$1 order by created_at`, [debtId]) : [];
    const logs = await w.q(`select metadata, created_at from public.activity_log where action_type='partial_refund' and entity_name=$1 order by created_at`, [num]);
    // the app's withProfitSnapshots: earliest profit_records row = the sale snapshot, its reversed_at = the full refund time
    const snap = await w.one(`select gross_profit::float8 gp, reversed_at from public.profit_records where invoice_id in ($1, $2::text)
      order by recorded_at, id limit 1`, [num, inv.id]);
    const events = await w.q(`select revenue_delta::float8 v, realized_delta::float8 r, pending_profit::float8 p from public.invoice_accounting_events
      where invoice_id=$1 and not is_opening order by posted_at, id`, [inv.id]);

    const iso = (t) => new Date(t).toISOString();
    const stamps = [...new Set([inv.created_at, ...pays.map(p => p.created_at), ...logs.map(l => l.created_at),
      ...(snap?.reversed_at ? [snap.reversed_at] : [])].map(iso))].sort();
    const dayOf = (v) => `2026-12-${String(10 + stamps.indexOf(iso(v))).padStart(2, '0')}`;
    const engineInv = {
      id: num, type: 'sale', status: inv.status, paymentType: inv.payment_type, total: inv.total, taxAmount: inv.tax, taxRate: inv.tax_rate, profit: inv.profit,
      debtPaid: inv.debt_paid, paidAtSale: inv.pas, createdAt: iso(inv.created_at),
      originalProfit: snap ? snap.gp : null, refundedAt: snap?.reversed_at ? iso(snap.reversed_at) : null,
    };
    const summary = engine.computeProfitSummary({
      invoices: [engineInv],
      payments: pays.map(p => ({ invoiceId: num, amount: p.a, date: iso(p.created_at) })),
      partialRefunds: logs.map(l => ({ invoiceId: num, date: iso(l.created_at), amountWithTax: Number(l.metadata.refund_amount),
        profitReduction: Number(l.metadata.profit_reduction), debtReduced: l.metadata.debt_reduced == null ? null : Number(l.metadata.debt_reduced) })),
      dayOf,
    });
    const byDay = new Map(summary.days.map(d => [d.date, d]));
    // one server event per transaction that changed the invoice, in order = one fake day each
    check(`${label}: one server event per transaction (${stamps.length})`, events.length, stamps.length);
    // per transaction, within 1e-6 (the server rounds each event to 8 decimals, the engine its day totals)
    const engineRows = stamps.map(st => { const d = byDay.get(dayOf(st)); return [d?.sales ?? 0, d?.realizedProfit ?? 0]; });
    const close = events.length === engineRows.length
      && events.every((e, i) => Math.abs(e.v - engineRows[i][0]) < 1e-6 && Math.abs(e.r - engineRows[i][1]) < 1e-6);
    const show = (rows) => rows.map(([v, r]) => `${r8(v)}/${r8(r)}`).join(' ');
    check(`${label}: net revenue / realized profit per transaction = the server's`, close ? 'same' : `engine ${show(engineRows)}`,
      close ? 'same' : `server ${show(events.map(e => [e.v, e.r]))}`);
    check(`${label}: pending profit after the last transaction = the server's`, r8(summary.pendingProfit), r8(events.length ? events[events.length - 1].p : 0), 1e-6);
  }

  await scenario('credit: pay then refund A', { down: 40, steps: [{ pay: 30 }, { refund: 'A' }] });
  await scenario('credit: refund B then pay', { down: 40, steps: [{ refund: 'B' }, { pay: 10 }] });
  await scenario('credit: refund A, pay, refund B (last item)', { down: 20, steps: [{ refund: 'A' }, { pay: 10 }, { refund: 'B' }] });
  await scenario('credit: no down payment, refund A', { down: 0, steps: [{ refund: 'A' }] });
  await scenario('credit: pay, then full refund', { down: 40, steps: [{ pay: 30 }, { full: true }] });
  await scenario('credit 10% tax: pay, refund A, full refund', { down: 30, tax: 10, steps: [{ pay: 20 }, { refund: 'A' }, { full: true }] });
  await scenario('cash: full refund', { payment: 'cash', down: 0, steps: [{ full: true }] });
  await scenario('cash: refund A then B (last item through partials)', { payment: 'cash', down: 0, steps: [{ refund: 'A' }, { refund: 'B' }] });
  // (a cash full refund AFTER a partial is refused by the server's receipt guard; the app sends the rest as a partial)
  await scenario('cash 10% tax: full refund', { payment: 'cash', down: 0, tax: 10, steps: [{ full: true }] });
  await scenario('cash 10% tax: refund A then B (the app\'s "full refund" after a partial)', { payment: 'cash', down: 0, tax: 10, steps: [{ refund: 'A' }, { refund: 'B' }] });
}
