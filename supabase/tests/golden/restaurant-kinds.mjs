// Restaurant item kinds (owner 2026-12-10, docs/HANDOFF.md R-2), migration 20261210100000.
// In a restaurant a 'product' is counted (checked, deducted, returned on refund), a 'dish' and an older item (NULL) are not,
// an 'ingredient' is never sold. Money is unchanged. Other store types ignore the kind. The rollback restores the old rule.
import fs from 'node:fs';
import { OWNER } from './world.mjs';

export async function runRestaurantKinds(k, newWorldFn) {
  const { check } = k;
  const w = await newWorldFn();
  const sh = await w.newShift(100);
  const setType = (t) => w.q(`update public.stores set store_type=$2 where user_id=$1`, [OWNER, t]);
  const has = await w.one(`select count(*)::int c from public.stores where user_id=$1`, [OWNER]);
  if (!has.c) await w.q(`insert into public.stores(user_id, name, store_type) values ($1,'RK','restaurant')`, [OWNER]);
  await setType('restaurant');
  const prod = async (name, kind, qty, price = 10) => (await w.one(
    `insert into public.products(user_id,name,sale_price,cost_price,quantity,item_kind) values ($1,$2,$3,0,$4,$5) returning id`,
    [OWNER, name, price, qty, kind])).id;
  const qty = async (id) => (await w.one(`select quantity::float8 q from public.products where id=$1`, [id])).q;
  const sell = async (lines) => {
    const items = lines.map(([id, q, price]) => ({ product_id: id, product_name: 'RK', quantity: q, unit_price: price, amount_usd: q * price, amount_original: q * price, cost_price: 0 }));
    const sub = items.reduce((s, i) => s + i.amount_usd, 0);
    return w.one(`select * from public.process_pos_sale_with_drawer_atomic($1,'cash','RK cust','',$2,0,0,0,0,null,0,'USD',null::uuid,$3::jsonb,0,1,null,$4::uuid,null,null,'cash')`,
      [w.op('rk'), sub, JSON.stringify(items), sh]);
  };
  const tryErr = (lines) => w.fails(sell(lines));

  const cola = await prod('RK cola', 'product', 5, 3);
  const shawarma = await prod('RK shawarma', 'dish', 0, 10);
  const old = await prod('RK older item', null, 0, 7);
  const meat = await prod('RK meat', 'ingredient', 20, 4);

  // counted product: refused above stock, deducted within stock
  const e1 = await tryErr([[cola, 6, 3]]);
  check('RK a restaurant PRODUCT is counted: selling 6 of 5 is refused', !!e1 && e1.includes('المخزون المتاح'), true);
  const s1 = await sell([[cola, 2, 3], [shawarma, 1, 10]]);
  check('RK mixed sale: the product is deducted (5 -> 3)', await qty(cola), 3);
  check('RK mixed sale: the dish is not counted (stays 0)', await qty(shawarma), 0);
  check('RK money unchanged: total = 2 x 3 + 1 x 10 = 16', Number(s1.total), 16);

  // older item (no kind) keeps today's restaurant rule
  const e2 = await tryErr([[old, 4, 7]]);
  check('RK an older item (no kind) sells with zero stock, as before', e2, null);
  check('RK ...and is not deducted (stays 0)', await qty(old), 0);

  // ingredient never sold
  const e3 = await tryErr([[meat, 1, 4]]);
  check('RK an INGREDIENT is never sold (refused)', !!e3 && e3.includes('لا يُباع'), true);
  check('RK ...its stock is untouched (20)', await qty(meat), 20);

  // partial refund returns the counted product only
  const pr = await w.one(`select public.refund_invoice_partial_atomic($1,$2::jsonb,$3,$4::uuid,null,null,null,'drawer') r`,
    [s1.invoice_number, JSON.stringify([{ product_id: cola, quantity: 1 }]), w.op('rkp'), sh]);
  check('RK partial refund of 1 product: stock 3 -> 4', await qty(cola), 4);
  check('RK partial refund ran', !!pr, true);

  // full refund of a mixed invoice: product back, dish untouched
  const s2 = await sell([[cola, 2, 3], [shawarma, 3, 10]]);
  check('RK second sale deducts the product (4 -> 2)', await qty(cola), 2);
  await w.q(`select * from public.refund_invoice_atomic($1,'online',$2::uuid,'USD',null,1,'drawer')`, [s2.invoice_number, sh]);
  check('RK full refund returns the product (2 -> 4)', await qty(cola), 4);
  check('RK full refund does not count the dish (stays 0)', await qty(shawarma), 0);

  // another store type ignores the kind
  await setType('general');
  const e4 = await tryErr([[shawarma, 1, 10]]);
  check('RK a GENERAL store ignores the kind: a "dish" with zero stock is still refused', !!e4 && e4.includes('المخزون المتاح'), true);
  await setType('restaurant');

  // red proof: the rollback restores the old rule (a restaurant product is not counted again)
  await w.db.exec(fs.readFileSync(new URL('../../live-snapshots/ROLLBACK_20261210100000_restaurant_item_kinds.sql', import.meta.url), 'utf8'));
  const e5 = await tryErr([[cola, 50, 3]]);
  check('RK red proof: before the migration a restaurant product with 4 in stock sells 50 (not counted)', e5, null);
  check('RK red proof: ...and is not deducted (stays 4)', await qty(cola), 4);
  await w.db.exec(fs.readFileSync(new URL('../../migrations/20261210100000_restaurant_item_kinds.sql', import.meta.url), 'utf8'));
  const e6 = await tryErr([[cola, 50, 3]]);
  check('RK re-applying the migration counts the product again (50 of 4 refused)', !!e6 && e6.includes('المخزون المتاح'), true);
}
