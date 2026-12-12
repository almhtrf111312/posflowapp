import {newWorld,OWNER} from './world.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {db,one,q}=await newWorld();
const migration=readFileSync('supabase/migrations/20261212103000_restaurant_fee_unique_active.sql','utf8');
const undo=readFileSync('supabase/live-snapshots/ROLLBACK_20261212103000_restaurant_fee_unique_active.sql','utf8');
const active=async()=> (await one("select count(*)::int n from products where archived is not true and barcode like 'POSFLOW-RESTAURANT-%'")).n;
const add=(barcode,owner=OWNER)=>q("insert into products(user_id,name,category,item_kind,barcode,quantity,sale_price,cost_price,created_at) values ($1,'Test','خدمات المطعم','dish',$2,0,0,0,'2026-12-12 01:03:15+00')",[owner,barcode]);
try {
  assert.ok((await one("select to_regclass('products_active_restaurant_fee_uidx') idx")).idx);
  await db.exec(undo);
  for(const kind of ['SERVICE','DELIVERY','TIP']) for(let i=0;i<4;i++) await add('POSFLOW-RESTAURANT-'+kind);
  assert.equal(await active(),12);
  await db.exec(migration);
  assert.equal(await active(),3);
  assert.equal((await one('select count(*)::int n from posflow_recovery.fees_20261212')).n,9);
  await assert.rejects(add('POSFLOW-RESTAURANT-TIP'),{code:'23505'});
  await add('ordinary');await add('ordinary');
  const other='aaaaaaaa-0000-4000-8000-000000000002';
  await q('insert into auth.users(id,email) values ($1,$2)',[other,'other@test.local']);
  await add('POSFLOW-RESTAURANT-TIP',other);
  assert.equal(await active(),4);
  await db.exec(undo);
  assert.equal(await active(),13);
  console.log('PASS 12 to 3, 9 recoverable, duplicate rejected, ordinary and second owner allowed, rollback restored all 9');
} catch(e){console.error(e.message,e.detail,e.where);process.exitCode=1}finally{await db.close()}
