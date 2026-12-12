// Exercise production readers and offline partner writes. Only device/network boundaries are simulated.
import { createServer } from 'vite';
import path from 'node:path';

const storage = new Map<string,string>();
const entries = Array.from({length: 205}, (_, i) => ({id: String(i), amount: '0.1', entry_type: 'payment'}));
const fixture = {
  user: 'one', role: {can_refund: true} as {can_refund: boolean} | null,
  offline: false, local: true, cap: 1000, missing: '', drift: false, queued: [] as Record<string,unknown>[],
  rows: {supplier_balances: entries.slice(0,5).map(e=>({...e,name:'S'+e.id,balance_due:e.amount})), shift_transactions: [{id:'a',type:'supplier_payment',amount:0.1},{id:'b',type:'supplier_payment',amount:0.2},{id:'c',type:'supplier_refund',amount:2}], supplier_ledger_entries: entries, invoices: entries.slice(0,5)} as Record<string,unknown[]>,
};
Object.assign(globalThis, {__followup: fixture});
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),
  removeItem:(k:string)=>storage.delete(k),
}});
const server=await createServer({configFile:false,logLevel:'error',server:{middlewareMode:true,hmr:false,ws:false},
  appType:'custom',optimizeDeps:{noDiscovery:true,include:[]},resolve:{alias:{'@':path.resolve('src')}},
  plugins:[{name:'followup-boundary',enforce:'pre',resolveId(id){
    if (/\/(categories-cloud|sonner-bridge|use-network-status|supabase-store|sync-queue|events|utils|supabase\/client)(\.tsx?)?$/.test(id)) return '\0followup';
  },load(id){if(id==='\0followup') return `
    const f=globalThis.__followup;
    export {round8} from '/src/lib/money-engine.ts';
    export const toast={error:()=>{}}, EVENTS={}, emitEvent=()=>{}, isCashierUser=async()=>false,
      isLocalDataMode=()=>f.local, getCurrentUserId=()=>null, raceNetwork=async p=>p,
      getPendingOperations=()=>[], addToQueue=(type,row)=>f.queued.push(row);
    export const supabase={
      auth:{getUser:async()=>({data:{user:{id:f.user}}}), getSession:async()=>({data:{session:{user:{id:f.user}}}})},
      from:table=>({
        select(){return this},eq(){return this},order(){return this},in(){return this},gte(){return this},
        maybeSingle:async()=>f.offline?{error:{message:'network'}}:{data:f.role},
        limit(n){return this.range(0,n-1)},
        then(ok,fail){return this.range(0,f.cap-1).then(ok,fail)},
        range(start,end){
          const rows=f.rows[table]||[];
          return Promise.resolve({error:null,count:rows.length+(f.drift && start>0 && table==='invoices'?1:0),data:table===f.missing?null:rows.slice(start,Math.min(end+1,start+f.cap))});
        },
      }),
    };
  `}}]});
let passed=0, failed=0;
function eq(label:string,actual:unknown,expected:unknown){
  if(actual===expected){passed++;console.log('PASS',label);}
  else {failed++;console.error('FAIL',label,actual,'expected',expected);}
}
try {
  const suppliers=await server.ssrLoadModule('/src/lib/cloud/suppliers-cloud.ts');
  const ledger=await suppliers.loadSupplierLedgerCloud('s');
  eq('full supplier ledger',ledger.length,205);
  eq('supplier tail included',ledger.at(-1)?.id,'204');
  eq('numeric supplier amount',ledger[0]?.amount,0.1);
  fixture.cap=2;
  fixture.local=false;
  eq('all supplier balances', (await suppliers.loadSuppliersCloud()).length,5);
  fixture.local=true;
  eq('offline list also complete', (await suppliers.loadSuppliersCloud()).length,5);
  const money=await suppliers.loadShiftSupplierMoney('shift','2026-01-01');
  eq('supplier drawer precision',money.drawerPaid,0.3);
  eq('supplier drawer refund on page two',money.drawerRefunded,2);
  eq('supplier payments across pages',money.externalPaid,20.5);
  fixture.missing='supplier_ledger_entries';
  eq('unavailable ledger never reported as zero',await suppliers.loadShiftSupplierMoney('shift','2026-01-01').then(()=>false,()=>true),true);
  fixture.missing='';
  const partners=await server.ssrLoadModule('/src/lib/cloud/partners-cloud.ts');
  for(const [name,enabled,percent] of [['off',false,40],['on',true,20],['zero',false,0]] as const) {
    const p=await partners.addPartnerCloud({name,accessAll:true,sharePercentage:5,sharesExpenses:enabled,expenseSharePercentage:percent});
    eq(name+' queued expense percentage',Number(fixture.queued.at(-1)?.expense_share_percentage),enabled?percent:0);
    eq(name+' displayed participation',p?.sharesExpenses,enabled);
  }
  const metrics=await server.ssrLoadModule('/src/lib/report-metrics.ts');
  for (const paymentMethod of ['network','card','digital','cash']) {
    const invoice={id:'i',paymentType:'debt',paymentMethod,paidAtSale:5,debtPaid:8};
    const debt={id:'d',invoiceId:'i',totalPaid:8};
    const expected=paymentMethod==='cash'?8:3;
    eq(paymentMethod+' opening without loaded debt',metrics.cashCollections([], [invoice]),expected);
    eq(paymentMethod+' opening without receipt',metrics.cashCollections([debt],[invoice]),expected);
    eq(paymentMethod+' opening with receipt',metrics.cashCollections([debt],[invoice],[{debtId:'d',cash:5,settled:5,down:true}]),expected);
    eq(paymentMethod+' purchase',metrics.cashPurchasePaid({status:'finalized',amount_paid:5,payment_method:paymentMethod}),paymentMethod==='cash'?5:0);
  }
  const backup=await server.ssrLoadModule('/src/lib/full-backup.ts');
  fixture.cap=2;
  const copy=await backup.buildFullBackup();
  eq('backup capped invoice pages',copy.counts.invoices,5);
  eq('backup capped ledger pages',copy.counts.supplier_ledger_entries,205);
  eq('backup unique rows',new Set(copy.tables.invoices.map((r:{id:string})=>r.id)).size,5);
  eq('empty table valid',copy.counts.expenses,0);
  fixture.drift=true;
  eq('invoice count changes during backup',await backup.buildFullBackup().then(()=>false,()=>true),true);
  fixture.drift=false;
  fixture.rows.invoices=[entries[0],entries[1],entries[0]];
  eq('overlapping invoice pages refuse export',await backup.buildFullBackup().then(()=>false,()=>true),true);
  fixture.missing='invoices';
  eq('missing core response refuses export',await backup.buildFullBackup().then(()=>false,()=>true),true);
  const permissions=await server.ssrLoadModule('/src/lib/refund-permission.ts');
  const allowed=permissions.getOwnRefundPermission;
  eq('explicit grant',await allowed(),true);
  fixture.offline=true;
  eq('offline same user',await allowed(),true);
  fixture.user='two';
  eq('offline other user',await allowed(),false);
  fixture.user='one'; fixture.offline=false; fixture.role=null;
  eq('removed role revokes cached grant',await allowed(),false);
  fixture.offline=true;
  eq('removed grant stays revoked offline',await allowed(),false);
  fixture.offline=false; fixture.role={can_refund:false};
  eq('explicit denial',await allowed(),false);
} finally {await server.close()}
console.log('Passed Cases:',passed,'\nFailed Cases:',failed);
if(failed) process.exitCode=1;
