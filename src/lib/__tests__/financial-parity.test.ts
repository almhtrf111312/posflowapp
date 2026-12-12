// Real cache + queue readers. Only persistence, connectivity and unrelated side effects are stubbed.
import { createServer } from 'vite';
import path from 'node:path';
const storage = new Map<string,string>();
const queue: unknown[] = [];
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k),
}});
Object.assign(globalThis,{__parityQueue:queue});
const server=await createServer({configFile:false,logLevel:'error',server:{middlewareMode:true,hmr:false,ws:false},
  appType:'custom',optimizeDeps:{noDiscovery:true,include:[]},resolve:{alias:{'@':path.resolve('src')}},
  plugins:[{name:'offline-boundary',enforce:'pre',resolveId(id){
    if (/\/(indexeddb-cache|user-role-context|partners-cloud|cashbox-cloud|use-network-status|supabase-store|demo-data|local-auto-backup|activity-log|cancellation-registry|sync-queue|events|currencies|utils|supabase\/client)(\.tsx?)?$/.test(id)) return '\0offline-boundary';
  },load(id){if(id==='\0offline-boundary') return `
    const holds=new Map();
    export const getCurrentUserId=()=>null, getKnownTenantId=()=>null, getCachedRole=()=>null;
    export const loadProductsFromIDB=async()=>null,saveProductsToIDB=async()=>{};
    export const getPendingStockDeductions=async()=>Array.from(holds.values());
    export const savePendingStockDeduction=async d=>{if(holds.has(d.operationId))return false;holds.set(d.operationId,d);return true};
    export const removePendingStockDeduction=async id=>holds.delete(id);
    export const getOwnerIdForInsert=async()=>'owner',supabase={
      from:table=>({select(){return this},eq(k,v){globalThis.__filters.push([table,k,v]);return this},
        maybeSingle:async()=>({data:table==='invoices'?{invoice_number:'real'}:globalThis.__missing?null:{id:'real-debt'}})}),
      rpc:async(name,args)=>{globalThis.__posted.push([name,args]);return {error:null}},
    }, EVENTS={}, emitEvent=()=>{}, isGuestDemoMode=()=>false, isLocalDataMode=()=>true;
    export const getPendingOperations=()=>globalThis.__parityQueue,loadQueue=getPendingOperations;
    export const isOperationCancelled=()=>false, hasQueueBacklog=()=>true;
    export const addToQueue=(type,data)=>{const op={id:'q',type,data,status:'pending'};globalThis.__parityQueue.push(op);return op};
    export const resolveHistoricalCurrency=x=>({code:x.currency,symbol:x.currencySymbol,rate:x.exchangeRate});
    export {round8} from '/src/lib/money-engine.ts';
  `}}]});
let passed=0, failed=0;
function eq(label:string,actual:unknown,expected:unknown){
  if(actual===expected){passed++;console.log('PASS',label);}
  else {failed++;console.error('FAIL',label,actual,'expected',expected);}
}
try {
  const invoices=await server.ssrLoadModule('/src/lib/cloud/invoices-cloud.ts');
  const debts=await server.ssrLoadModule('/src/lib/cloud/debts-cloud.ts');
  const customers=await server.ssrLoadModule('/src/lib/cloud/customer-stats.ts');
  const metrics=await server.ssrLoadModule('/src/lib/report-metrics.ts');
  eq('digital filter',metrics.invoicePaymentKind({paymentType:'cash',paymentMethod:'digital'}),'digital');
  eq('legacy network filter',metrics.invoicePaymentKind({paymentType:'network'}),'digital');
  eq('partial purchase',metrics.cashPurchasePaid({status:'finalized',amount_paid:4,actual_grand_total:10}),4);
  eq('credit purchase',metrics.cashPurchasePaid({status:'finalized',payment_method:'credit',actual_grand_total:10}),0);
  eq('cash FX excluding transfers and digital deposits',metrics.cashCollections(
    [{id:'D',invoiceId:'A',totalPaid:10}],[{id:'A',paymentType:'debt',paymentMethod:'digital',debtPaid:10}],
    [{debtId:'D',cash:3,settled:3,down:true},{debtId:'D',cash:0,settled:4},{debtId:'D',cash:2,settled:3}]),2);
  const at='2026-12-01T22:00:00.000Z';
  const sale={invoiceNumber:'F1',paymentMethod:'digital',customerId:'A',customerName:'Sam',taxMode:'inclusive',subtotal:10,discount:2,total:8,totalInCurrency:80,currency:'TRY',exchangeRate:10,items:[{quantity:2,unit:'bulk',conversionFactor:6}]};
  const op={type:'invoice_create',status:'pending',id:'row',timestamp:'2026-12-02T03:00:00.000Z',occurredAt:at,data:{operationId:'op1',bundle:sale}};
  queue.push(op);
  const [cash]=await invoices.loadInvoicesCloud();
  eq('digital survives restart',cash.paymentMethod,'digital');
  eq('cash has no debt',cash.debtRemaining,0);
  eq('subtotal before discount in invoice currency',cash.subtotalInCurrency,100);
  eq('tax snapshot',cash.taxMode,'inclusive');
  eq('bulk factor',cash.items[0].conversionFactor,6);
  eq('corrected time',cash.createdAt,at);
  eq('operation key survives',cash.operationId,'op1');
  queue.length=0;
  queue.push({...op,type:'debt_sale_bundle',data:{localId:'op2',bundle:{...sale,invoiceNumber:'F2',total:0.3,downPayment:0.1}}});
  queue.push({...queue[0] as object,id:'replay-row',status:'processing'});
  eq('one sale while original and retry coexist',(await invoices.loadInvoicesCloud()).length,1);
  eq('one debt while original and retry coexist',(await debts.loadDebtsCloud()).length,1);
  queue.pop();
  const [inv]=await invoices.loadInvoicesCloud();
  const [debt]=await debts.loadDebtsCloud();
  eq('invoice and debt same number',debt.invoiceId,inv.id);
  eq('pending debt status',debt.status,'partially_paid');
  eq('debt exact remainder',debt.remainingDebt,0.2);
  eq('invoice exact remainder',inv.debtRemaining,0.2);
  eq('at-sale snapshot',inv.paidAtSale,0.1);
  eq('unlinked legacy partial',customers.remainingDebtOf({paymentType:'debt',total:10,debtPaid:4}),6);
  eq('written off has no payable balance',customers.remainingDebtOf({...inv,status:'written_off'}),0);
  const rows=Array.from({length:10},()=>({...inv,total:0.004,debtRemaining:0.004}));
  const map=customers.buildCustomersStatsMap(rows);
  eq('sub-cent purchases',customers.getCustomerStatsFrom(map,{id:'A'}).totalPurchases,0.04);
  eq('sub-cent debt',customers.getCustomerStatsFrom(map,{id:'A'}).totalDebt,0.04);
  eq('no namesake debt',customers.getCustomerStatsFrom(map,{id:'B',name:'Sam'}).invoiceCount,0);
  const customerCloud=await server.ssrLoadModule('/src/lib/cloud/customers-cloud.ts');
  eq('capped page refused',customerCloud.completeCustomerRows({data:[{}],count:2}),false);
  eq('missing count refused',customerCloud.completeCustomerRows({data:[],count:null}),false);
  eq('verified empty page accepted',customerCloud.completeCustomerRows({data:[],count:0}),true);
  eq('debt outside invoice window',customers.customerStatementTotals([], [debt]).totalDebt,0.2);
  eq('linked debt only once',customers.customerStatementTotals([inv], [debt]).totalDebt,0.2);
  const loan={isCashDebt:true,totalPaid:2,remainingDebt:7,customerId:'A'};
  const totals=customers.customerStatementTotals([{...inv,total:10,status:'written_off',debtPaid:4}, {...inv,total:8,paymentType:'cash'}],[loan,{...loan,isCancelled:true}]);
  eq('loan does not reduce paid purchases',totals.totalPaid,14);
  eq('loan included once',totals.totalDebt,7);
  eq('loan in list',customers.getCustomerStatsFrom(customers.buildCustomersStatsMap([], [loan]),{id:'A'}).totalDebt,7);
  await debts.recordPaymentCloud('op2',0.1,'offline','USD',0.1,1,'cash','shift-original');
  eq('pending sale receives payment',(await invoices.loadInvoicesCloud())[0].debtRemaining,0.1);
  const processor=await server.ssrLoadModule('/src/lib/cloud/sync-operation-processor.ts');
  const posted:Array<[string,Record<string,unknown>]>=[];
  const filters:string[][]=[];
  Object.assign(globalThis,{__posted:posted,__filters:filters,__missing:true});
  const replay={...(queue.at(-1) as object),occurredAt:at};
  try {await processor.processGenericQueuedOperation(replay)} catch { /* missing server debt */ }
  eq('no payment on missing debt',posted.length,0);
  Object.assign(globalThis,{__missing:false});
  await processor.processGenericQueuedOperation(replay);
  eq('owner on both lookups',filters.filter(x=>x[1]==='user_id'&&x[2]==='owner').length,4);
  eq('original sale key',filters.find(x=>x[1]==='operation_id')?.[2],'op2');
  eq('payment on official debt',posted[0][1]._debt_id,'real-debt');
  eq('original shift',posted[0][1]._shift_id,'shift-original');
  eq('retry key',posted[0][1]._operation_id,'offline');
  eq('original timestamp',posted[0][1]._occurred_at,at);
  queue.length=0;
  storage.set('posflow_invoices_cache',JSON.stringify([{...inv,pending_sync:false,id:'official',total:10,debtPaid:2,debtRemaining:8,status:'pending'}]));
  storage.set('posflow_debts_cache',JSON.stringify([{id:'D',invoiceId:'official',totalDebt:10,totalPaid:2,remainingDebt:8,status:'partially_paid'}]));
  await debts.recordPaymentCloud('D',3,'payment-key','USD',3,1,'cash','shift');
  const [after]=await invoices.loadInvoicesCloud();
  eq('queued payment updates linked invoice',after.debtRemaining,5);
  eq('queued payment retained',after.debtPaid,5);
  eq('queued payment marked provisional',after.pending_sync,true);
  eq('no duplicate credit on reread',(await debts.loadDebtsCloud())[0].totalPaid,5);
  let duplicate=false;
  try { await debts.recordPaymentCloud('D',3,'payment-key','USD',3,1,'cash','shift'); } catch {duplicate=true;}
  eq('duplicate key refused',duplicate,true);
  const money=await server.ssrLoadModule('/src/lib/money-engine.ts');
  money.getMoneyState().currencies.TRY={code:'TRY',rate:20,enabled:true,rateSet:true,decimals:2};
  await debts.recordPaymentCloud('D',2,'fx','TRY',40,20,'cash','shift',4);
  eq('invoice rate credit',(await invoices.loadInvoicesCloud())[0].debtRemaining,1);
  await debts.recordPaymentCloud('D',0.96,'close','USD',0.96,1,'cash','shift');
  eq('settled invoice',(await invoices.loadInvoicesCloud())[0].status,'paid');
  eq('settled debt',(await debts.loadDebtsCloud())[0].remainingDebt,0);
  queue.length=0;
  eq('failed queue cannot mark invoice paid',(await invoices.loadInvoicesCloud())[0].debtRemaining,8);
  eq('failed queue cannot mark debt paid',(await debts.loadDebtsCloud())[0].remainingDebt,8);
  const settlement=await server.ssrLoadModule('/src/lib/debt-settlement.ts');
  for(const credit of [0,-1,NaN,Infinity]){
    let refused=false;
    try{settlement.applyLocalDebtSettlement({totalDebt:8,remainingDebt:8,totalPaid:0},credit)}catch{refused=true}
    eq('reject invalid debt credit '+credit,refused,true);
  }
  const restaurant=await server.ssrLoadModule('/src/lib/restaurant-orders.ts');
  const tips=['cancelled','refunded','paid'].map(invoiceStatus=>({invoiceStatus,amountUsd:3,operationId:'sale'}));
  eq('cancelled tips excluded',restaurant.tipsByWaiter(tips,[])[0].amountUsd,3);
  const drawer=await server.ssrLoadModule('/src/lib/cashbox-store.ts');
  const shift=await server.ssrLoadModule('/src/lib/shift-adopt.ts');
  const start=()=>{drawer.saveCashboxState({currentBalance:100,activeShiftId:'test-shift'});
    drawer.saveShifts([{id:'test-shift',status:'open',openingCash:100,salesTotal:0,expensesTotal:0,depositsTotal:0,withdrawalsTotal:0,
      currencies:{USD:{opening:100,sales:0,expenses:0,deposits:0,withdrawals:0}}}]);};
  start();
  drawer.recordRefundInShift(12,2,10,'previous-day','USD',12,false);
  eq('drawer after previous sale refund',drawer.loadCashboxState().currentBalance,88);
  eq('shift expected after previous sale refund',shift.expectedCashOfShift(drawer.getActiveShift()),88);
  eq('currency after previous sale refund',drawer.getActiveShift().currencies.USD.sales,-12);
  start();
  drawer.refundExpenseFromShift(15,'USD',15);
  eq('prior expense refund expected',shift.expectedCashOfShift(drawer.getActiveShift()),115);
  drawer.closeLocalShiftFromCloud({id:'test-shift',actual_balance:113,expected_balance:115,variance:-2});
  eq('remote close uses counted balance',drawer.loadCashboxState().currentBalance,113);
  const stock=await server.ssrLoadModule('/src/lib/cloud/products-cloud.ts');
  const row=(id:string,quantity:number)=>({id,name:id,quantity,minStockLevel:1});
  storage.set('posflow_products_cache',JSON.stringify({products:[row('item',10),row('fraction',0.3),row('parallel',10)]}));
  const take=(id:string,qty:number,key:string)=>stock.deductProductsLocalCache([{productId:id,quantity:qty}],key);
  const units=async(id:string)=>(await stock.loadProductsCloud()).find((p:{id:string})=>p.id===id).quantity;
  await take('item',2,'once');await take('item',2,'once');
  eq('stock after retry',await units('item'),8);
  await stock.rollbackPendingStockDeduction('once');
  eq('stock restored after retry',await units('item'),10);
  const split=await stock.deductProductsLocalCache([{productId:'fraction',quantity:0.1},{productId:'fraction',quantity:0.2}],'fraction');
  eq('split quantity 0.1 plus 0.2 accepted',split.success,true);
  eq('fractional balance exact',await units('fraction'),0);
  await Promise.all([take('parallel',1,'a'),take('parallel',3,'b')]);
  eq('concurrent independent sales',await units('parallel'),6);
  await Promise.all([stock.rollbackPendingStockDeduction('b'),stock.rollbackPendingStockDeduction('b')]);
  eq('rollback only once',await units('parallel'),9);
  start();
  drawer.recordRefundInShift(12,2,10,'previous-day','USD',12,false);
  eq('prior sale profit reversal',drawer.getActiveShift().grossProfitTotal,-2);
  eq('prior cost reversal',drawer.getActiveShift().cogsTotal,-10);
} finally {await server.close()}
console.log('Passed Cases:',passed,'\nFailed Cases:',failed);
if(failed) process.exitCode=1;
