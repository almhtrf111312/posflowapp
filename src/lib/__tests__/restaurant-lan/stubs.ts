// Only transport/storage are replaced; the runtime/reducer and bridge execute unchanged.
export const files=new Map<string,unknown>();export let reply:unknown={};export const calls:{method:string;data?:unknown}[]=[];
export let failWrite=false;export let failExchange=false;
export const queue:{id:string;type:string;data:Record<string,unknown>;status:string;retryCount:number;maxRetries:number}[]=[];
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
export const Capacitor={isNativePlatform:()=>true,getPlatform:()=> 'android'};
const peersMap=new Map<string,{id:string;name:string;approved:boolean}>([['peer',{id:'peer',name:'سامي',approved:true}]]);
const native={
 available:async()=>({version:3}),
 read:async({ownerId,kind}:{ownerId:string;kind:string})=>clone(files.get(ownerId+kind)||{}),
 write:async({ownerId,kind,value}:{ownerId:string;kind:string;value:unknown})=>{if(failWrite)throw new Error('disk full');files.set(ownerId+kind,clone(value));},
 start:async(a:unknown)=>{calls.push({method:'start',data:a});},stop:async()=>{calls.push({method:'stop'});},heartbeat:async()=>{},
 peers:async()=>({peers:Array.from(peersMap.values())}),
 pruneMail:async()=>{},
 approve:async({id,approve}:{id:string;approve:boolean})=>{if(approve){const p=peersMap.get(id)||{id,name:'كاشير',approved:false};peersMap.set(id,{...p,approved:true});}else{peersMap.delete(id);}},
 invitation:async()=>({}),
 autoConnect:async({ownerId,epoch,name,directHost}:{ownerId:string;epoch:string;name:string;directHost?:string})=>{
  calls.push({method:'autoConnect',data:{directHost}});
  const conn={ownerId,epoch,host:'192.168.1.2',port:45971,pin:'a'.repeat(64)};
  const existing=(files.get(ownerId+'client')||{}) as Record<string,unknown>;
  files.set(ownerId+'client',{...existing,ownerId,epoch,connection:conn,clientId:'peer',clientToken:'secret',name,pending:Array.isArray(existing.pending)?existing.pending:[],rejected:Array.isArray(existing.rejected)?existing.rejected:[]});
  return clone(reply);
 },
 connect:async({ownerId,invitation,name}:{ownerId:string;invitation:string;name:string})=>{
  const conn=JSON.parse(invitation);
  files.set(ownerId+'client',{ownerId,epoch:conn.epoch,connection:conn,clientId:'peer',clientToken:'secret',name,pending:[],rejected:[]});
  return {pendingApproval:false};
 },
 exchange:async(a:unknown)=>{calls.push({method:'exchange',data:a});if(failExchange)throw new Error('main offline');return clone(reply);},
};
export const registerPlugin=()=>native;
export const loadQueue=()=>queue;
export const addUniqueOperation=(type:string,data:Record<string,unknown>,key:string)=>{const existing=queue.find(q=>q.data.uniqueKey===key);if(existing)return existing;const q={id:'q'+queue.length,type,data:{...data,uniqueKey:key},status:'pending',retryCount:0,maxRetries:10};queue.push(q);return q;};
export const requestQueueSync=()=>{calls.push({method:'sync'});};
export const getOwnerIdForInsert=async()=> 'aaaaaaaa-0000-4000-8000-000000000001';
export const supabase={rpc:async()=>({data:'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',error:null})};
export const EVENTS={RESTAURANT_UPDATED:'restaurant'};export const emitEvent=()=>{};export let offline=true;export const isAppOffline=()=>offline;export const setOffline=(value:boolean)=>{offline=value;};
export const setReply=(v:unknown)=>{reply=v;};export const setDiskFailure=(v:boolean)=>{failWrite=v;};export const setConnectionFailure=(v:boolean)=>{failExchange=v;};
