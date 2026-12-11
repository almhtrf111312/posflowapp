package com.posflow.app.lan;
import android.content.Intent;
import android.os.SystemClock;
import android.view.WindowManager;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;

@CapacitorPlugin(name="RestaurantLan")
public class RestaurantLanPlugin extends Plugin{
 private final ExecutorService io=Executors.newSingleThreadExecutor();
 private interface Work{JSONObject run()throws Exception;}
 private void work(PluginCall call,Work w){io.execute(()->{try{call.resolve(new JSObject(w.run().toString()));}catch(Exception e){call.reject(e.getMessage()==null?"LAN failed":e.getMessage(),e);}});}
 private String owner(PluginCall c){String o=c.getString("ownerId","");if(!o.matches("[a-fA-F0-9-]{36}"))throw new IllegalArgumentException("Invalid store");return o;}
 @PluginMethod public void available(PluginCall c){c.resolve(new JSObject().put("version",1));}
 @PluginMethod public void read(PluginCall c){work(c,()->LanFiles.read(getContext(),owner(c),c.getString("kind","")));}
 @PluginMethod public void write(PluginCall c){work(c,()->{LanFiles.write(getContext(),owner(c),c.getString("kind",""),c.getObject("value",new JSObject()));return new JSONObject();});}
 @PluginMethod public void start(PluginCall c){work(c,()->{
  String o=owner(c);RestaurantLanService.wifi(getContext());
  Intent i=new Intent(getContext(),RestaurantLanService.class).putExtra("ownerId",o);getContext().startForegroundService(i);
  getActivity().runOnUiThread(()->getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
  return new JSONObject();
 });}
 @PluginMethod public void stop(PluginCall c){work(c,()->{getContext().stopService(new Intent(getContext(),RestaurantLanService.class));getActivity().runOnUiThread(()->getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));return new JSONObject();});}
 @PluginMethod public void heartbeat(PluginCall c){work(c,()->{
  RestaurantLanService s=RestaurantLanService.instance;if(s==null||!s.owner.equals(owner(c)))throw new IllegalStateException("الرئيسي غير متصل");
  s.heartbeat=SystemClock.elapsedRealtime();return new JSONObject();
 });}
 @PluginMethod public void invitation(PluginCall c){work(c,()->{RestaurantLanService s=RestaurantLanService.instance;if(s==null||!s.owner.equals(owner(c)))throw new IllegalStateException("الرئيسي غير متصل");return s.invite();});}
 @PluginMethod public void peers(PluginCall c){work(c,()->{
  JSONObject all=LanFiles.read(getContext(),owner(c),"peers"),out=new JSONObject();JSONArray peers=new JSONArray();
  for(Iterator<String> it=all.keys();it.hasNext();){String id=it.next();JSONObject p=all.getJSONObject(id);peers.put(new JSONObject().put("id",id).put("name",p.optString("name")).put("approved",p.optBoolean("approved")));}
  return out.put("peers",peers);
 });}
 @PluginMethod public void approve(PluginCall c){work(c,()->{
  synchronized(LanFiles.class){String o=owner(c);JSONObject all=LanFiles.read(getContext(),o,"peers");String id=c.getString("id","");
  if(c.getBoolean("approve",false)){if(!all.has(id))throw new IllegalArgumentException("Unknown device");all.getJSONObject(id).put("approved",true);}else all.remove(id);
  LanFiles.write(getContext(),o,"peers",all);return new JSONObject();}
 });}
 /** Remove only already processed inbox entries, without racing a network submission. */
 @PluginMethod public void pruneMail(PluginCall c){work(c,()->{
  synchronized(LanFiles.class){String o=owner(c);JSONObject mail=LanFiles.read(getContext(),o,"mail"),hub=LanFiles.read(getContext(),o,"hub"),receipts=hub.optJSONObject("receipts");
   if(receipts!=null)for(Iterator<String> it=receipts.keys();it.hasNext();)mail.remove(it.next());LanFiles.write(getContext(),o,"mail",mail);return new JSONObject();}
 });}
 @PluginMethod public void connect(PluginCall c){work(c,()->{
  String o=owner(c);JSONObject invitation=new JSONObject(c.getString("invitation",""));
  if(invitation.optInt("v")!=1||!o.equals(invitation.optString("ownerId"))||System.currentTimeMillis()>invitation.optLong("expires"))throw new SecurityException("رمز منتهي أو متجر مختلف");
  JSONObject prior=LanFiles.read(getContext(),o,"client");
  JSONObject previous=prior.optJSONObject("connection");
  boolean same=previous!=null&&previous.optString("pin").equals(invitation.optString("pin"))&&previous.optString("epoch").equals(invitation.optString("epoch"));
  if(!same&&prior.optJSONArray("pending")!=null&&prior.getJSONArray("pending").length()>0)throw new IllegalStateException("أرسل الطلبات المعلقة قبل تغيير الرئيسي");
  String name=c.getString("name","");
  JSONObject config=same?prior:new JSONObject().put("clientId",UUID.randomUUID().toString()).put("clientToken",RestaurantLanService.token()).put("pending",new JSONArray()).put("rejected",new JSONArray());
  config.put("connection",invitation).put("name",name.substring(0,Math.min(60,name.length())));
  // Validate endpoint and TLS pin before saving any new pairing.
  JSONObject reply=request(o,config,new JSONObject().put("action","pair"));if(reply.has("error"))throw new SecurityException(reply.getString("error"));
  LanFiles.write(getContext(),o,"client",config);return reply;
 });}
 @PluginMethod public void exchange(PluginCall c){work(c,()->{
  String o=owner(c);JSONObject config=LanFiles.read(getContext(),o,"client");
  return request(o,config,c.getObject("message",new JSObject()));
 });}
 private JSONObject request(String o,JSONObject config,JSONObject msg)throws Exception{
  JSONObject target=config.getJSONObject("connection");String host=target.getString("host");
  if(!host.matches("[0-9.]{7,15}"))throw new SecurityException("Local IPv4 only");
  InetAddress a=InetAddress.getByName(host);if(!RestaurantLanService.localPeer(getContext(),a))throw new SecurityException("الجهاز الرئيسي ليس على شبكة الواي فاي نفسها");
  int port=target.getInt("port");if(port<1024||port>65535)throw new SecurityException("Invalid port");
  try(java.net.Socket raw=RestaurantLanService.wifi(getContext()).getSocketFactory().createSocket()){
   raw.connect(new InetSocketAddress(a,port),2500);raw.setSoTimeout(5000);
   try(SSLSocket s=(SSLSocket)LanTls.client(target.getString("pin")).getSocketFactory().createSocket(raw,host,port,true)){
    s.setEnabledProtocols(new String[]{"TLSv1.2"});s.setSoTimeout(5000);s.startHandshake();
    msg.put("ownerId",o).put("epoch",target.optString("epoch")).put("clientId",config.getString("clientId")).put("clientToken",config.getString("clientToken"))
     .put("name",config.optString("name")).put("invite",target.optString("invite"));
    RestaurantLanService.writeFrame(s.getOutputStream(),msg);return RestaurantLanService.readFrame(s.getInputStream());
   }
  }
 }
}
