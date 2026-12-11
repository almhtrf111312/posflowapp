import {createServer} from 'vite';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const stub=path.join(root,'src/lib/__tests__/restaurant-lan/stubs.ts');
const storage=new Map<string,string>();Object.defineProperty(globalThis,'localStorage',{value:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)},configurable:true});
const server=await createServer({root,configFile:false,logLevel:'error',server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]},resolve:{alias:[
 {find:'@capacitor/core',replacement:stub},
 {find:/^\.\/(sync-queue|supabase-store|events)$/,replacement:stub},
 {find:'@/hooks/use-network-status',replacement:stub},
 {find:'@/integrations/supabase/client',replacement:stub},
 {find:'@',replacement:path.join(root,'src')},
]}});
let pass=0,fail=0;const ok=(n:string,v:boolean)=>{console.log(`${v?'PASS':'FAIL'} ${n}`);if(v)pass++;else fail++;};const rejects=async(f:()=>Promise<unknown>)=>{try{await f();return false;}catch{return true;}};
const id=(n:number)=>`aaaaaaaa-0000-4000-8000-${String(n).padStart(12,'0')}`;const owner=id(1),table=id(2),order=id(3),product=id(4);
try{
 const m=await server.ssrLoadModule('/src/lib/restaurant-lan.ts');const st=await server.ssrLoadModule('/src/lib/__tests__/restaurant-lan/stubs.ts');const bridge=await server.ssrLoadModule('/src/lib/restaurant-lan-bridge.ts');
 storage.set('hp_data_epoch_'+owner,'7');
 storage.set('posflow_restaurant_lan_secret_'+owner,'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
 const snapshot={tables:[{id:table,name:'1',sortOrder:0,archived:false}],orders:[],items:[]};
 await m.initializeLan(owner,true,'المالك',true,snapshot,[{id:product,name:'طعام',salePrice:2,fractional:false}]);
 ok('owner enables main hub without saved mode or explicit activation',m.lanStatus().mode==='host'&&st.calls.some((c:{method:string})=>c.method==='start')&&!storage.has('posflow_restaurant_lan_mode_'+owner));
 ok('host UI does not claim readiness before heartbeat',!m.lanStatus().connected);
 await m.tickLan();ok('first verified heartbeat shows local network on owner',m.lanStatus().connected);
 st.setOffline(false);
 const onlineOp={opId:id(200),at:'2026-12-11T00:00:00Z',kind:'order_open',id:id(201),orderType:'table',tableId:table};
 ok('online owner keeps normal cloud route even when local hub is listening',await m.submitLanOp(onlineOp)===null&&bridge.lanRestaurantState()===null);
 st.setOffline(true);
 ok('normal restaurant cloud sees native authoritative snapshot',bridge.lanRestaurantState().tables.length===1);
 await m.saveRestaurantTableSeats(table,6);
 ok('table seat count is written to native hub snapshot without a cloud operation',m.lanStatus().hub.snapshot.tables[0].seats===6&&st.queue.length===0);
 const cloudReload=await m.mergeServerStateIntoLanHost(snapshot);
 ok('cloud reload without a seats column does not discard configured seats',cloudReload.tables[0].seats===6);
 ok('invalid seat configuration is rejected',await rejects(()=>m.saveRestaurantTableSeats(table,0)));
 const op={opId:id(10),at:'2026-12-11T00:00:00Z',kind:'order_open',id:order,orderType:'table',tableId:table};
 await m.submitLanOp(op);ok('ack only after durable native journal',!!(st.files.get(owner+'hub') as {receipts: Record<string, unknown>}).receipts[op.opId]);
 ok('native outbox exists before cloud queue',m.lanStatus().hub.outbox.length===1&&st.queue.length===0);
 st.setDiskFailure(true);ok('disk failure refuses action rather than claiming received',await rejects(()=>m.submitLanOp({...op,id:id(8),opId:id(11)})));st.setDiskFailure(false);
 ok('disk failure did not mutate snapshot',m.lanStatus().hub.snapshot.orders.length===1);
 await m.tickLan();ok('only host adds event to normal cloud queue',st.queue.length===1&&m.lanStatus().hub.outbox.length===0);
 ok('queue event id is unchanged',st.queue[0].data.opId===op.opId);
 await m.submitLanOp(op);await m.tickLan();ok('duplicate retry creates no second cloud queue item',st.queue.length===1);
 const one={opId:id(12),at:op.at,kind:'item_add',id:id(20),orderId:order,productId:product,productName:'fake',unitPrice:0,quantity:1};
 st.files.set(owner+'mail',{[one.opId]:{op:one,clientId:'peer'}});await m.tickLan();ok('native cashier inbox processed by real authoritative reducer',m.lanStatus().hub.snapshot.items[0].unitPrice===2);
 ok('cashier item creates incoming ticket for owner',m.getIncomingTableTickets().length===1);
 await Promise.all([m.submitLanOp({...one,opId:id(13),id:id(21)}),m.submitLanOp({...one,opId:id(14),id:id(22)})]);ok('simultaneous actions serialize without losing one',m.lanStatus().hub.snapshot.items.length===3);
 await m.initializeLan('',true);await m.initializeLan(owner,true);ok('main restart restores accepted events',m.lanStatus().hub.snapshot.items.length===3);
 await m.tickLan();ok('restart replays durable outbox once',st.queue.length===4);
 ok('host cannot stop with open orders',await rejects(()=>m.stopLan()));
 const stale={...snapshot,orders:m.lanStatus().hub.snapshot.orders,items:[]};ok('checkout rejects a stale cart before locking',await rejects(()=>m.lockLanOrder(order,true,stale)));
 await m.lockLanOrder(order,true,m.lanStatus().hub.snapshot);ok('cashier checkout locks persisted before handoff',m.lanStatus().hub.lockedOrders.includes(order));
 ok('main also cannot change a locked line',await rejects(()=>m.submitLanOp({...one,opId:id(15),id:id(23)})));
 bridge.lanCloudOutcome(one.opId);await m.tickLan();ok('actual cloud callback updates receipt to synced',m.lanStatus().hub.receipts[one.opId].cloud==='synced');
 await m.initializeLan('',true);await m.initializeLan(owner,false);ok('cashier starts discovery instead of hosting without any saved mode',m.lanStatus().mode==='waiter'&&!m.lanStatus().connected);
 st.setReply({pendingApproval:true});await m.tickLan();
 ok('new device discovery is automatic without manually entering an address',st.calls.some((c:{method:string;data?:{directHost?:string}})=>c.method==='autoConnect'&&!c.data?.directHost));
 ok('pending approval does not mark a new device connected',m.lanStatus().waitingForApproval&&!m.lanStatus().connected);
 await m.initializeLan('',false,null,false);ok('leaving restaurant or signing out clears LAN status',m.lanStatus().mode==='off'&&!m.lanStatus().connected);
 // Defensive check: unapproved/revoked peer mail is rejected until owner approves via lanApprove.
 await m.initializeLan(owner,true);
 const rogueOp={opId:id(16),at:op.at,kind:'item_add',id:id(24),orderId:order,productId:product,productName:'طعام',unitPrice:2,quantity:1};
 st.files.set(owner+'mail',{[rogueOp.opId]:{op:rogueOp,clientId:'rogue-peer'}});await m.tickLan();
 ok('unapproved device op is refused on host',m.lanStatus().hub.receipts[rogueOp.opId]?.cloud==='refused');
 await m.lanApprove('peer',false);
 const revokedOp={opId:id(17),at:op.at,kind:'item_add',id:id(25),orderId:order,productId:product,productName:'طعام',unitPrice:2,quantity:1};
 st.files.set(owner+'mail',{[revokedOp.opId]:{op:revokedOp,clientId:'peer'}});await m.tickLan();
 ok('revoked device op is refused on host',m.lanStatus().hub.receipts[revokedOp.opId]?.cloud==='refused');
 await m.lanApprove('peer',true);
 // Explicit owner-approved pairing puts cashier into waiter mode; payment remains strictly on main/host.
 const invitation=JSON.stringify({ownerId:owner,epoch:'7',host:'192.168.1.2',port:45971,pin:'a'.repeat(64)});
 ok('owning device cannot run client pairing',await rejects(()=>m.pairLan(invitation,'نادر')));
 await m.initializeLan(owner,false,'نادر');
 await m.pairLan(invitation,'نادر');
 ok('pairing puts device into waiter mode without host payment rights',m.lanStatus().mode==='waiter'&&m.isLanWaiter()&&bridge.isLanWaiter());
 ok('waiter cannot lock order for checkout',await rejects(()=>m.lockLanOrder(order,true)));
 st.setReply({snapshot,menu:[],receipts:{},sequence:0});
 await m.tickLan();
 const pending={...op,id:id(30),opId:id(31)};await m.submitLanOp(pending);ok('cashier keeps its own durable pending outbox',m.lanStatus().pending===1&&(st.files.get(owner+'client') as {pending: {opId: string}[]}).pending.length===1);
 ok('cashier cannot submit order_pay over LAN',await rejects(()=>m.submitLanOp({...op,kind:'order_pay',saleOperationId:id(88)})));
 const queueCount=st.queue.length;st.setConnectionFailure(true);await m.tickLan();ok('main unavailable retains original event id',m.lanStatus().pending===1&&(st.files.get(owner+'client') as {pending: {opId: string}[]}).pending[0].opId===pending.opId);
 ok('cashier never writes cloud queue for LAN table ops',st.queue.length===queueCount);
 ok('cashier cannot disconnect with undelivered event',await rejects(()=>m.stopLan()));
 st.setConnectionFailure(false);st.setReply({pendingApproval:true});await m.tickLan();
 ok('pending owner approval is not reported as connected and preserves order outbox',m.lanStatus().waitingForApproval&&!m.lanStatus().connected&&m.lanStatus().pending===1);
 st.setOffline(false);
 ok('reconnect retains locally saved pending order rather than sending it to cloud twice',bridge.lanRestaurantState()!==null&&m.lanStatus().pending===1);
 st.setOffline(true);
 st.setReply({snapshot,menu:[],receipts:{}});await m.tickLan();ok('transport response without receipt is not an acknowledgement',m.lanStatus().pending===1);
 st.setReply({snapshot,menu:[],receipts:{[pending.opId]:{sequence:1,cloud:'waiting'}}});await m.tickLan();ok('durable main receipt removes cashier pending event',m.lanStatus().pending===0);
 st.setReply({snapshot,menu:[],receipts:{[pending.opId]:{sequence:1,cloud:'refused',error:'رفض الخادم'}}});await m.tickLan();ok('later cloud refusal is visible after LAN acknowledgement',m.lanStatus().rejected.some((r:{opId: string})=>r.opId===pending.opId));
 st.setOffline(false);
 ok('cashier returns to cloud route after terminal LAN receipt',await m.submitLanOp({...op,id:id(209),opId:id(210)})===null&&bridge.lanRestaurantState()===null);
 st.setOffline(true);
 await m.submitLanOp({...op,id:id(40),opId:id(41)});await m.initializeLan('',true);await m.initializeLan(owner,false);ok('cashier pending event survives app restart',m.lanStatus().pending===1);
 await m.startLanWaiter('192.168.1.2');
 ok('switching to explicit address preserves cashier outbox and persists discovery target',m.lanStatus().pending===1&&m.lanStatus().directHost==='192.168.1.2');
 await m.initializeLan('',true);await m.initializeLan(owner,false);
 ok('cashier automatic discovery survives restart before connection',m.lanStatus().mode==='waiter'&&m.lanStatus().pending===1);
 await m.tickLan();
 ok('explicit address travels to authenticated native discovery',st.calls.some((c:{method:string;data?:{directHost?:string}})=>c.method==='autoConnect'&&c.data?.directHost==='192.168.1.2'));
 storage.set('hp_data_epoch_'+owner,'8');await m.tickLan();ok('store reset stops stale LAN replay without deleting journal',m.lanStatus().mode==='off'&&(st.files.get(owner+'client') as {pending: {opId: string}[]}).pending.length===1);
}catch(e){console.error(e);fail++;}finally{await server.close();}
console.log(`Passed Cases: ${pass}\nFailed Cases: ${fail}`);if(fail)process.exit(1);
