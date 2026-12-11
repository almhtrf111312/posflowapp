package com.posflow.app.lan;
import android.app.Activity;
import android.content.Intent;
import android.os.SystemClock;
import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.view.WindowManager;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.*;
import java.io.IOException;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;

@CapacitorPlugin(name = "RestaurantLan")
public class RestaurantLanPlugin extends Plugin {
 private final ExecutorService io = Executors.newSingleThreadExecutor();
 private final ExecutorService net = Executors.newFixedThreadPool(2);
 private interface Work { JSONObject run() throws Exception; }

 private void work(ExecutorService exec, PluginCall call, Work w) {
  exec.execute(() -> {
   try { call.resolve(new JSObject(w.run().toString())); }
   catch (Exception e) { call.reject(e.getMessage() == null ? "LAN failed" : e.getMessage(), e); }
  });
 }

 @Override
 protected void handleOnDestroy() {
  io.shutdownNow();
  net.shutdownNow();
  super.handleOnDestroy();
 }

 private String owner(PluginCall c) {
  String o = c.getString("ownerId", "");
  if (!o.matches("[a-fA-F0-9-]{36}")) throw new IllegalArgumentException("Invalid store");
  return o;
 }

 private void setKeepScreenOn(boolean on) {
  final Activity act = getActivity();
  if (act == null) return;
  act.runOnUiThread(() -> {
   if (!act.isFinishing() && act.getWindow() != null) {
    if (on) act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    else act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
   }
  });
 }

 @PluginMethod public void available(PluginCall c) {
  c.resolve(new JSObject().put("version", 4).put("credentialSupport", LanCredential.supported()));
 }

 @PluginMethod public void diagnostics(PluginCall c) {
  work(io, c, () -> RestaurantLanService.diagnostics(getContext()));
 }

 @PluginMethod public void deviceIdentity(PluginCall c) {
  work(io, c, () -> new JSONObject().put("pin", LanTls.pin()));
 }

 @PluginMethod public void read(PluginCall c) {
  work(io, c, () -> LanFiles.read(getContext(), owner(c), c.getString("kind", "")));
 }

 @PluginMethod public void write(PluginCall c) {
  work(io, c, () -> {
   LanFiles.write(getContext(), owner(c), c.getString("kind", ""), c.getObject("value", new JSObject()));
   return new JSONObject();
  });
 }

 @PluginMethod public void start(PluginCall c) {
  work(io, c, () -> {
   String o = owner(c);
   String lanSecret = c.getString("lanSecret", "");
   String credential = c.getString("credential", "");
   if (LanCredential.supported()) LanCredential.verify(credential, o, "owner", LanTls.pin());
   RestaurantLanService.address(getContext());
   Intent i = new Intent(getContext(), RestaurantLanService.class)
    .putExtra("ownerId", o)
    .putExtra("lanSecret", lanSecret)
    .putExtra("credential", credential);
   getContext().startForegroundService(i);
   setKeepScreenOn(true);
   return new JSONObject();
  });
 }

 @PluginMethod public void hostAddress(PluginCall c) {
  work(io, c, () -> new JSONObject().put("host", RestaurantLanService.address(getContext())));
 }

 @PluginMethod public void stop(PluginCall c) {
  work(io, c, () -> {
   getContext().stopService(new Intent(getContext(), RestaurantLanService.class));
   setKeepScreenOn(false);
   return new JSONObject();
  });
 }

 @PluginMethod public void heartbeat(PluginCall c) {
  work(io, c, () -> {
   RestaurantLanService s = RestaurantLanService.instance;
   if (s == null || !s.owner.equals(owner(c)) || !s.isListening()) throw new IllegalStateException("الرئيسي غير متصل");
   RestaurantLanService.address(getContext()); // A stale service is not a live local link.
   if (!s.ownerAuthorized()) throw new SecurityException("تصريح الشبكة الداخلية منتهي؛ يتجدد تلقائياً بالإنترنت");
   s.heartbeat = SystemClock.elapsedRealtime();
   return new JSONObject();
  });
 }

 @PluginMethod public void invitation(PluginCall c) {
  work(io, c, () -> {
   RestaurantLanService s = RestaurantLanService.instance;
   if (s == null || !s.owner.equals(owner(c))) throw new IllegalStateException("الرئيسي غير متصل");
   return s.invite();
  });
 }

 @PluginMethod public void peers(PluginCall c) {
  work(io, c, () -> {
   JSONObject all = LanFiles.read(getContext(), owner(c), "peers"), out = new JSONObject();
   JSONArray peers = new JSONArray();
   for (Iterator<String> it = all.keys(); it.hasNext(); ) {
    String id = it.next();
    JSONObject p = all.getJSONObject(id);
    peers.put(new JSONObject().put("id", id).put("name", p.optString("name")).put("approved", p.optBoolean("approved")));
   }
   return out.put("peers", peers);
  });
 }

 @PluginMethod public void approve(PluginCall c) {
  work(io, c, () -> {
   synchronized (LanFiles.class) {
    String o = owner(c);
    JSONObject all = LanFiles.read(getContext(), o, "peers");
    String id = c.getString("id", "");
    if (c.getBoolean("approve", false)) {
     if (!all.has(id)) throw new IllegalArgumentException("Unknown device");
     JSONObject peer = all.getJSONObject(id);
     if (!peer.optBoolean("blocked")) peer.put("approved", true);
    } else {
     JSONObject peer = all.optJSONObject(id);
     if (peer != null) peer.put("approved", false).put("blocked", true);
    }
    LanFiles.write(getContext(), o, "peers", all);
    return new JSONObject();
   }
  });
 }

 /** Remove only already processed inbox entries, without racing a network submission. */
 @PluginMethod public void pruneMail(PluginCall c) {
  work(io, c, () -> {
   synchronized (LanFiles.class) {
    String o = owner(c);
    JSONObject mail = LanFiles.read(getContext(), o, "mail");
    JSONObject hub = LanFiles.read(getContext(), o, "hub");
    JSONObject receipts = hub.optJSONObject("receipts");
    if (receipts != null) {
     for (Iterator<String> it = receipts.keys(); it.hasNext(); ) mail.remove(it.next());
    }
    LanFiles.write(getContext(), o, "mail", mail);
    return new JSONObject();
   }
  });
 }

 /**
  * Authenticated Zero-Config Auto-Discovery + Auto-Connect for cashiers on the same local Wi-Fi.
  * Sends a random probe nonce over UDP, verifies HMAC-SHA256 on the owner's reply before trusting host/pin,
  * and binds the owner's TLS cert pin into the auto_pair HMAC-SHA256 proof.
  */
 @PluginMethod public void autoConnect(PluginCall c) {
  work(net, c, () -> {
   String o = owner(c);
   String lanSecret = c.getString("lanSecret", "");
   String epoch = c.getString("epoch", "");
   String name = c.getString("name", "كاشير");
   if (lanSecret.length() < 32) throw new SecurityException("مفتاح الشبكة غير محفوظ؛ سجّل الدخول بالإنترنت مرة واحدة");

   String directHost = c.getString("directHost", "");
   if (!directHost.isEmpty() && !directHost.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) throw new SecurityException("Local IPv4 only");
   JSONObject prior = LanFiles.read(getContext(), o, "client");
   // Retry authenticated discovery over a second protocol rather than depending solely on UDP broadcast.
   JSONObject found = null;
   try {
    found = discoverOwnerUdp(o, lanSecret, directHost);
   } catch (IOException ignored) { /* use signed NSD or a previously pinned address */ }
   if (found == null) {
    JSONObject nsd = discoverOwnerNsd(o, lanSecret, epoch, directHost);
    if (nsd != null) found = nsd;
   }
   // With discovery filtered, a previously authenticated owner can still be reached by pinned TLS.
   JSONObject trusted = prior.optJSONObject("connection");
   if (trusted == null) trusted = prior.optJSONObject("trustedConnection");
   if (found == null && trusted != null && o.equals(trusted.optString("ownerId"))
     && epoch.equals(trusted.optString("epoch")) && trusted.optString("pin").matches("[a-f0-9]{64}")
     && trusted.optInt("port") == RestaurantLanService.TCP_PORT) {
    String candidate = directHost.isEmpty() ? trusted.optString("host", "") : directHost;
    if (candidate.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")
      && RestaurantLanService.localPeer(getContext(), InetAddress.getByName(candidate))) {
     found = new JSONObject().put("host", candidate).put("port", RestaurantLanService.TCP_PORT)
      .put("pin", trusted.getString("pin")).put("epoch", epoch);
    }
   }
   if (found == null) throw new IllegalStateException("لم يُعثر على جهاز المالك على الشبكة الداخلية");
   if (!epoch.equals(found.optString("epoch"))) throw new SecurityException("بيانات المتجر مختلفة؛ حدّث الجهازين بالإنترنت");
   String clientId = prior.optString("clientId", "");
   String clientToken = prior.optString("clientToken", "");
   if (!clientId.matches("[a-fA-F0-9-]{36}") || clientToken.length() < 40) {
    clientId = UUID.randomUUID().toString();
    clientToken = RestaurantLanService.token();
   }

   String serverPin = found.getString("pin");
   JSONObject connection = new JSONObject()
    .put("host", found.getString("host"))
    .put("port", found.getInt("port"))
    .put("pin", serverPin)
    .put("ownerId", o)
    .put("epoch", epoch);

   JSONObject config = new JSONObject()
    .put("ownerId", o)
    .put("epoch", epoch)
    .put("clientId", clientId)
    .put("clientToken", clientToken)
    .put("name", name.substring(0, Math.min(60, name.length())))
    .put("connection", connection)
    .put("pending", prior.optJSONArray("pending") != null ? prior.getJSONArray("pending") : new JSONArray())
    .put("rejected", prior.optJSONArray("rejected") != null ? prior.getJSONArray("rejected") : new JSONArray());
   if (trusted != null) config.put("trustedConnection", trusted);
   if (prior.has("snapshot")) config.put("snapshot", prior.get("snapshot"));
   if (prior.has("menu")) config.put("menu", prior.get("menu"));
   if (prior.has("receipts")) config.put("receipts", prior.get("receipts"));

   String authSig = RestaurantLanService.hmacSha256Hex(lanSecret, o + ":" + clientId + ":" + epoch + ":" + serverPin);
   JSONObject message = new JSONObject().put("action", "auto_pair").put("authSig", authSig);
   if (LanCredential.supported()) {
    // First ask for the cloud-signed role assertion over candidate-pinned TLS, without sending
    // device/session details. An in-store attacker with the shared discovery key still cannot impersonate owner.
    JSONObject proofReply = request(o, config, new JSONObject().put("action", "owner_proof"));
    if (proofReply.has("error")) throw new SecurityException(proofReply.getString("error"));
    LanCredential.verify(proofReply.optString("credential"), o, "owner", serverPin);
    byte[] cert = LanTls.certificate();
    String credential = c.getString("credential", "");
    LanCredential.verify(credential, o, "cashier", LanTls.fingerprint(cert));
    byte[] proof = LanTls.signDeviceProof(LanCredential.possessionMessage(o, serverPin, epoch, clientId, clientToken));
    Base64.Encoder enc = Base64.getUrlEncoder().withoutPadding();
    message.put("action", "auto_pair_v4").put("credential", credential)
      .put("certificate", enc.encodeToString(cert)).put("proof", enc.encodeToString(proof));
   }
   JSONObject reply = request(o, config, message);
   if (reply.has("error")) throw new SecurityException(reply.getString("error"));
   if (reply.has("snapshot")) config.put("snapshot", reply.get("snapshot"));
   if (reply.has("menu")) config.put("menu", reply.get("menu"));
   if (reply.has("receipts")) config.put("receipts", reply.get("receipts"));
   LanFiles.write(getContext(), o, "client", config);
   return reply;
  });
 }

 private JSONObject discoverOwnerNsd(String ownerId, String secret, String epoch, String directHost) throws Exception {
  Context context = getContext();
  NsdManager nsd = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
  if (nsd == null) return null;
  String store = RestaurantLanService.sha256Hex(ownerId);
  String expectedName = "PosFlow-" + ownerId.substring(0, 8);
  CompletableFuture<JSONObject> resolved = new CompletableFuture<>();
  ArrayBlockingQueue<NsdServiceInfo> candidates = new ArrayBlockingQueue<>(4);
  NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
   public void onStartDiscoveryFailed(String t, int err) { resolved.complete(null); }
   public void onStopDiscoveryFailed(String t, int err) {}
   public void onDiscoveryStarted(String t) {}
   public void onDiscoveryStopped(String t) {}
   public void onServiceLost(NsdServiceInfo info) {}
   public void onServiceFound(NsdServiceInfo info) {
    String name = info.getServiceName();
    if (name != null && (name.equals(expectedName) || name.startsWith(expectedName + " ("))) candidates.offer(info);
   }
  };
  WifiManager.MulticastLock lock = null;
  boolean started = false;
  try {
   WifiManager manager = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
   if (manager != null) {
    try { lock = manager.createMulticastLock("posflow-lan-client"); lock.acquire(); }
    catch (Exception ignored) {}
   }
   nsd.discoverServices(RestaurantLanService.NSD_TYPE, NsdManager.PROTOCOL_DNS_SD, listener);
   started = true;
   long deadline = SystemClock.elapsedRealtime() + 2500;
   while (!resolved.isDone() && SystemClock.elapsedRealtime() < deadline) {
    NsdServiceInfo candidate = candidates.poll(200, TimeUnit.MILLISECONDS);
    if (candidate == null) continue;
    CompletableFuture<NsdServiceInfo> one = new CompletableFuture<>();
    try {
     nsd.resolveService(candidate, new NsdManager.ResolveListener() {
      public void onResolveFailed(NsdServiceInfo ignored, int err) { one.complete(null); }
      public void onServiceResolved(NsdServiceInfo info) { one.complete(info); }
     });
     long left = deadline - SystemClock.elapsedRealtime();
     if (left <= 0) break;
     NsdServiceInfo info = one.get(left, TimeUnit.MILLISECONDS);
     if (info == null || !RestaurantLanService.localPeer(context, info.getHost())) continue;
     String host = info.getHost().getHostAddress();
     if (!directHost.isEmpty() && !directHost.equals(host)) continue;
     // An mDNS record is only a candidate. Trust the same-store proof and then verify the exact TLS pin.
     if (!RestaurantLanService.equal(store, txt(info, "owner")) || !epoch.equals(txt(info, "epoch"))) continue;
     String pin = txt(info, "pin");
     int port = info.getPort();
     if (port != RestaurantLanService.TCP_PORT || !pin.matches("[a-f0-9]{64}")) continue;
     if (!RestaurantLanService.equal(RestaurantLanService.nsdProof(secret, ownerId, port, pin, epoch), txt(info, "proof"))) continue;
     return new JSONObject().put("host", host).put("port", port).put("pin", pin).put("epoch", epoch);
    } catch (TimeoutException ignored) { break; }
   }
  } catch (RuntimeException ignored) { /* no NSD on this network */ }
  finally {
   if (started) try { nsd.stopServiceDiscovery(listener); } catch (Exception ignored) {}
   if (lock != null && lock.isHeld()) try { lock.release(); } catch (Exception ignored) {}
  }
  return null;
 }
 private static String txt(NsdServiceInfo info, String name) {
  byte[] raw = info.getAttributes().get(name);
  return raw == null ? "" : new String(raw, StandardCharsets.UTF_8);
 }

 private JSONObject discoverOwnerUdp(String ownerId, String lanSecret, String directHost) throws Exception {
  android.net.Network wifi = RestaurantLanService.wifi(getContext());
  String expectedHash = RestaurantLanService.sha256Hex(ownerId);
  String nonce = RestaurantLanService.token();
  JSONObject probe = new JSONObject()
   .put("probe", "posflow-lan-v2")
   .put("ownerHash", expectedHash)
   .put("nonce", nonce);
  byte[] payload = probe.toString().getBytes(StandardCharsets.UTF_8);

  try (DatagramSocket ds = new DatagramSocket()) {
   wifi.bindSocket(ds);
   ds.setBroadcast(true);
   ds.setSoTimeout(2200);
   java.util.Set<InetAddress> destinations = new java.util.LinkedHashSet<>();
   if (!directHost.isEmpty()) {
    if (!directHost.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) throw new SecurityException("Local IPv4 only");
    InetAddress direct = InetAddress.getByName(directHost);
    if (!RestaurantLanService.localPeer(getContext(), direct)) throw new SecurityException("العنوان خارج شبكة الواي فاي المحلية");
    destinations.add(direct);
   } else {
    // A hotspot may drop broadcasts but still accept unicast to its gateway/host.
    android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getContext().getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
    android.net.LinkProperties link = cm.getLinkProperties(wifi);
    if (link != null) for (android.net.RouteInfo route : link.getRoutes()) {
     InetAddress gw = route.getGateway();
     if (route.isDefaultRoute() && RestaurantLanService.localPeer(getContext(), gw)) destinations.add(gw);
    }
    destinations.add(RestaurantLanService.broadcastAddress(getContext()));
    destinations.add(InetAddress.getByName("255.255.255.255"));
   }
   boolean sent = false;
   for (InetAddress destination : destinations) {
    try {
     ds.send(new DatagramPacket(payload, payload.length, destination, RestaurantLanService.UDP_DISCOVERY_PORT));
     sent = true;
    } catch (IOException ignored) { /* another destination may work */ }
   }
   if (!sent) throw new IOException("تعذّر البحث على شبكة الواي فاي");

   byte[] buf = new byte[2048];
   long deadline = SystemClock.elapsedRealtime() + 2400;
   while (SystemClock.elapsedRealtime() < deadline) {
    DatagramPacket resp = new DatagramPacket(buf, buf.length);
    try {
     ds.receive(resp);
     if (!RestaurantLanService.localPeer(getContext(), resp.getAddress())) continue;
     JSONObject parsed = new JSONObject(new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8));
     if (parsed.optInt("v") != 2) continue;
     if (!RestaurantLanService.equal(expectedHash, parsed.optString("ownerHash"))) continue;
     if (!RestaurantLanService.equal(nonce, parsed.optString("nonce"))) continue;
     if (!resp.getAddress().getHostAddress().equals(parsed.optString("host"))) continue;

     // Verify authenticated HMAC signature before trusting host/port/pin (blocks LAN MitM/TOFU poisoning)
     String expectedSig = RestaurantLanService.hmacSha256Hex(
      lanSecret,
      "v2-resp:" + ownerId + ":" + parsed.optString("host") + ":" + parsed.optInt("port") + ":" + parsed.optString("pin") + ":" + parsed.optString("epoch") + ":" + nonce
     );
     if (RestaurantLanService.equal(expectedSig, parsed.optString("sig"))) {
      return parsed;
     }
    } catch (SocketTimeoutException e) {
     break;
    } catch (Exception ignored) {}
   }
  }
  return null;
 }

 @PluginMethod public void connect(PluginCall c) {
  work(net, c, () -> {
   String o = owner(c);
   JSONObject invitation = new JSONObject(c.getString("invitation", ""));
   if (invitation.optInt("v") != 1 || !o.equals(invitation.optString("ownerId")) || System.currentTimeMillis() > invitation.optLong("expires")) {
    throw new SecurityException("رمز منتهي أو متجر مختلف");
   }
   JSONObject prior = LanFiles.read(getContext(), o, "client");
   JSONObject previous = prior.optJSONObject("connection");
   boolean same = previous != null && previous.optString("pin").equals(invitation.optString("pin")) && previous.optString("epoch").equals(invitation.optString("epoch"));
   if (!same && prior.optJSONArray("pending") != null && prior.getJSONArray("pending").length() > 0) {
    throw new IllegalStateException("أرسل الطلبات المعلقة قبل تغيير الرئيسي");
   }
   String name = c.getString("name", "");
   JSONObject config = same ? prior : new JSONObject().put("ownerId", o).put("epoch", invitation.optString("epoch")).put("clientId", UUID.randomUUID().toString()).put("clientToken", RestaurantLanService.token()).put("pending", new JSONArray()).put("rejected", new JSONArray());
   config.put("connection", invitation).put("name", name.substring(0, Math.min(60, name.length())));
   JSONObject reply = request(o, config, new JSONObject().put("action", "pair"));
   if (reply.has("error")) throw new SecurityException(reply.getString("error"));
   LanFiles.write(getContext(), o, "client", config);
   return reply;
  });
 }

 @PluginMethod public void exchange(PluginCall c) {
  work(net, c, () -> {
   String o = owner(c);
   JSONObject config = LanFiles.read(getContext(), o, "client");
   return request(o, config, c.getObject("message", new JSObject()));
  });
 }

 private JSONObject request(String o, JSONObject config, JSONObject msg) throws Exception {
  JSONObject target = config.getJSONObject("connection");
  String host = target.getString("host");
  if (!host.matches("[0-9.]{7,15}")) throw new SecurityException("Local IPv4 only");
  InetAddress a = InetAddress.getByName(host);
  if (!RestaurantLanService.localPeer(getContext(), a)) throw new SecurityException("الجهاز الرئيسي ليس على شبكة الواي فاي نفسها");
  int port = target.getInt("port");
  if (port < 1024 || port > 65535) throw new SecurityException("Invalid port");
  try (java.net.Socket raw = RestaurantLanService.wifi(getContext()).getSocketFactory().createSocket()) {
   raw.connect(new InetSocketAddress(a, port), 2500);
   raw.setSoTimeout(5000);
   try (SSLSocket s = (SSLSocket) LanTls.client(target.getString("pin")).getSocketFactory().createSocket(raw, host, port, true)) {
    s.setEnabledProtocols(new String[]{"TLSv1.2"});
    s.setSoTimeout(5000);
    s.startHandshake();
    msg.put("ownerId", o).put("epoch", target.optString("epoch"));
    if (!"owner_proof".equals(msg.optString("action"))) msg.put("clientId", config.getString("clientId"))
     .put("clientToken", config.getString("clientToken"))
     .put("name", config.optString("name"))
     .put("invite", target.optString("invite"));
    RestaurantLanService.writeFrame(s.getOutputStream(), msg);
    return RestaurantLanService.readFrame(s.getInputStream());
   }
  }
 }
}
