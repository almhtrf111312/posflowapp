// Android transport is lazy and guarded. Native journals are scoped by owner and data epoch.
import { bindRestaurantLan } from './restaurant-lan-bridge';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { acceptLanEvent, type LanHub, type LanMenuItem, type LanReceipt } from './restaurant-lan-protocol';
import { withPendingOps, type RestaurantOp, type RestaurantState } from './restaurant-orders';
import { addUniqueOperation, loadQueue, requestQueueSync } from './sync-queue';
import { getOwnerIdForInsert } from './supabase-store';
import { emitEvent, EVENTS } from './events';
import { isAppOffline } from '@/hooks/use-network-status';

interface LanClient {
  connection: { host: string; port: number; pin: string; ownerId: string; epoch: string };
  clientId: string; clientToken: string; name: string; pending: RestaurantOp[]; rejected: { opId: string; error: string }[];
  snapshot?: RestaurantState; menu?: LanMenuItem[]; receipts?: Record<string, LanReceipt>;
}
interface Reply { error?: string; pendingApproval?: boolean; snapshot?: RestaurantState; menu?: LanMenuItem[]; receipts?: Record<string, LanReceipt>; sequence?: number }
interface NativeLan {
  available(): Promise<{version: number}>;
  read<T>(a: {ownerId: string; kind: string}): Promise<T>;
  write(a: {ownerId: string; kind: string; value: unknown}): Promise<void>;
  start(a: {ownerId: string}): Promise<void>; stop(): Promise<void>; heartbeat(a: {ownerId: string}): Promise<void>;
  invitation(a: {ownerId: string}): Promise<Record<string, unknown>>;
  connect(a: {ownerId: string; invitation: string; name: string}): Promise<Reply>;
  exchange(a: {ownerId: string; message: {action: string; op?: RestaurantOp}}): Promise<Reply>;
  peers(a: {ownerId: string}): Promise<{peers: {id: string; name: string; approved: boolean}[]}>;
  approve(a: {ownerId: string; id: string; approve: boolean}): Promise<void>;
  pruneMail(a: {ownerId: string}): Promise<void>;
}
const native = registerPlugin<NativeLan>('RestaurantLan');
const empty: RestaurantState = { tables: [], orders: [], items: [] };
export const LAN_CHANGED = 'posflow:restaurant-lan-changed';
const key = (owner: string) => 'posflow_restaurant_lan_mode_' + owner;
export type LanMode = 'off' | 'host' | 'waiter';
let owner = '', mode: LanMode = 'off', epoch = '', hub: LanHub | null = null, client: LanClient | null = null;
let status = '', connectedAt = 0;
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> { const r = tail.then(job); tail = r.catch(() => {}); return r; }
const notify = () => { emitEvent(LAN_CHANGED); emitEvent(EVENTS.RESTAURANT_UPDATED); };
export const lanStatus = () => ({ mode, status, connected: Date.now() - connectedAt < 8000, pending: client?.pending?.length || 0, rejected: client?.rejected || [], cloudRefused:Object.values(hub?.receipts || {}).filter(r=>r.cloud==='refused').length, clientId: client?.clientId, received:Object.values(client?.receipts || {}).filter(r=>!r.error).length, synced:Object.values(client?.receipts || {}).filter(r=>r.cloud==='synced').length, hub, clientMenu: client?.menu || [] });
export async function lanAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return false;
  try { return (await native.available()).version === 1; } catch { return false; }
}
export async function initializeLan(nextOwner: string, isOwner: boolean): Promise<void> {
  return serial(async () => {
    if (nextOwner === owner && !(mode === 'host' && !isOwner)) return;
    if (mode === 'host') await native.stop().catch(() => {});
    owner = nextOwner; mode = 'off'; hub = null; client = null; connectedAt = 0;
    if (!owner || !await lanAvailable()) { notify(); return; }
    epoch = localStorage.getItem('hp_data_epoch_' + owner) || '';
    const saved = localStorage.getItem(key(owner));
    if (saved === 'host' && isOwner) {
      const stored = await native.read<LanHub>({ownerId: owner, kind: 'hub'});
      if (stored.ownerId === owner && stored.epoch === epoch) { hub = stored; mode = 'host'; await native.start({ownerId: owner}); }
      else status = 'تغيّرت بيانات المتجر؛ الربط السابق محفوظ للمراجعة ولا يُرفع';
    } else if (saved === 'waiter') {
      client = await native.read<LanClient>({ownerId: owner, kind: 'client'});
      if (client.connection?.ownerId === owner && client.connection.epoch === epoch) mode = 'waiter';
      else { client = null; status = 'تغيّرت بيانات المتجر؛ أعد الاقتران'; }
    }
    notify();
  });
}
async function saveHub(next: LanHub): Promise<void> { await native.write({ownerId: owner, kind: 'hub', value: next}); hub = next; }
async function saveClient(next: LanClient): Promise<void> { await native.write({ownerId: owner, kind: 'client', value: next}); client = next; }
export async function startLanHost(snapshot: RestaurantState, menu: LanMenuItem[]): Promise<void> {
  return serial(async () => {
    if (!owner || !await lanAvailable()) throw new Error('يلزم تثبيت APK الجديد على أندرويد');
    if (mode === 'waiter') throw new Error('افصل جهاز النادل أولاً بعد إرسال طابوره');
    const stored = await native.read<LanHub>({ownerId: owner, kind: 'hub'});
    if (stored.ownerId === owner && stored.epoch === epoch) await saveHub({...stored, menu, ...(mode === 'off' ? {snapshot:{tables:snapshot.tables,orders:[...stored.snapshot.orders.filter(o=>['paid','cancelled'].includes(o.status)),...snapshot.orders.filter(o=>!stored.snapshot.orders.some(old=>old.id===o.id&&['paid','cancelled'].includes(old.status)))],items:[...stored.snapshot.items.filter(i=>stored.snapshot.orders.some(o=>o.id===i.orderId&&['paid','cancelled'].includes(o.status))),...snapshot.items]}} : {})});
    else {
      if (stored.outbox?.length) throw new Error('يوجد سجل قديم لم يُرحّل؛ راجعه قبل إنشاء شبكة');
      await saveHub({ownerId: owner, epoch, hubId: crypto.randomUUID(), sequence: 0, snapshot, menu, receipts: {}, outbox: [], lockedOrders: []});
    }
    await native.start({ownerId: owner}); mode = 'host'; localStorage.setItem(key(owner), mode); localStorage.setItem('posflow_restaurant_main_device', '1'); status = 'الجهاز الرئيسي يعمل؛ أبقِ التطبيق مفتوحاً'; notify();
  });
}
export async function pairLan(invitation: string, name: string): Promise<void> {
  return serial(async () => {
    if (!owner || !await lanAvailable()) throw new Error('يلزم تثبيت APK الجديد على أندرويد');
    if (mode === 'host') throw new Error('أوقف الرئيسي أولاً؛ لا تنقل الدور مع طلبات مفتوحة');
    const decoded = JSON.parse(invitation);
    if (String(decoded.epoch) !== epoch) throw new Error('بيانات المتجر مختلفة. حدّث الجهازين بالإنترنت أولاً');
    const r = await native.connect({ownerId: owner, invitation, name}); if (r.error) throw new Error(r.error);
    client = await native.read<LanClient>({ownerId: owner, kind: 'client'}); mode = 'waiter'; localStorage.setItem(key(owner), mode); localStorage.removeItem('posflow_restaurant_main_device'); status = 'بانتظار موافقة المالك على الجهاز الرئيسي'; notify();
  });
}
export async function stopLan(): Promise<void> {
  return serial(async () => {
    if ((client?.pending?.length || 0) > 0) throw new Error('الطلبات لم تصل للرئيسي؛ لا يمكن فصل الربط');
    if (mode === 'host' && hub && (hub.outbox.length || hub.snapshot.orders.some(o => ['open','sent'].includes(o.status)) || loadQueue().some(q => q.type === 'restaurant_op' && q.status !== 'completed'))) throw new Error('سدّد أو ألغِ الطلبات ورحّل الطابور قبل إيقاف الرئيسي؛ لا نقل تلقائي للدور');
    if (mode === 'host') await native.stop(); mode = 'off'; localStorage.removeItem(key(owner)); notify();
  });
}
export const lanInvitation = () => native.invitation({ownerId: owner});
export const lanPeers = () => native.peers({ownerId: owner});
export const lanApprove = (id: string, approve: boolean) => native.approve({ownerId: owner, id, approve});
export function lanRestaurantState(): RestaurantState | null {
  if (mode === 'host') return hub?.snapshot || empty;
  if (mode === 'waiter') return withPendingOps(client?.snapshot || empty, client?.pending || []);
  return null;
}
/** Shared entry for the tables screen and POS order-pay marker. Never enqueues cloud operations on waiters. */
export async function submitLanOp(op: RestaurantOp): Promise<'done' | 'queued' | null> {
  return serial(async () => {
    if (mode === 'off') return null;
    if (mode === 'host' && hub) { await saveHub(acceptLanEvent(hub, op, null)); notify(); return 'done'; }
    if (mode === 'waiter' && client) {
      if (!['order_open','order_move','order_cancel','item_add','item_cancel'].includes(op.kind)) throw new Error('هذا جهاز نادل؛ القبض من الرئيسي فقط');
      if (client.pending.length >= 500) throw new Error('طابور الجهاز ممتلئ؛ وصّله بالرئيسي');
      await saveClient({...client, pending: [...client.pending, op]}); notify(); return 'queued';
    }
    throw new Error('الشبكة لم تجهز');
  });
}
export async function lockLanOrder(id: string, lock: boolean, expected?: RestaurantState): Promise<void> {
  return serial(async () => {
    if (mode === 'waiter') throw new Error('النادل لا يقبض');
    if (mode === 'host' && hub) {
      if (!lock) {
        const current = JSON.parse(localStorage.getItem('posflow_temp_cart') || '[]') as {restaurantOrderId?: string}[];
        const held = JSON.parse(localStorage.getItem('posflow_held_carts_v1') || '[]') as {cart: {restaurantOrderId?: string}[]}[];
        if (!Array.isArray(current) || !Array.isArray(held) || [...current,...held.flatMap(c=>c.cart || [])].some(l=>l.restaurantOrderId===id) || loadQueue().some(q=>q.type==='restaurant_op' && q.data.kind==='order_pay' && q.data.id===id && q.status!=='completed')) throw new Error('احذف الطلب من جميع سلال نقطة البيع ورحّل عملية الدفع قبل فك الحجز');
      }
      if (lock && expected) {
        const lines = (state: RestaurantState) => JSON.stringify(state.items.filter(i=>i.orderId===id).sort((a,b)=>a.id.localeCompare(b.id)));
        if (lines(expected) !== lines(hub.snapshot) || expected.orders.find(o=>o.id===id)?.status !== hub.snapshot.orders.find(o=>o.id===id)?.status) throw new Error('تغيّر الطلب من جهاز آخر؛ راجع الأصناف ثم أعد الدفع');
      }
      await saveHub({...hub, lockedOrders: lock ? [...new Set([...hub.lockedOrders,id])] : hub.lockedOrders.filter(x => x !== id)}); notify(); }
  });
}
/** A single serial loop across pages; no concurrent cloud replay or journal overwrite. */
export async function tickLan(): Promise<void> {
  return serial(async () => {
    if (!owner || mode === 'off') return;
    if ((localStorage.getItem('hp_data_epoch_' + owner) || '') !== epoch) { if(mode === 'host') await native.stop(); mode='off'; status='تغيّرت بيانات المتجر؛ الشبكة متوقفة'; notify(); return; }
    try {
      if (mode === 'host' && hub) {
        await native.heartbeat({ownerId: owner});
        const {peers} = await native.peers({ownerId: owner});
        const mail = await native.read<Record<string,{op: RestaurantOp; clientId: string}>>({ownerId: owner, kind:'mail'});
        for (const {op, clientId} of Object.values(mail)) {
          if (hub.receipts[op.opId]) continue;
          const peer = peers.find(p => p.id === clientId && p.approved);
          try {
            if (!peer) throw new Error('أُلغي اقتران الجهاز');
            await saveHub(acceptLanEvent(hub, op, peer.name || 'نادل'));
          } catch(e) { await saveHub({...hub, receipts: {...hub.receipts,[op.opId]:{sequence:hub.sequence,error:String((e as Error).message),cloud:'refused'}}}); }
        }
        await native.pruneMail({ownerId: owner});
        // Native WAL first, normal queue second. A crash in between replays the SAME ids (server upsert is idempotent).
        while (hub.outbox.length) {
          const op = hub.outbox[0]; const q = addUniqueOperation('restaurant_op',{...op},`restaurant:${op.opId}`);
          if (!loadQueue().some(saved => saved.id === q.id)) throw new Error('تعذّر حفظ طابور السحابة؛ الحدث باقٍ في سجل الرئيسي');
          await saveHub({...hub, outbox:hub.outbox.slice(1),receipts:{...hub.receipts,[op.opId]:{...hub.receipts[op.opId],cloud:'queued'}}});
        }
        const queued = loadQueue(); let changed = false; const receipts = {...hub.receipts};
        for (const q of queued) if(q.type === 'restaurant_op') {
          const id=String(q.data.opId); if(!receipts[id])continue;
          const state=q.status === 'completed'?'synced':q.status === 'failed' && q.retryCount>=q.maxRetries?'refused':'queued';
          if(receipts[id].cloud!==state && !['synced','refused'].includes(receipts[id].cloud)){receipts[id]={...receipts[id],cloud:state};changed=true;}
        }
        if(changed)await saveHub({...hub,receipts});
        if(!isAppOffline() && queued.some(q=>q.type==='restaurant_op' && ['pending','processing'].includes(q.status)))requestQueueSync();
        connectedAt=Date.now();status='الجهاز الرئيسي يعمل — الطلبات محفوظة محلياً';
      } else if(mode === 'waiter' && client) {
        const first=client.pending[0];const r=await native.exchange({ownerId:owner,message:{action:'poll',...(first?{op:first}:{})}});
        if(r.error)throw new Error(r.error);
        if(r.pendingApproval){status='بانتظار موافقة المالك على الرئيسي';notify();return;}
        const receipt=first?r.receipts?.[first.opId]:null;
        const rejected=[...client.rejected];
        for(const [id,result] of Object.entries(r.receipts || {})) if(result.error && !rejected.some(x=>x.opId===id)) rejected.push({opId:id,error:result.error});
        await saveClient({...client,snapshot:r.snapshot,menu:r.menu,receipts:r.receipts,pending:receipt?client.pending.slice(1):client.pending,rejected});
        connectedAt=Date.now();status=receipt?.error?`طلب مرفوض: ${receipt.error}`:client.pending.length?'إرسال الطلبات إلى الرئيسي…':'متصل بالرئيسي — لا يلزم الإنترنت';
      }
    } catch(e) { status=`لم يصل للرئيسي: ${(e as Error).message || 'انقطع الاتصال'}`; }
    notify();
  });
}
/** A paired waiter cannot hand an order to POS even through an old cart callback. */
export const isLanWaiter = () => mode === 'waiter';
export async function currentLanOwner(): Promise<string> { return await getOwnerIdForInsert() || ''; }

bindRestaurantLan({state:lanRestaurantState,submit:submitLanOp,waiter:isLanWaiter,outcome:(opId,error)=>{
  void serial(async()=>{if(mode==='host'&&hub?.receipts[opId]){await saveHub({...hub,receipts:{...hub.receipts,[opId]:{...hub.receipts[opId],cloud:error?'refused':'synced',...(error?{error}: {})}}});notify();}}).catch(e=>console.error('[RestaurantLAN] cloud receipt failed',e));
}});
