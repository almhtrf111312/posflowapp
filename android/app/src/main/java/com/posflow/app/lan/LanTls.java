package com.posflow.app.lan;
import android.security.keystore.*;
import java.math.BigInteger;
import java.net.Socket;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.Date;
import javax.net.ssl.*;
import javax.security.auth.x500.X500Principal;
/** Encrypted transport pinned to the exact owner identity; no trust-all manager. */
final class LanTls {
 // v2 alias regenerates the EC key with DIGEST_NONE enabled so Android Conscrypt TLS 1.2 (NONEwithECDSA) succeeds.
 static final String ALIAS="posflow-lan-server-v2";
 private static boolean isEcKeyType(String t){return t!=null&&(t.equals("EC")||t.startsWith("EC_"));}
 static KeyStore keys()throws Exception{
  KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
  if(!ks.containsAlias(ALIAS)){
   KeyPairGenerator g=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore");
   g.initialize(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_SIGN|KeyProperties.PURPOSE_VERIFY)
    .setAlgorithmParameterSpec(new java.security.spec.ECGenParameterSpec("secp256r1"))
    .setDigests(KeyProperties.DIGEST_NONE,KeyProperties.DIGEST_SHA1,KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA384,KeyProperties.DIGEST_SHA512)
    .setCertificateSubject(new X500Principal("CN=PosFlow Local Orders")).setCertificateSerialNumber(BigInteger.ONE)
    .setCertificateNotBefore(new Date(0)).setCertificateNotAfter(new Date(4102444800000L)).build());g.generateKeyPair();
  }return ks;
 }
 static String fingerprint(byte[] cert)throws Exception{
  StringBuilder s=new StringBuilder();for(byte b:MessageDigest.getInstance("SHA-256").digest(cert))s.append(String.format("%02x",b&255));return s.toString();
 }
 static byte[] certificate() throws Exception { return keys().getCertificate(ALIAS).getEncoded(); }
 static String pin() throws Exception { return fingerprint(certificate()); }
 static byte[] signDeviceProof(String body) throws Exception {
  Signature signer = Signature.getInstance("SHA256withECDSA");
  signer.initSign((PrivateKey)keys().getKey(ALIAS, null));
  signer.update(body.getBytes(java.nio.charset.StandardCharsets.UTF_8));
  return signer.sign();
 }
 static SSLContext server()throws Exception{
  KeyStore ks=keys();
  X509ExtendedKeyManager km=new X509ExtendedKeyManager(){
   public String[] getClientAliases(String t,Principal[] i){return null;}
   public String chooseClientAlias(String[] t,Principal[] i,Socket s){return null;}
   public String[] getServerAliases(String t,Principal[] i){return isEcKeyType(t)?new String[]{ALIAS}:null;}
   public String chooseServerAlias(String t,Principal[] i,Socket s){return isEcKeyType(t)?ALIAS:null;}
   public String chooseEngineServerAlias(String t,Principal[] i,SSLEngine e){return isEcKeyType(t)?ALIAS:null;}
   public X509Certificate[] getCertificateChain(String a){try{return new X509Certificate[]{(X509Certificate)ks.getCertificate(ALIAS)};}catch(Exception e){return null;}}
   public PrivateKey getPrivateKey(String a){try{return (PrivateKey)ks.getKey(ALIAS,null);}catch(Exception e){return null;}}
  };
  SSLContext sc=SSLContext.getInstance("TLSv1.2");sc.init(new KeyManager[]{km},null,new SecureRandom());return sc;
 }
 static SSLContext client(String pin)throws Exception{
  if(!pin.matches("[a-f0-9]{64}"))throw new SecurityException("Invalid TLS pin");
  X509TrustManager trust=new X509TrustManager(){
   public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
   public void checkClientTrusted(X509Certificate[] c,String a)throws java.security.cert.CertificateException{throw new java.security.cert.CertificateException("Not a server");}
   public void checkServerTrusted(X509Certificate[] c,String a)throws java.security.cert.CertificateException{
    try{if(c.length==0||!MessageDigest.isEqual(pin.getBytes(java.nio.charset.StandardCharsets.US_ASCII),fingerprint(c[0].getEncoded()).getBytes(java.nio.charset.StandardCharsets.US_ASCII)))throw new SecurityException("Wrong main device certificate");}
    catch(Exception e){throw new java.security.cert.CertificateException(e);}
   }
  };SSLContext sc=SSLContext.getInstance("TLSv1.2");sc.init(null,new TrustManager[]{trust},new SecureRandom());return sc;
 }
}
