// D-55 (owner 2026-12-10: «كل العمليات لازم تلتزم بالتاريخ الخاص بالجهاز»), migration 20261210000000.
// A quick purchase takes the DEVICE's day (invoiceDate) when it is within one day of the operation time and not in a
// closed period; otherwise the server day as before. Money and stock are unchanged.
import { OWNER } from './world.mjs';

export async function runDeviceDate(k, newWorldFn) {
  const { check, truthy } = k;
  const w = await newWorldFn();
  const sup = (await w.one(`insert into public.suppliers(user_id,name,created_by) values ($1,'DD supplier',$1) returning id`, [OWNER])).id;
  const day = async (offset) => (await w.one(`select to_char(current_date + $1::int, 'YYYY-MM-DD') d`, [offset])).d;
  const qp = async (label, extra, occurred = 'null') => {
    const id = crypto.randomUUID();
    const body = JSON.stringify({ productName: `DD ${label}`, quantity: 2, costPrice: 5, salePrice: 9, paymentMethod: 'credit', supplierId: sup, ...extra });
    const err = await w.fails(w.q(`select public.process_quick_purchase_atomic($1::uuid,$2::jsonb,${occurred})`, [id, body]));
    if (err) { truthy(`DD ${label} runs`, false, err); return null; }
    return w.one(`select to_char(invoice_date,'YYYY-MM-DD') d, actual_grand_total::float8 t, status from public.purchase_invoices where id=$1`, [id]);
  };
  const tomorrow = await day(1);
  const r1 = await qp('device day ahead of UTC', { invoiceDate: tomorrow });
  check('DD device day one day ahead of the server day (Riyadh after midnight) is kept', r1?.d, tomorrow);
  check('DD ...the money is unchanged (2 x 5)', r1?.t, 10);
  const yesterday = await day(-1);
  const r2 = await qp('queued yesterday', { invoiceDate: yesterday }, `(now() - interval '1 day')`);
  check('DD an offline purchase made yesterday keeps the device day', r2?.d, yesterday);
  const today = await day(0);
  const r3 = await qp('far date', { invoiceDate: await day(-5) });
  check('DD a device day 5 days away from the operation time -> the server day', r3?.d, today);
  const r4 = await qp('older app', {});
  check('DD no device day (older app) -> the server day, as before', r4?.d, today);
  const r5 = await qp('bad value', { invoiceDate: '2026-13-45' });
  check('DD an invalid device day -> the server day, no error', r5?.d, today);
  await w.one(`select public.close_accounting_period_atomic((current_date - 1)::date, (current_date - 1)::date, 'UTC') r`);
  const r6 = await qp('closed day', { invoiceDate: yesterday });
  check('DD a device day inside a closed period -> the server day (never posted into a closed period)', r6?.d, today);
}
