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
    if (/\/(partners-cloud|cashbox-cloud|use-network-status|supabase-store|demo-data|local-auto-backup|activity-log|cancellation-registry|sync-queue|events|currencies|utils|supabase\/client)(\.tsx?)?$/.test(id)) return '\0offline-boundary';
  },load(id){if(id==='\0offline-boundary') return `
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
} finally {await server.close()}
console.log('Passed Cases:',passed,'\nFailed Cases:',failed);
if(failed) process.exitCode=1;
