import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { NativeMLKitScanner } from '@/components/barcode/NativeMLKitScanner';
import { useAuth } from '@/hooks/auth-context';
import { useUserRole } from '@/hooks/user-role-context';
import { useLanguage } from '@/hooks/language-context';
import { subscribeToEvent } from '@/lib/events';
import { getOwnerIdForInsert } from '@/lib/supabase-store';
import { loadProductsCloud } from '@/lib/cloud/products-cloud';
import { loadRestaurantState, restaurantView } from '@/lib/cloud/restaurant-cloud';
import { isItemSellable } from '@/lib/restaurant-items';
import { orderTotal, type RestaurantOp } from '@/lib/restaurant-orders';
import { deviceNowIso } from '@/lib/device-clock';
import { formatCurrency } from '@/lib/utils';
import { initializeLan, isLanWaiter, LAN_CHANGED, lanApprove, lanAvailable, lanInvitation, lanPeers, lanRestaurantState, lanStatus, pairLan, startLanHost, stopLan, submitLanOp, tickLan } from '@/lib/restaurant-lan';

export function RestaurantLanBoundary({children}: {children: ReactNode}) {
  const {user} = useAuth(); const {isOwner, isLoading} = useUserRole();
  const [ready,setReady] = useState(false); const [,render] = useState(0);
  useEffect(() => subscribeToEvent(LAN_CHANGED,()=>render(n=>n+1)),[]);
  useEffect(()=>{
    let alive=true;let timer:ReturnType<typeof setTimeout>;
    setReady(false);
    if(isLoading)return;
    const run=async()=>{
      const owner=user?await getOwnerIdForInsert():'';
      if(!alive)return;
      try { await initializeLan(owner || '',isOwner); } catch(e) { console.error('[RestaurantLAN] initialize failed',e); }
      if(!alive)return;setReady(true);
      const loop=async()=>{if(!alive)return;await tickLan();if(alive)timer=setTimeout(()=>void loop(),850);};void loop();
    };void run();
    return()=>{alive=false;clearTimeout(timer);};
  },[user?.id,isOwner,isLoading]); // eslint-disable-line react-hooks/exhaustive-deps
  if(!ready)return <div className="p-6">تهيئة الجهاز…</div>;
  return isLanWaiter()?<LanWaiter />:<>{children}</>;
}

export function RestaurantLanSettings({isOwner}: {isOwner: boolean}) {
  const {language}=useLanguage();const tx=(ar:string,en:string)=>language==='en'?en:ar;
  const [open,setOpen]=useState(false),[supported,setSupported]=useState(false),[invite,setInvite]=useState(''),[code,setCode]=useState(''),[name,setName]=useState(''),[scan,setScan]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [peers,setPeers]=useState<{id:string;name:string;approved:boolean}[]>([]);
  const qr=useRef<HTMLDivElement>(null);const [,render]=useState(0);
  const state=lanStatus();
  useEffect(()=>subscribeToEvent(LAN_CHANGED,()=>render(n=>n+1)),[]);
  useEffect(()=>{void lanAvailable().then(setSupported);},[]);
  useEffect(()=>{
    if(!open || state.mode!=='host')return;
    const poll=()=>{void lanPeers().then(r=>setPeers(r.peers)).catch(()=>{});};poll();const id=setInterval(poll,1500);return()=>clearInterval(id);
  },[open,state.mode]);
  useEffect(()=>{
    if(!invite||!qr.current)return;let alive=true;
    import('@zxing/library').then(({BrowserQRCodeSvgWriter})=>{if(alive&&qr.current){qr.current.replaceChildren(new BrowserQRCodeSvgWriter().write(invite,260,260));}}).catch(()=>setError('تعذر عرض الرمز؛ يمكن نسخ رمز الربط النصي'));
    return()=>{alive=false;};
  },[invite]);
  const act=async(job:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await job();}catch(e){setError((e as Error).message);}finally{setBusy(false);render(n=>n+1);}};
  return <>
    <Button variant="outline" onClick={()=>setOpen(true)}>{tx('ربط الأجهزة بدون إنترنت','Offline device link')}</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-w-xl"><DialogHeader><DialogTitle>{tx('شبكة طلبات المطعم','Restaurant order network')}</DialogTitle></DialogHeader><DialogBody>
      <div className="space-y-3">
        <p>{tx('الجهازان على نفس الواي فاي. سجّل دخولهما إلى المتجر أولاً بالإنترنت. النادل يرسل الطلبات فقط، والرئيسي وحده يقبض.','Use the same private Wi-Fi. Sign both devices into this store online first. Waiters send orders; only the main device collects payment.')}</p>
        {!supported?<p className="text-destructive">{tx('يلزم APK الجديد على أندرويد. التحديث الحي وحده لا يضيف الاتصال المحلي. ويندوز غير مدعوم في هذه المرحلة.','Install the new Android APK. A live update cannot add native networking. Windows is not supported in this stage.')}</p>:<>
          <p role="status">{state.status || tx('الربط متوقف','Link off')}</p>
          {isOwner&&state.mode!=='waiter'&&<Button disabled={busy} onClick={()=>void act(async()=>{
            if(state.mode!=='host'&&!window.confirm(tx('تأكد أن هذا هو الجهاز الرئيسي الوحيد في المتجر. لا تشغّل رئيسياً آخر أثناء العمل. متابعة؟','Confirm this is the only main device in the store. Do not start another main while orders are active. Continue?')))return;
            const [r,products]=await Promise.all([loadRestaurantState(),loadProductsCloud()]);
            await startLanHost(restaurantView(r.state),products.filter(p=>isItemSellable(p,'restaurant')&&!p.barcode?.startsWith('POSFLOW-RESTAURANT-')).map(p=>({id:p.id,name:p.name,salePrice:p.salePrice,fractional:p.trackByUnit==='bulk'})));
          })}>{state.mode==='host'?tx('تحديث قائمة الأصناف','Refresh menu'):tx('تشغيل هذا الجهاز رئيسياً','Start main device')}</Button>}
          {state.mode==='host'&&<>
            <p>{tx('أبقِ التطبيق مفتوحاً. لا يوجد نقل تلقائي للرئيسي. بعد إعادة تشغيله افتح PosFlow مجدداً.','Keep the app open. There is no automatic main-device takeover. Reopen PosFlow after restarting it.')}</p>
            <Button disabled={busy} onClick={()=>void act(async()=>setInvite(JSON.stringify(await lanInvitation())))}>{tx('رمز ربط جديد — 5 دقائق','New pairing QR — 5 minutes')}</Button>
            {invite&&<><div ref={qr} className="bg-white w-fit mx-auto" dir="ltr"/><details><summary>{tx('رمز الربط النصي','Text pairing code')}</summary><textarea readOnly value={invite} className="w-full h-24 text-xs border rounded" dir="ltr"/></details></>}
            {peers.map(p=><div key={p.id} className="border rounded p-2 space-x-2"><b>{p.name||tx('جهاز نادل','Waiter device')}</b><span dir="ltr"> {p.id.slice(0,8)} </span>
              {!p.approved&&<Button disabled={busy} onClick={()=>void act(()=>lanApprove(p.id,true))}>{tx('موافقة','Approve')}</Button>}
              <Button variant="outline" disabled={busy} onClick={()=>void act(()=>lanApprove(p.id,false))}>{tx('إلغاء الربط','Revoke')}</Button></div>)}
            <p className="text-xs">{tx('طابق الاسم ورقم الجهاز مع شاشة النادل قبل الموافقة. لا تشارك رمز الربط خارج موظفي المتجر.','Compare the name and device number with the waiter screen before approval. Keep pairing codes private.')}</p>
          </>}
          {state.mode!=='host'&&<>
            <Input value={name} onChange={e=>setName(e.target.value)} maxLength={60} placeholder={tx('اسم النادل / الجهاز','Waiter / device name')}/>
            <Button disabled={busy} onClick={()=>setScan(true)}>{tx('مسح رمز الرئيسي','Scan main-device QR')}</Button>
            <textarea value={code} onChange={e=>setCode(e.target.value)} className="border rounded w-full h-20 p-2" dir="ltr" placeholder={tx('أو الصق رمز الربط النصي','Or paste pairing code')}/>
            <Button disabled={busy||!name.trim()||!code.trim()} onClick={()=>void act(()=>pairLan(code,name.trim()))}>{tx('ربط كنادل','Pair as waiter')}</Button>
          </>}
          {state.mode!=='off'&&<Button variant="outline" disabled={busy} onClick={()=>void act(stopLan)}>{tx('إيقاف / فصل الربط','Stop / disconnect')}</Button>}
        </>}
        {error&&<p role="alert" className="text-destructive">{error}</p>}
      </div>
    </DialogBody></DialogContent></Dialog>
    {scan&&Capacitor.isNativePlatform()&&<NativeMLKitScanner isOpen onClose={()=>setScan(false)} onScan={value=>{setCode(value);setScan(false);}}/>}
  </>;
}

function LanWaiter(){
  const {language}=useLanguage();const tx=useCallback((ar:string,en:string)=>language==='en'?en:ar,[language]);
  const [,render]=useState(0);const [selected,setSelected]=useState(''),[search,setSearch]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>subscribeToEvent(LAN_CHANGED,()=>render(n=>n+1)),[]);
  const s=lanRestaurantState()||{tables:[],orders:[],items:[]},ls=lanStatus();
  const orders=s.orders.filter(o=>['open','sent'].includes(o.status));
  const order=orders.find(o=>o.id===selected);const items=s.items.filter(i=>i.orderId===selected);
  const act=async(input:Record<string,unknown>)=>{
    setBusy(true);setError('');try{await submitLanOp({...input,opId:crypto.randomUUID(),at:deviceNowIso()} as RestaurantOp);}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  };
  return <main dir={language==='en'?'ltr':'rtl'} className="p-4 space-y-4 max-w-5xl mx-auto">
    <h1 className="text-xl font-bold">{tx('جهاز النادل — الطلبات فقط','Waiter device — orders only')}</h1>
    <p role="status" className={ls.connected?'text-emerald-600':'text-orange-600'}>{ls.status}</p>
    <p>{tx(`على هذا الجهاز ولم تصل: ${ls.pending}`,`On this device, not received: ${ls.pending}`)}</p>
    <p className="text-sm">{tx('«وصل للرئيسي» يعني حُفظ عليه، وليس أنه وصل إلى السحابة. القبض غير متاح هنا.','Received by main means saved there, not uploaded to the cloud. Payment is unavailable here.')}</p>
    <p dir="ltr" className="text-xs">{ls.clientId?.slice(0,8)}</p>
    <p className="text-sm">{tx(`وصل للرئيسي: ${ls.received} · تزامن مع السحابة: ${ls.synced}`,`Received by main: ${ls.received} · Cloud synced: ${ls.synced}`)}</p>
    <RestaurantLanSettings isOwner={false}/>
    <div className="flex flex-wrap gap-2">{s.tables.filter(t=>!t.archived).map(t=><Button key={t.id} disabled={busy} variant="outline" onClick={()=>{
      const current=orders.find(o=>o.tableId===t.id&&o.status==='open');if(current){setSelected(current.id);return;}
      const id=crypto.randomUUID();void act({kind:'order_open',id,orderType:'table',tableId:t.id}).then(()=>setSelected(id));
    }}>{t.name}</Button>)}<Button disabled={busy} variant="outline" onClick={()=>{const id=crypto.randomUUID();void act({kind:'order_open',id,orderType:'takeaway',tableId:null}).then(()=>setSelected(id));}}>{tx('سفري','Takeaway')}</Button></div>
    <div className="grid md:grid-cols-2 gap-4"><section className="space-y-2">
      {orders.map(o=><Button key={o.id} variant={o.id===selected?'default':'outline'} className="w-full justify-between" onClick={()=>setSelected(o.id)}><span>{s.tables.find(t=>t.id===o.tableId)?.name||tx('سفري / توصيل','Takeaway / delivery')}</span><span>{formatCurrency(orderTotal(s,o.id))}</span></Button>)}
    </section><section className="border rounded p-3 space-y-3">
      {order?<><h2 className="font-bold">{tx('أصناف الطلب','Order items')}</h2>
        {items.map(i=><div key={i.id} className="flex justify-between gap-2 border-b py-2"><span className={i.status==='cancelled'?'line-through':''}>{i.productName} × {i.quantity}</span>{i.status==='active'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void act({kind:'item_cancel',id:i.id,orderId:order.id})}>{tx('إلغاء الصنف','Cancel item')}</Button>}</div>)}
        <Button disabled={busy} variant="destructive" onClick={()=>{if(window.confirm(tx('إلغاء هذا الطلب؟','Cancel this order?')))void act({kind:'order_cancel',id:order.id});}}>{tx('إلغاء الطلب','Cancel order')}</Button>
        {order.status==='open'&&<><Input value={search} onChange={e=>setSearch(e.target.value)} placeholder={tx('بحث صنف','Find item')}/><div className="grid grid-cols-2 gap-2">{ls.clientMenu.filter(p=>p.name.toLowerCase().includes(search.toLowerCase())).slice(0,60).map(p=><Button key={p.id} className="h-auto whitespace-normal py-3" variant="outline" disabled={busy} onClick={()=>void act({kind:'item_add',id:crypto.randomUUID(),orderId:order.id,productId:p.id,productName:p.name,unitPrice:p.salePrice,quantity:1})}>{p.name}<br/>{formatCurrency(p.salePrice)}</Button>)}</div></>}
      </>:<p>{tx('اختر طاولة أو طلباً','Select a table or order')}</p>}
    </section></div>
    {ls.rejected.length>0&&<div role="alert" className="border border-destructive p-3"><b>{tx('لم تُنفذ هذه الطلبات — راجع المحاسب','These events were refused — ask the cashier')}</b>{ls.rejected.map(r=><p key={r.opId}>{r.opId.slice(0,8)}: {r.error}</p>)}</div>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </main>;
}
