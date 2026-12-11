package com.posflow.app.lan;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.Arrays;
import org.junit.Test;

/** Standalone deterministic-scope checks runnable with javac/java without Android. */
public final class LanCredentialChecks {
 private static final String OWNER = "019f4bda-1000-4000-8000-000000000001";
 private static final String CASHIER = "019f4bda-1000-4000-8000-000000000002";
 private static final String OTHER = "019f4bda-1000-4000-8000-000000000003";
 private static final String PIN = "a".repeat(64);
 private static final long NOW = 1766000000L;
 private static final Base64.Encoder URL = Base64.getUrlEncoder().withoutPadding();

 private static String seal(KeyPair key, String payload) throws Exception {
  byte[] body = payload.getBytes(StandardCharsets.US_ASCII);
  Signature signer = Signature.getInstance("Ed25519");
  signer.initSign(key.getPrivate()); signer.update(body);
  return URL.encodeToString(body) + "." + URL.encodeToString(signer.sign());
 }
 private static String fields(String purpose, String owner, String role, String name, long issued, long expires) {
  return purpose + ":" + owner + ":" + role + ":" + name + ":" + PIN + ":" + issued + ":" + expires;
 }
 private static void check(boolean ok, String what) {
  if (!ok) throw new AssertionError(what);
  System.out.println("PASS " + what);
 }
 @FunctionalInterface private interface Work { void run() throws Exception; }
 private static void reject(Work work, String what) throws Exception {
  boolean rejected = false;
  try { work.run(); } catch (SecurityException expected) { rejected = true; }
  check(rejected, what);
 }
 @Test public void verifierScopeAndNativeProof() throws Exception {
  check(LanCredential.supported(), "Java can read the actual pinned cloud public key");
  KeyPairGenerator ed = KeyPairGenerator.getInstance("Ed25519");
  KeyPair issuer = ed.generateKeyPair();
  byte[] encoded = issuer.getPublic().getEncoded();
  byte[] issuerRaw = Arrays.copyOfRange(encoded, encoded.length - 32, encoded.length);
  String cashier = fields("posflow-rlan-v1", OWNER, "cashier", CASHIER, NOW - 10, NOW + 120);
  String signed = seal(issuer, cashier);
  check(LanCredential.verifyWithKey(signed, OWNER, "cashier", PIN, NOW, issuerRaw).userId.equals(CASHIER),
    "valid cashier authorizes exact cashier subject");
  String owner = seal(issuer, fields("posflow-rlan-v1", OWNER, "owner", OWNER, NOW, NOW + 120));
  check(LanCredential.verifyWithKey(owner, OWNER, "owner", PIN, NOW, issuerRaw).userId.equals(OWNER),
    "valid owner authorizes exact owner certificate");
  reject(() -> LanCredential.verifyWithKey(signed, OWNER, "owner", PIN, NOW, issuerRaw), "cashier cannot impersonate owner");
  reject(() -> LanCredential.verifyWithKey(signed, OTHER, "cashier", PIN, NOW, issuerRaw), "cross-store assertion denied");
  reject(() -> LanCredential.verifyWithKey(signed, OWNER, "cashier", "b".repeat(64), NOW, issuerRaw), "different device key denied");
  reject(() -> LanCredential.verifyWithKey(signed, OWNER, "cashier", PIN, NOW + 120, issuerRaw), "expired auth denied at exact boundary");
  reject(() -> LanCredential.verifyWithKey(seal(issuer, fields("posflow-rlan-v1", OWNER, "cashier", CASHIER, NOW, NOW + LanCredential.MAX_SECONDS + 1)), OWNER, "cashier", PIN, NOW, issuerRaw), "12-hour max authorization enforced");
  reject(() -> LanCredential.verifyWithKey(seal(issuer, fields("posflow-rlan-v1", OWNER, "cashier", CASHIER, NOW + 61, NOW + 100)), OWNER, "cashier", PIN, NOW, issuerRaw), "future-issued credential is rejected");
  reject(() -> LanCredential.verifyWithKey(seal(issuer, fields("other-purpose-lease", OWNER, "cashier", CASHIER, NOW, NOW + 120)), OWNER, "cashier", PIN, NOW, issuerRaw), "offline purchase lease is not LAN authority");
  reject(() -> LanCredential.verifyWithKey(seal(ed.generateKeyPair(), cashier), OWNER, "cashier", PIN, NOW, issuerRaw), "wrong signature authority denied");
  KeyPairGenerator ec = KeyPairGenerator.getInstance("EC");
  ec.initialize(new ECGenParameterSpec("secp256r1"));
  KeyPair device = ec.generateKeyPair(), other = ec.generateKeyPair();
  String proofBody = LanCredential.possessionMessage(OWNER, PIN, "7", CASHIER, "fresh-token");
  Signature signer = Signature.getInstance("SHA256withECDSA");
  signer.initSign(device.getPrivate()); signer.update(proofBody.getBytes(StandardCharsets.UTF_8));
  byte[] proof = signer.sign();
  check(LanCredential.verifyPossession(device.getPublic(), proof, proofBody), "native P-256 device proves possession");
  check(!LanCredential.verifyPossession(other.getPublic(), proof, proofBody), "a copied public credential is insufficient");
  check(!LanCredential.verifyPossession(device.getPublic(), proof, LanCredential.possessionMessage(OWNER, "b".repeat(64), "7", CASHIER, "fresh-token")), "proof cannot replay on a different owner's TLS key");
  check(!LanCredential.verifyPossession(device.getPublic(), proof, LanCredential.possessionMessage(OWNER, PIN, "7", CASHIER, "another-token")), "proof cannot be reused with a new device session token");
  check(!LanCredential.activeGrant(NOW + 120, NOW, true), "a locally revoked device cannot use unexpired enrollment");
  check(!LanCredential.activeGrant(0, NOW, false), "a legacy peer without a signed enrollment cannot bypass v4");
  check(!LanCredential.activeGrant(NOW, NOW, false), "long-running sessions cannot outlive credential expiry");
 }
}
