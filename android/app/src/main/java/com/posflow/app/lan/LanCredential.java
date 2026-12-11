package com.posflow.app.lan;

import java.nio.charset.StandardCharsets;
import java.security.PublicKey;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.util.Base64;
import java.io.ByteArrayInputStream;
import com.google.crypto.tink.subtle.Ed25519Verify;

/** Purpose-bound offline LAN assertions. No Supabase session, bearer token, or signing key crosses LAN. */
final class LanCredential {
 static final long MAX_SECONDS = 12 * 60 * 60;
 private static final String PURPOSE = "posflow-rlan-v1";
 private static final String LEASE_SIGNER_RAW = "gfHU9SaOIKXbRxhp64UaCr13XNjPAars4pgfNoA5V5o=";
 private static final byte[] ISSUER = Base64.getDecoder().decode(LEASE_SIGNER_RAW);
 private static final Base64.Decoder URL = Base64.getUrlDecoder();
 final String userId;
 final String pin;
 final long expiry;

 private LanCredential(String userId, String pin, long expiry) {
  this.userId = userId; this.pin = pin; this.expiry = expiry;
 }
 static boolean uuid(String id) {
  return id != null && id.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
 }
 static long now() { return System.currentTimeMillis() / 1000L; }
 static boolean supported() { return ISSUER.length == 32; }
 static LanCredential verify(String compact, String owner, String role, String pin) throws Exception {
  return verifyWithKey(compact, owner, role, pin, now(), ISSUER);
 }
 static boolean activeGrant(long expires, long now, boolean blocked) { return !blocked && expires > now; }
 static LanCredential verifyWithKey(String compact, String owner, String role, String pin, long now, byte[] signingKey) throws Exception {
  if (compact == null || compact.length() < 180 || compact.length() > 600) throw invalid();
  if (!uuid(owner) || !("owner".equals(role) || "cashier".equals(role)) || pin == null || !pin.matches("[a-f0-9]{64}")) throw invalid();
  String[] token = compact.split("\\.", -1);
  if (token.length != 2 || !token[0].matches("[A-Za-z0-9_-]+") || !token[1].matches("[A-Za-z0-9_-]{86}")) throw invalid();
  byte[] payload = URL.decode(token[0]), signed = URL.decode(token[1]);
  String[] fields = new String(payload, StandardCharsets.US_ASCII).split(":", -1);
  if (fields.length != 7 || !PURPOSE.equals(fields[0]) || !owner.equals(fields[1]) || !role.equals(fields[2])
    || !uuid(fields[3]) || !pin.equals(fields[4]) || !fields[5].matches("[0-9]{10}") || !fields[6].matches("[0-9]{10}")
    || ("owner".equals(role) != owner.equals(fields[3]))) throw invalid();
  long issued = Long.parseLong(fields[5]), expires = Long.parseLong(fields[6]);
  if (issued > now + 60 || expires <= now || expires <= issued || expires - issued > MAX_SECONDS) throw invalid();
  try { new Ed25519Verify(signingKey).verify(signed, payload); }
  catch (Exception e) { throw invalid(); }
  return new LanCredential(fields[3], pin, expires);
 }
 static String possessionMessage(String owner, String ownerPin, String epoch, String id, String token) {
  return "posflow-rlan-proof-v1:" + owner + ":" + ownerPin + ":" + epoch + ":" + id + ":" + token;
 }
 static boolean verifyPossession(PublicKey deviceKey, byte[] proof, String message) throws Exception {
  if (!"EC".equals(deviceKey.getAlgorithm()) || proof == null || proof.length > 80 || proof.length < 64) return false;
  Signature verifier = Signature.getInstance("SHA256withECDSA");
  verifier.initVerify(deviceKey);
  verifier.update(message.getBytes(StandardCharsets.UTF_8));
  return verifier.verify(proof);
 }
 static PublicKey devicePublicKey(byte[] certificate) throws Exception {
  if (certificate.length == 0 || certificate.length > 2048) throw invalid();
  return CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(certificate)).getPublicKey();
 }
 private static SecurityException invalid() { return new SecurityException("تصريح الشبكة المحلية غير صالح أو منتهي"); }
}
