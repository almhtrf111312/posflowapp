package com.posflow.app.lan;
import android.app.*;
import android.content.*;
import android.net.*;
import android.net.nsd.*;
import android.os.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;
/** Owner-started private-LAN TLS hub. No cloud credentials or money endpoints. */
public class RestaurantLanService extends Service{
 static volatile RestaurantLanService instance;
 volatile String owner="";volatile long heartbeat;
 private SSLServerSocket socket;
 private final ExecutorService workers=new ThreadPoolExecutor(2,4,30,TimeUnit.SECONDS,new ArrayBlockingQueue<>(16),new ThreadPoolExecutor.AbortPolicy());
 private NsdManager nsd;private NsdManager.RegistrationListener registration;
 private String invitation="";private long expires;
 static String token(){byte[] b=new byte[32];new SecureRandom().nextBytes(b);return android.util.Base64.encodeToString(b,android.util.Base64.NO_WRAP|android.util.Base64.URL_SAFE);}
 static boolean equal(String a,String b){return !a.isEmpty()&&MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8),b.getBytes(StandardCharsets.UTF_8));}
 public void onCreate(){
  super.onCreate();instance=this;
  NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
  nm.createNotificationChannel(new NotificationChannel("restaurant_lan","شبكة طلبات المطعم",NotificationManager.IMPORTANCE_LOW));
  PendingIntent open=PendingIntent.getActivity(this,0,getPackageManager().getLaunchIntentForPackage(getPackageName()),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
  startForeground(7261,new Notification.Builder(this,"restaurant_lan").setSmallIcon(android.R.drawable.stat_notify_sync)
   .setContentTitle("PosFlow: الجهاز الرئيسي للطلبات").setContentText("أبقِ التطبيق مفتوحاً لاستقبال طلبات النادل").setContentIntent(open).setOngoing(true).build());
 }
 public int onStartCommand(Intent i,int flags,int id){
  String next=i==null?"":i.getStringExtra("ownerId");
  if(next==null||!next.matches("[a-fA-F0-9-]{36}")){stopSelf();return START_NOT_STICKY;}
  if(socket!=null){if(!owner.equals(next))stopSelf();return START_NOT_STICKY;}
  owner=next;heartbeat=SystemClock.elapsedRealtime();
  try{
   socket=(SSLServerSocket)LanTls.server().getServerSocketFactory().createServerSocket(45971,16);socket.setEnabledProtocols(new String[]{"TLSv1.2"});
   nsd=(NsdManager)getSystemService(NSD_SERVICE);
   NsdServiceInfo info=new NsdServiceInfo();info.setServiceName("PosFlow-"+owner.substring(0,8));info.setServiceType("_posflow._tcp.");info.setPort(socket.getLocalPort());
   registration=new NsdManager.RegistrationListener(){public void onServiceRegistered(NsdServiceInfo s){}public void onRegistrationFailed(NsdServiceInfo s,int e){}public void onServiceUnregistered(NsdServiceInfo s){}public void onUnregistrationFailed(NsdServiceInfo s,int e){}};
   nsd.registerService(info,NsdManager.PROTOCOL_DNS_SD,registration);
   new Thread(()->{while(socket!=null&&!socket.isClosed()){
    SSLSocket client=null;try{client=(SSLSocket)socket.accept();final SSLSocket accepted=client;workers.execute(()->handle(accepted));}
    catch(Exception e){if(client!=null)try{client.close();}catch(Exception ignored){}}
   }},"PosFlow-LAN").start();
  }catch(Exception e){android.util.Log.e("PosFlowLAN","Cannot start local hub",e);stopSelf();}return START_NOT_STICKY;
 }
 public IBinder onBind(Intent i){return null;}
 public void onDestroy(){instance=null;if(socket!=null)try{socket.close();}catch(Exception ignored){}workers.shutdownNow();if(nsd!=null&&registration!=null)try{nsd.unregisterService(registration);}catch(Exception ignored){}super.onDestroy();}
 static Network wifi(Context c){
  ConnectivityManager cm=(ConnectivityManager)c.getSystemService(CONNECTIVITY_SERVICE);
  for(Network n:cm.getAllNetworks()){NetworkCapabilities cp=cm.getNetworkCapabilities(n);if(cp!=null&&cp.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))return n;}
  throw new IllegalStateException("اتصل بشبكة واي فاي خاصة، حتى لو بلا إنترنت");
 }
 static String address(Context c){
  ConnectivityManager cm=(ConnectivityManager)c.getSystemService(CONNECTIVITY_SERVICE);LinkProperties p=cm.getLinkProperties(wifi(c));
  if(p!=null)for(LinkAddress a:p.getLinkAddresses())if(a.getAddress() instanceof Inet4Address&&a.getAddress().isSiteLocalAddress())return a.getAddress().getHostAddress();
  throw new IllegalStateException("لا يوجد عنوان واي فاي محلي");
 }
 static boolean localPeer(Context c,InetAddress a){
  if(!(a instanceof Inet4Address)||!a.isSiteLocalAddress())return false;
  ConnectivityManager cm=(ConnectivityManager)c.getSystemService(CONNECTIVITY_SERVICE);
  try{LinkProperties p=cm.getLinkProperties(wifi(c));if(p!=null)for(LinkAddress l:p.getLinkAddresses()){
   if(!(l.getAddress() instanceof Inet4Address))continue;byte[] x=l.getAddress().getAddress(),y=a.getAddress();int bits=l.getPrefixLength();boolean same=true;
   for(int j=0;j<4;j++){int mask=bits>=8?255:bits<=0?0:(255<<(8-bits))&255;if((x[j]&mask)!=(y[j]&mask))same=false;bits-=8;}if(same)return true;
  }}catch(Exception ignored){}return false;
 }
 synchronized JSONObject invite()throws Exception{
  if(socket==null||socket.isClosed())throw new IOException("الجهاز الرئيسي لم يبدأ بعد");
  invitation=token();expires=System.currentTimeMillis()+300000;
  return new JSONObject().put("v",1).put("host",address(this)).put("port",socket.getLocalPort())
   .put("pin",LanTls.fingerprint(LanTls.keys().getCertificate(LanTls.ALIAS).getEncoded())).put("ownerId",owner).put("invite",invitation).put("expires",expires)
   .put("epoch",LanFiles.read(this,owner,"hub").optString("epoch"));
 }
 static JSONObject readFrame(InputStream in)throws Exception{DataInputStream d=new DataInputStream(in);int size=d.readInt();if(size<2||size>2*1024*1024)throw new IOException("LAN frame too large");byte[] b=new byte[size];d.readFully(b);return new JSONObject(new String(b,StandardCharsets.UTF_8));}
 static void writeFrame(OutputStream out,JSONObject v)throws Exception{byte[] b=v.toString().getBytes(StandardCharsets.UTF_8);if(b.length>2*1024*1024)throw new IOException("LAN snapshot too large");DataOutputStream d=new DataOutputStream(out);d.writeInt(b.length);d.write(b);d.flush();}
 private void handle(SSLSocket c){
  try(SSLSocket ignored=c){c.setSoTimeout(5000);if(!localPeer(this,c.getInetAddress())||SystemClock.elapsedRealtime()-heartbeat>12000)return;
   c.startHandshake();JSONObject r=readFrame(c.getInputStream()),answer;
   try{synchronized(LanFiles.class){answer=exchange(r);}}catch(Exception e){answer=new JSONObject().put("error",e.getMessage()==null?"رفض الاتصال":e.getMessage());}writeFrame(c.getOutputStream(),answer);
  }catch(Exception e){/* Loss of reply: the waiter retries the same saved event. */}
 }
 private synchronized JSONObject exchange(JSONObject r)throws Exception{
  if(!owner.equals(r.optString("ownerId")))throw new SecurityException("متجر مختلف");JSONObject hub=LanFiles.read(this,owner,"hub");
  if(!hub.optString("epoch").equals(r.optString("epoch")))throw new SecurityException("تغيّرت بيانات المتجر؛ أعد الاقتران");
  String id=r.optString("clientId"),secret=r.optString("clientToken");
  if(!id.matches("[a-fA-F0-9-]{36}")||secret.length()<40||secret.length()>100)throw new SecurityException("هوية غير صالحة");
  JSONObject peers=LanFiles.read(this,owner,"peers"),peer=peers.optJSONObject(id);
  if(r.optString("action").equals("pair")&&(peer==null||!peer.optBoolean("approved"))){
   if(!equal(invitation,r.optString("invite"))||System.currentTimeMillis()>expires)throw new SecurityException("انتهى رمز الربط؛ أنشئ رمزاً جديداً");
   if(peer==null&&peers.length()>=32)throw new SecurityException("حد الأجهزة 32");
   if(peer==null||!equal(peer.optString("token"),secret)){
    String name=r.optString("name");peer=new JSONObject().put("token",secret).put("name",name.substring(0,Math.min(60,name.length()))).put("approved",false);
    peers.put(id,peer);LanFiles.write(this,owner,"peers",peers);
   }
  }
  if(peer==null||!equal(peer.optString("token"),secret))throw new SecurityException("الجهاز غير مقترن");
  if(!peer.optBoolean("approved"))return new JSONObject().put("pendingApproval",true);
  JSONObject op=r.optJSONObject("op");if(op!=null){String kind=op.optString("kind"),opId=op.optString("opId");
   if(!Arrays.asList("order_open","order_move","order_cancel","item_add","item_cancel").contains(kind))throw new SecurityException("النادل يرسل طلبات فقط ولا يقبض");
   if(!opId.matches("[a-fA-F0-9-]{36}")||op.toString().length()>12000)throw new SecurityException("حدث غير صالح");
   JSONObject receipts=hub.optJSONObject("receipts");if(receipts==null||!receipts.has(opId)){
    JSONObject mail=LanFiles.read(this,owner,"mail");if(!mail.has(opId)){if(mail.length()>=500)throw new IOException("الرئيسي مشغول؛ الطلب باقٍ على جهازك");mail.put(opId,new JSONObject().put("op",op).put("clientId",id));LanFiles.write(this,owner,"mail",mail);}
   }
  }
  return new JSONObject().put("snapshot",hub.optJSONObject("snapshot")).put("menu",hub.optJSONArray("menu"))
   .put("receipts",hub.optJSONObject("receipts")).put("sequence",hub.optLong("sequence"));
 }
}
