package com.posflow.app.lan;
import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.net.*;
import android.net.nsd.*;
import android.net.wifi.WifiManager;
import android.os.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.*;

/**
 * Owner-started private-LAN TLS hub with authenticated Zero-Config Auto-Discovery (HMAC-signed UDP + NSD/mDNS)
 * and TLS-pin-bound HMAC-SHA256 auto-auth for cashiers of the same store (ownerId).
 * No cloud credentials or money endpoints; table orders only from cashiers.
 */
public class RestaurantLanService extends Service {
 static final int TCP_PORT = 45971;
 static final String NSD_TYPE = "_posflow._tcp.";
 static String nsdProof(String secret, String owner, int port, String pin, String epoch) throws Exception {
  return hmacSha256Hex(secret, "v3-mdns:" + owner + ":" + port + ":" + pin + ":" + epoch);
 }
 boolean isListening() {
  SSLServerSocket live = socket;
  return !stopped && live != null && !live.isClosed() && live.isBound();
 }
 static final int UDP_DISCOVERY_PORT = 45972;
 static volatile RestaurantLanService instance;
 volatile String owner = "";
 volatile String lanSecret = "";
 volatile String ownerCredential = "";
 volatile long heartbeat;
 private volatile boolean stopped = false;
 private boolean starting = false; // only read/written by Android's service main thread
 private volatile SSLServerSocket socket;
 private volatile DatagramSocket udpSocket;
 private volatile WifiManager.MulticastLock multicastLock;
 private final Object inviteLock = new Object();
 private final ExecutorService workers = new ThreadPoolExecutor(2, 4, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(16), new ThreadPoolExecutor.AbortPolicy());
 private NsdManager nsd;
 private NsdManager.RegistrationListener registration;
 volatile boolean nsdRegistered;
 volatile String lastHandleError = "";
 static JSONObject diagnostics(Context context) throws JSONException {
  RestaurantLanService active = instance;
  DatagramSocket udp = active == null ? null : active.udpSocket;
  return new JSONObject()
    .put("listening", active != null && active.isListening())
    .put("udpActive", udp != null && !udp.isClosed() && udp.isBound())
    .put("nsdActive", active != null && active.nsdRegistered)
    .put("lastError", active == null ? "" : active.lastHandleError);
 }
 private String invitation = "";
 private long expires;

 static String token() {
  byte[] b = new byte[32];
  new SecureRandom().nextBytes(b);
  return android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP | android.util.Base64.URL_SAFE);
 }

 static boolean equal(String a, String b) {
  return a != null && b != null && !a.isEmpty() && MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
 }

 static String sha256Hex(String input) throws Exception {
  byte[] d = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
  StringBuilder s = new StringBuilder();
  for (byte b : d) s.append(String.format("%02x", b & 255));
  return s.toString();
 }

 static String hmacSha256Hex(String secret, String data) throws Exception {
  Mac mac = Mac.getInstance("HmacSHA256");
  mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
  byte[] d = mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
  StringBuilder s = new StringBuilder();
  for (byte b : d) s.append(String.format("%02x", b & 255));
  return s.toString();
 }

 public void onCreate() {
  super.onCreate();
  stopped = false;
  instance = this;
  NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
  nm.createNotificationChannel(new NotificationChannel("restaurant_lan", "شبكة طلبات المطعم", NotificationManager.IMPORTANCE_LOW));
  Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
  Notification.Builder nb = new Notification.Builder(this, "restaurant_lan")
   .setSmallIcon(android.R.drawable.stat_notify_sync)
   .setContentTitle("PosFlow: الجهاز الرئيسي للطلبات")
   .setContentText("جاهز لاستقبال طلبات الطاولات تلقائياً عبر الواي فاي")
   .setOngoing(true);
  if (launch != null) {
   PendingIntent open = PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
   nb.setContentIntent(open);
  }
  if (Build.VERSION.SDK_INT >= 34) {
   startForeground(7261, nb.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
  } else {
   startForeground(7261, nb.build());
  }
 }

 public int onStartCommand(Intent i, int flags, int id) {
  String next = i == null ? "" : i.getStringExtra("ownerId");
  String nextSecret = i == null ? "" : i.getStringExtra("lanSecret");
  String nextCredential = i == null ? "" : i.getStringExtra("credential");
  if (next == null || !next.matches("[a-fA-F0-9-]{36}")) { stopSelf(); return START_NOT_STICKY; }
  if (socket != null || starting) {
   if (!owner.equals(next)) { stopSelf(); return START_NOT_STICKY; }
   boolean changed = nextSecret != null && nextSecret.length() >= 32 && !nextSecret.equals(lanSecret);
   if (nextSecret != null && nextSecret.length() >= 32) lanSecret = nextSecret;
   if (nextCredential != null && !nextCredential.equals(ownerCredential)) {
    ownerCredential = nextCredential;
    changed = true;
   }
   if (changed && isListening()) {
    final int port = socket.getLocalPort();
    new Thread(() -> publishNsd(port), "PosFlow-LAN-update-NSD").start();
   }
   heartbeat = SystemClock.elapsedRealtime();
   return START_NOT_STICKY;
  }
  owner = next;
  ownerCredential = nextCredential == null ? "" : nextCredential;
  if (nextSecret != null && nextSecret.length() >= 32) lanSecret = nextSecret;
  heartbeat = SystemClock.elapsedRealtime();
  starting = true;

  // Acquire MulticastLock so Android OEMs (Xiaomi/Samsung) do not drop UDP broadcast probes
  try {
   WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
   if (wm != null && multicastLock == null) {
    multicastLock = wm.createMulticastLock("posflow-lan-discovery");
    multicastLock.setReferenceCounted(false);
    multicastLock.acquire();
   }
  } catch (Exception ignored) {}

  // Bind TLS server socket and start UDP responder on background thread (never Main Thread)
  new Thread(() -> {
   try {
    if (stopped) return;
    SSLServerSocket srv = (SSLServerSocket) LanTls.server().getServerSocketFactory().createServerSocket();
    srv.setReuseAddress(true);
    srv.bind(new InetSocketAddress(TCP_PORT), 16);
    srv.setEnabledProtocols(new String[]{"TLSv1.2"});
    if (stopped) { try { srv.close(); } catch (Exception ignored) {} return; }
    socket = srv;

    publishNsd(srv.getLocalPort());

    startUdpDiscoveryResponder();

    while (!stopped && socket != null && !socket.isClosed()) {
     SSLSocket client = null;
     try {
      client = (SSLSocket) socket.accept();
      final SSLSocket accepted = client;
      workers.execute(() -> handle(accepted));
     } catch (Exception e) {
      if (client != null) try { client.close(); } catch (Exception ignored) {}
      if (stopped || socket == null || socket.isClosed()) break;
      try { Thread.sleep(100); } catch (InterruptedException ie) { break; }
     }
    }
   } catch (Exception e) {
    android.util.Log.e("PosFlowLAN", "Cannot start local hub", e);
    stopSelf();
   }
  }, "PosFlow-LAN").start();

  return START_NOT_STICKY;
 }

 private synchronized void publishNsd(int port) {
  if (stopped) return;
  try {
   if (registration != null && nsd != null) {
    try { nsd.unregisterService(registration); } catch (Exception ignored) {}
    registration = null;
   }
   nsd = (NsdManager) getSystemService(NSD_SERVICE);
   if (nsd == null) return;
   NsdServiceInfo info = new NsdServiceInfo();
   info.setServiceName("PosFlow-" + owner.substring(0, 8));
   info.setServiceType(NSD_TYPE);
   info.setPort(port);
   String storeSecret = lanSecret;
   if (storeSecret.length() >= 32) {
    String hubEpoch = LanFiles.read(this, owner, "hub").optString("epoch");
    String pin = LanTls.pin();
    info.setAttribute("owner", sha256Hex(owner));
    info.setAttribute("pin", pin);
    info.setAttribute("epoch", hubEpoch);
    info.setAttribute("proof", nsdProof(storeSecret, owner, port, pin, hubEpoch));
   }
   registration = new NsdManager.RegistrationListener() {
    public void onServiceRegistered(NsdServiceInfo s) { nsdRegistered = true; }
    public void onRegistrationFailed(NsdServiceInfo s, int e) { nsdRegistered = false; }
    public void onServiceUnregistered(NsdServiceInfo s) { nsdRegistered = false; }
    public void onUnregistrationFailed(NsdServiceInfo s, int e) {}
   };
   nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration);
  } catch (Exception ignored) {}
 }

 boolean ownerAuthorized() {
  try { LanCredential.verify(ownerCredential, owner, "owner", LanTls.pin()); return true; }
  catch (Exception e) { return false; }
 }

 private void startUdpDiscoveryResponder() {
  new Thread(() -> {
   try {
    if (stopped) return;
    DatagramSocket ds = new DatagramSocket(null);
    ds.setReuseAddress(true);
    ds.bind(new InetSocketAddress(UDP_DISCOVERY_PORT));
    if (stopped) { try { ds.close(); } catch (Exception ignored) {} return; }
    udpSocket = ds;

    byte[] buf = new byte[1024];
    String expectedHash = sha256Hex(owner);
    while (!stopped && udpSocket != null && !udpSocket.isClosed() && socket != null && !socket.isClosed()) {
     DatagramPacket packet = new DatagramPacket(buf, buf.length);
     ds.receive(packet);
     if (!localPeer(this, packet.getAddress())) continue;
     try {
      String secret = lanSecret;
      if (secret == null || secret.length() < 32) continue;
      String text = new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8);
      JSONObject req = new JSONObject(text);
      if (!"posflow-lan-v2".equals(req.optString("probe"))) continue;
      if (!equal(expectedHash, req.optString("ownerHash"))) continue;
      String nonce = req.optString("nonce", "");
      if (nonce.length() < 16 || nonce.length() > 80) continue;

      String hostIp = address(this, packet.getAddress());
      int port = socket.getLocalPort();
      String pin = LanTls.fingerprint(LanTls.keys().getCertificate(LanTls.ALIAS).getEncoded());
      String hubEpoch = LanFiles.read(this, owner, "hub").optString("epoch");
      String sig = hmacSha256Hex(secret, "v2-resp:" + owner + ":" + hostIp + ":" + port + ":" + pin + ":" + hubEpoch + ":" + nonce);

      JSONObject reply = new JSONObject()
       .put("v", 2)
       .put("host", hostIp)
       .put("port", port)
       .put("pin", pin)
       .put("ownerHash", expectedHash)
       .put("epoch", hubEpoch)
       .put("nonce", nonce)
       .put("sig", sig);
      byte[] out = reply.toString().getBytes(StandardCharsets.UTF_8);
      ds.send(new DatagramPacket(out, out.length, packet.getAddress(), packet.getPort()));
     } catch (Exception ignored) {}
    }
   } catch (Exception e) {
    android.util.Log.w("PosFlowLAN", "UDP discovery stopped: " + e.getMessage());
   }
  }, "PosFlow-LAN-UDP").start();
 }

 public IBinder onBind(Intent i) { return null; }

 public void onDestroy() {
  stopped = true;
  instance = null;
  if (udpSocket != null) try { udpSocket.close(); } catch (Exception ignored) {}
  if (socket != null) try { socket.close(); } catch (Exception ignored) {}
  if (multicastLock != null) try { if (multicastLock.isHeld()) multicastLock.release(); } catch (Exception ignored) {}
  multicastLock = null;
  workers.shutdownNow();
  if (nsd != null && registration != null) try { nsd.unregisterService(registration); } catch (Exception ignored) {}
  super.onDestroy();
 }

 static Network wifi(Context c) {
  ConnectivityManager cm = (ConnectivityManager) c.getSystemService(CONNECTIVITY_SERVICE);
  for (Network n : cm.getAllNetworks()) {
   NetworkCapabilities cp = cm.getNetworkCapabilities(n);
   if (cp != null && cp.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return n;
  }
  throw new IllegalStateException("اتصل بشبكة واي فاي خاصة، حتى لو بلا إنترنت");
 }

 private static final class LocalLink {
  final InetAddress address;
  final int prefix;
  LocalLink(InetAddress address, int prefix) { this.address = address; this.prefix = prefix; }
 }

 private static List<LocalLink> privateLinks(Context c) {
  List<LocalLink> local = new ArrayList<>();
  ConnectivityManager cm = (ConnectivityManager) c.getSystemService(CONNECTIVITY_SERVICE);
  try {
   LinkProperties p = cm.getLinkProperties(wifi(c));
   if (p != null) for (LinkAddress a : p.getLinkAddresses()) local.add(new LocalLink(a.getAddress(), a.getPrefixLength()));
  } catch (Exception ignored) {}
  // Hotspot hosts may not have a client Wi-Fi Network. Never use mobile/VPN interfaces.
  try {
   for (NetworkInterface iface : Collections.list(NetworkInterface.getNetworkInterfaces())) {
    if (!iface.isUp() || iface.isLoopback() || !iface.getName().matches("(?i)(?:wlan(?:_?ap)?|ap(?:_br_wlan)?|softap|swlan|tether)_?[0-9]+")) continue;
    for (InterfaceAddress a : iface.getInterfaceAddresses()) {
     if (a.getAddress() instanceof Inet4Address && a.getAddress().isSiteLocalAddress()
       && a.getNetworkPrefixLength() > 0) local.add(new LocalLink(a.getAddress(), a.getNetworkPrefixLength()));
    }
   }
  } catch (Exception ignored) {}
  return local;
 }

 private static boolean privateV4(InetAddress a) {
  return a instanceof Inet4Address && a.isSiteLocalAddress();
 }

 private static boolean onSubnet(LocalLink link, InetAddress remote) {
  if (!privateV4(link.address) || !privateV4(remote) || link.prefix < 1) return false;
  byte[] x = link.address.getAddress(), y = remote.getAddress();
  int bits = link.prefix;
  for (int j = 0; j < 4; j++, bits -= 8) {
   int mask = bits >= 8 ? 255 : bits <= 0 ? 0 : (255 << (8 - bits)) & 255;
   if ((x[j] & mask) != (y[j] & mask)) return false;
  }
  return true;
 }

 static String address(Context c) {
  return address(c, null);
 }

 private static String address(Context c, InetAddress peer) {
  for (LocalLink a : privateLinks(c)) {
   if (privateV4(a.address) && (peer == null || onSubnet(a, peer))) return a.address.getHostAddress();
  }
  throw new IllegalStateException("لا يوجد عنوان محلي للواي فاي أو نقطة الاتصال");
 }

 static InetAddress broadcastAddress(Context c) throws Exception {
  ConnectivityManager cm = (ConnectivityManager) c.getSystemService(CONNECTIVITY_SERVICE);
  LinkProperties p = cm.getLinkProperties(wifi(c));
  if (p != null) {
   for (LinkAddress a : p.getLinkAddresses()) {
    if (a.getAddress() instanceof Inet4Address && a.getAddress().isSiteLocalAddress()) {
     byte[] ip = a.getAddress().getAddress();
     int prefix = a.getPrefixLength();
     int mask = prefix == 0 ? 0 : (0xffffffff << (32 - prefix));
     int ipInt = ((ip[0] & 0xff) << 24) | ((ip[1] & 0xff) << 16) | ((ip[2] & 0xff) << 8) | (ip[3] & 0xff);
     int bcast = (ipInt & mask) | (~mask);
     byte[] out = new byte[]{
      (byte) ((bcast >> 24) & 0xff),
      (byte) ((bcast >> 16) & 0xff),
      (byte) ((bcast >> 8) & 0xff),
      (byte) (bcast & 0xff)
     };
     return InetAddress.getByAddress(out);
    }
   }
  }
  return InetAddress.getByName("255.255.255.255");
 }

 static boolean localPeer(Context c, InetAddress a) {
  for (LocalLink link : privateLinks(c)) if (onSubnet(link, a)) return true;
  return false;
 }

 JSONObject invite() throws Exception {
  SSLServerSocket srv = socket;
  if (srv == null || srv.isClosed()) throw new IOException("الجهاز الرئيسي لم يبدأ بعد");
  String inv;
  long exp;
  synchronized (inviteLock) {
   inv = token();
   exp = System.currentTimeMillis() + 300000;
   invitation = inv;
   expires = exp;
  }
  String hubEpoch = LanFiles.read(this, owner, "hub").optString("epoch");
  return new JSONObject()
   .put("v", 1)
   .put("host", address(this))
   .put("port", srv.getLocalPort())
   .put("pin", LanTls.fingerprint(LanTls.keys().getCertificate(LanTls.ALIAS).getEncoded()))
   .put("ownerId", owner)
   .put("invite", inv)
   .put("expires", exp)
   .put("epoch", hubEpoch);
 }

 static JSONObject readFrame(InputStream in) throws Exception {
  DataInputStream d = new DataInputStream(in);
  int size = d.readInt();
  if (size < 2 || size > 2 * 1024 * 1024) throw new IOException("LAN frame too large");
  byte[] b = new byte[size];
  d.readFully(b);
  return new JSONObject(new String(b, StandardCharsets.UTF_8));
 }

 static void writeFrame(OutputStream out, JSONObject v) throws Exception {
  byte[] b = v.toString().getBytes(StandardCharsets.UTF_8);
  if (b.length > 2 * 1024 * 1024) throw new IOException("LAN snapshot too large");
  DataOutputStream d = new DataOutputStream(out);
  d.writeInt(b.length);
  d.write(b);
  d.flush();
 }

 private void handle(SSLSocket c) {
  try (SSLSocket ignored = c) {
   c.setSoTimeout(5000);
   if (!localPeer(this, c.getInetAddress())) {
    lastHandleError = "peer-not-local:" + (c.getInetAddress() != null ? c.getInetAddress().getHostAddress() : "null");
    return;
   }
   if (SystemClock.elapsedRealtime() - heartbeat > 120000) {
    lastHandleError = "host-heartbeat-stale";
    return;
   }
   c.startHandshake();
   lastHandleError = "";
   JSONObject r = readFrame(c.getInputStream()), answer;
   try {
    synchronized (LanFiles.class) { answer = exchange(r); }
   } catch (Exception e) {
    lastHandleError = e.getMessage() == null ? "exchange-error" : e.getMessage();
    answer = new JSONObject().put("error", e.getMessage() == null ? "رفض الاتصال" : e.getMessage());
   }
   writeFrame(c.getOutputStream(), answer);
  } catch (Exception e) {
   lastHandleError = e.getClass().getSimpleName() + ": " + (e.getMessage() == null ? "tls-closed" : e.getMessage());
   android.util.Log.w("PosFlowLAN", "handle failed: " + lastHandleError, e);
  }
 }

 // Always invoked inside synchronized (LanFiles.class) — never synchronized on `this` to avoid AB-BA deadlock.
 private JSONObject exchange(JSONObject r) throws Exception {
  if (!owner.equals(r.optString("ownerId"))) throw new SecurityException("متجر مختلف");
  JSONObject hub = LanFiles.read(this, owner, "hub");
  String hubEpoch = hub.optString("epoch");
  if (!hubEpoch.equals(r.optString("epoch"))) throw new SecurityException("تغيّرت بيانات المتجر؛ حدّث الجهازين بالإنترنت أولاً");
  if (!ownerAuthorized()) throw new SecurityException("تصريح المالك للشبكة الداخلية غير جاهز");
  if ("owner_proof".equals(r.optString("action"))) return new JSONObject().put("credential", ownerCredential);
  String id = r.optString("clientId"), secret = r.optString("clientToken");
  if (!id.matches("[a-fA-F0-9-]{36}") || secret.length() < 40 || secret.length() > 100) throw new SecurityException("هوية غير صالحة");

  JSONObject peers = LanFiles.read(this, owner, "peers");
  JSONObject peer = peers.optJSONObject(id);
  String action = r.optString("action");

  if (peer != null && peer.optBoolean("blocked")) throw new SecurityException("هذا الجهاز موقوف");
  if ("auto_pair_v4".equals(action)) {
   String storeSecret = lanSecret;
   if (storeSecret == null || storeSecret.length() < 32) throw new SecurityException("مفتاح الشبكة غير جاهز");
   String ownerPin = LanTls.pin();
   String expectedSig = hmacSha256Hex(storeSecret, owner + ":" + id + ":" + hubEpoch + ":" + ownerPin);
   if (!equal(expectedSig, r.optString("authSig"))) throw new SecurityException("مصادقة المتجر غير صالحة");
   if (!LanCredential.supported()) throw new SecurityException("هذا الجهاز الرئيسي لا يدعم الربط الآلي الموثّق");
   String cert = r.optString("certificate"), sig = r.optString("proof");
   if (cert.length() > 2800 || sig.length() > 120) throw new SecurityException("إثبات الجهاز غير صالح");
   byte[] certificate = Base64.getUrlDecoder().decode(cert);
   String devicePin = LanTls.fingerprint(certificate);
   LanCredential grant = LanCredential.verify(r.optString("credential"), owner, "cashier", devicePin);
   if (!LanCredential.verifyPossession(LanCredential.devicePublicKey(certificate), Base64.getUrlDecoder().decode(sig),
       LanCredential.possessionMessage(owner, ownerPin, hubEpoch, id, secret))) throw new SecurityException("إثبات الجهاز غير صالح");
   for (Iterator<String> it = peers.keys(); it.hasNext();) {
    JSONObject existing = peers.optJSONObject(it.next());
    if (existing != null && existing.optBoolean("blocked") && devicePin.equals(existing.optString("devicePin"))) {
     throw new SecurityException("هذا الجهاز موقوف");
    }
   }
   if (peer != null && (!equal(peer.optString("token"), secret)
       || (peer.has("devicePin") && !devicePin.equals(peer.optString("devicePin")))
       || (peer.has("userId") && !grant.userId.equals(peer.optString("userId"))))) throw new SecurityException("هوية الجهاز تغيّرت");
   if (peer == null && peers.length() >= 32) throw new SecurityException("حد الأجهزة 32");
   String name = r.optString("name", "كاشير");
   peer = new JSONObject().put("token", secret).put("name", name.substring(0, Math.min(60, name.length())))
     .put("approved", true).put("devicePin", devicePin).put("userId", grant.userId).put("grantExpiry", grant.expiry);
   peers.put(id, peer);
   LanFiles.write(this, owner, "peers", peers);
  } else if (!"poll".equals(action)) {
   throw new SecurityException("يتطلب الربط تلقائياً أحدث إصدار من التطبيق");
  }

  if (peer == null || !equal(peer.optString("token"), secret)) throw new SecurityException("الجهاز غير مقترن");
  if (!peer.optBoolean("approved") || !LanCredential.activeGrant(peer.optLong("grantExpiry", 0), LanCredential.now(), peer.optBoolean("blocked"))) {
   throw new SecurityException("تصريح الجهاز منتهي أو موقوف؛ يتجدد تلقائياً بالإنترنت");
  }

  JSONObject op = r.optJSONObject("op");
  if (op != null) {
   String kind = op.optString("kind"), opId = op.optString("opId");
   if (!Arrays.asList("order_open", "order_move", "order_cancel", "item_add", "item_cancel").contains(kind)) {
    throw new SecurityException("الكاشير يرسل طلبات الطاولات فقط ولا يقبض");
   }
   if ("order_open".equals(kind) && !"table".equals(op.optString("orderType"))) {
    throw new SecurityException("الكاشير يرسل طلبات الطاولات فقط عبر الشبكة المحلية");
   }
   if (!opId.matches("[a-fA-F0-9-]{36}") || op.toString().length() > 12000) throw new SecurityException("حدث غير صالح");
   JSONObject receipts = hub.optJSONObject("receipts");
   if (receipts == null || !receipts.has(opId)) {
    JSONObject mail = LanFiles.read(this, owner, "mail");
    if (!mail.has(opId)) {
     if (mail.length() >= 500) throw new IOException("الرئيسي مشغول؛ الطلب باقٍ على جهازك");
     mail.put(opId, new JSONObject().put("op", op).put("clientId", id));
     LanFiles.write(this, owner, "mail", mail);
    }
   }
  }

  // Compact receipts returned to client (last 200 entries + any requested opId) to stay well under 2 MB frame cap
  JSONObject allReceipts = hub.optJSONObject("receipts");
  JSONObject compactReceipts = new JSONObject();
  if (allReceipts != null) {
   long maxSeq = hub.optLong("sequence", 0);
   long minSeq = Math.max(0, maxSeq - 200);
   String curOpId = op != null ? op.optString("opId", "") : "";
   Set<String> waiting = new HashSet<>();
   JSONArray requested = r.optJSONArray("awaitingCloud");
   if (requested != null) for (int ix = 0; ix < Math.min(32, requested.length()); ix++) {
    String receiptId = requested.optString(ix);
    if (LanCredential.uuid(receiptId)) waiting.add(receiptId);
   }
   for (Iterator<String> it = allReceipts.keys(); it.hasNext(); ) {
    String k = it.next();
    JSONObject v = allReceipts.optJSONObject(k);
    if (v != null && (v.optLong("sequence", 0) >= minSeq || k.equals(curOpId) || waiting.contains(k))) {
     compactReceipts.put(k, v);
    }
   }
  }

  return new JSONObject()
   .put("snapshot", hub.optJSONObject("snapshot"))
   .put("menu", hub.optJSONArray("menu"))
   .put("receipts", compactReceipts)
   .put("sequence", hub.optLong("sequence"));
 }
}
