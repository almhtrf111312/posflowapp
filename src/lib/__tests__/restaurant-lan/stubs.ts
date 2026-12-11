// Only transport/storage are replaced; the runtime/reducer and bridge execute unchanged.
export const files=new Map<string,unknown>();export let reply:unknown={};export const calls:{method:string;data?:unknown}[]=[];
export let failWrite=false;export let failExchange=false;
export const queue:{id:string;type:string;data:Record<string,unknown>;status:string;retryCount:number;maxRetries:number}[]=[];
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
export const Capacitor={isNativePlatform:()=>true,getPlatform:()=> 'android'};
const native={
 available:async()=>({version:1}),
 read:async({ownerId,kind}:{ownerId:string;kind:string})=>clone(files.get(ownerId+kind)||{}),
 write:async({ownerId,kind,value}:{ownerId:string;kind:string;value:unknown})=>{if(failWrite)throw new Error('disk full');files.set(ownerId+kind,clone(value));},
 start:async(a:unknown)=>{calls.push({method:'start',data:a});},stop:async()=>{calls.push({method:'stop'});},heartbeat:async()=>{},
 peers:async()=>({peers:[{id:'peer',name:'سامي',approved:true}]}),
 pruneMail:async()=>{},approve:async()=>{},invitation:async()=>({}),
 connect:async({ownerId,invitation,name}:{ownerId:string;invitation:string;name:string})=>{files.set(ownerId+'client',{connection:JSON.parse(invitation),clientId:'peer',clientToken:'secret',name,pending:[],rejected:[]});return {pendingApproval:true};},
 exchange:async(a:unknown)=>{calls.push({method:'exchange',data:a});if(failExchange)throw new Error('main offline');return clone(reply);},
};
export const registerPlugin=()=>native;
export const loadQueue=()=>queue;
export const addUniqueOperation=(type:string,data:Record<string,unknown>,key:string)=>{const existing=queue.find(q=>q.data.uniqueKey===key);if(existing)return existing;const q={id:'q'+queue.length,type,data:{...data,uniqueKey:key},status:'pending',retryCount:0,maxRetries:10};queue.push(q);return q;};
export const requestQueueSync=()=>{calls.push({method:'sync'});};
export const getOwnerIdForInsert=async()=> 'aaaaaaaa-0000-4000-8000-000000000001';
export const EVENTS={RESTAURANT_UPDATED:'restaurant'};export const emitEvent=()=>{};export const isAppOffline=()=>true;
export const setReply=(v:unknown)=>{reply=v;};export const setDiskFailure=(v:boolean)=>{failWrite=v;};export const setConnectionFailure=(v:boolean)=>{failExchange=v;};
