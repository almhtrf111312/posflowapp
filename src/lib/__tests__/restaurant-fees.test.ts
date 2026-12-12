// Run the real product cache, fee creation and order handoff against an in-memory network boundary.
import { createServer } from 'vite';
import path from 'node:path';
import assert from 'node:assert/strict';

const state = { rows: new Map<string,Record<string,unknown>>(), writes:0, offline:false, queue:[] as unknown[], fail:false };
const local = new Map<string,string>();
Object.assign(globalThis,{ __feeState:state, localStorage:{setItem:(k:string,v:string)=>local.set(k,v),getItem:(k:string)=>local.get(k)??null} });
const server=await createServer({configFile:false,logLevel:'error',server:{middlewareMode:true,hmr:false,ws:false},
  appType:'custom',optimizeDeps:{noDiscovery:true,include:[]},resolve:{alias:{'@':path.resolve('src')}},
  plugins:[{name:'fee-boundary',enforce:'pre',resolveId(id){
    if (/\/(restaurant-lan-bridge|restaurant-sale-proof|indexeddb-cache|device-clock|use-network-status|supabase-store|demo-data|local-auto-backup|cancellation-registry|sync-queue|events|supabase\/client)$/.test(id)) return '\0fees';
  },load(id){if(id==='\0fees') return `
    const s=globalThis.__feeState;
    export const registerConfirmedSaleListener=()=>{},getOwnerIdForInsert=async()=>'owner',getCurrentUserId=()=>'owner',
      loadProductsFromIDB=async()=>null,saveProductsToIDB=async()=>{},EVENTS={},emitEvent=()=>{},isGuestDemoMode=()=>false,
      isLocalDataMode=()=>s.offline,addToQueue=(type,data)=>s.queue.push(data);
    export const supabase={from:()=>({
      select(){return this},eq(k,v){this[k]=v;return this},order(){return this},or(){return this},limit(){return this},
      async maybeSingle(){return {data:s.rows.get(this.barcode),error:s.fail?new Error('read failed'):null}},
      async upsert(row,opts){if(!opts.ignoreDuplicates)throw Error('overwrite');s.writes++;s.rows.set(row.barcode,row);return {}},
    })};
  `}}]});
let passed=0;
function check(name:string,ok:boolean){assert.ok(ok,name);passed++;console.log('PASS',name)}
try {
  const fees=await server.ssrLoadModule('/src/lib/cloud/restaurant-cloud.ts');
  const products=await server.ssrLoadModule('/src/lib/cloud/products-cloud.ts');
  const items=await server.ssrLoadModule('/src/lib/restaurant-items.ts');
  const orders=await server.ssrLoadModule('/src/lib/restaurant-orders.ts');
  const codes=items.RESTAURANT_SYSTEM_BARCODES;
  const base={id:'dish',name:'Dish',barcode:'normal',salePrice:8,quantity:5};
  local.set('posflow_products_cache',JSON.stringify({products:[base]}));
  const requested=[{kind:'service',amountUsd:3}];
  const responses=await Promise.all(Array.from({length:4},()=>fees.ensureRestaurantSystemItems([base],requested)));
  check('concurrent requests create only requested service',state.writes===1 && state.rows.size===1);
  const id=responses[0].service.id;
  check('retries use same key',responses.every(r=>r.service.id===id));
  check('stable per store',id===await items.restaurantFeeId('owner',codes.service) && id!==await items.restaurantFeeId('second',codes.service));
  check('order retains actual charge',orders.payExtraCartLines(requested,responses[0]).lines[0].unitPrice===3);
  const cache=await products.loadProductsCloud();
  check('ordinary product untouched and fee available for checkout',cache.length===2 && cache[0].quantity===5 && cache[1].id===id);
  check('reopening from stale screen does not create another set',(await fees.ensureRestaurantSystemItems([],requested)).service.id===id && state.writes===1);
  state.rows.set(codes.tip,{id:'legacy',barcode:codes.tip,name:'tip'});
  check('stale cache reuses original server id',(await fees.ensureRestaurantSystemItems([],[{kind:'tip'}])).tip.id==='legacy' && state.writes===1);
  state.fail=true;
  await assert.rejects(fees.ensureRestaurantSystemItems([],[{kind:'delivery'}]),/read failed/);
  check('failed lookup never creates phantom fees',state.writes===1 && !state.queue.length);
  state.offline=true;
  const delivery=await fees.ensureRestaurantSystemItems([],[{kind:'delivery'}]);
  await fees.ensureRestaurantSystemItems([],[{kind:'delivery'}]);
  check('one offline create with replay key',state.queue.length===1 && delivery.delivery.id===await items.restaurantFeeId('owner',codes.delivery));
  const duplicates=['03','01','02'].map(id=>({id,barcode:codes.service,createdAt:'2026-01-'+id}));
  check('oldest active fee wins',fees.findRestaurantSystemItems(duplicates).service.id==='01');
} finally {await server.close()}
console.log('Passed Cases:',passed,'\nFailed Cases: 0');
