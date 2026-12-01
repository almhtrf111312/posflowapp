#!/usr/bin/env node
// Live Update bundle signing (Ed25519). Used by .github/workflows/publish-web-bundle.yml.
//   node scripts/sign-bundle.mjs keygen                                   -> prints a NEW key pair (keep PRIVATE secret)
//   node scripts/sign-bundle.mjs sign <version> <sha256> <minNative> <path> -> prints base64 signature (key from env BUNDLE_SIGNING_PRIVATE_KEY)
// Canonical string MUST match canonicalManifest() in src/lib/live-update.ts (channel is fixed to 'any').
import crypto from 'node:crypto';

const [cmd, version, sha256, minNative, storagePath] = process.argv.slice(2);

if (cmd === 'keygen') {
  const k = crypto.generateKeyPairSync('ed25519');
  console.log('PRIVATE=' + k.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'));
  console.log('PUBLIC=' + k.publicKey.export({ type: 'spki', format: 'der' }).subarray(12).toString('base64'));
} else if (cmd === 'sign') {
  const raw = process.env.BUNDLE_SIGNING_PRIVATE_KEY;
  if (!raw || !version || !sha256 || !minNative || !storagePath) {
    console.error('usage: sign <version> <sha256> <minNative> <storagePath> with BUNDLE_SIGNING_PRIVATE_KEY set');
    process.exit(2);
  }
  const key = crypto.createPrivateKey({ key: Buffer.from(raw.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  const msg = `${version}|${sha256}|any|${Number(minNative)}|${storagePath}`;
  process.stdout.write(crypto.sign(null, Buffer.from(msg), key).toString('base64'));
} else {
  console.error('usage: sign-bundle.mjs keygen | sign <version> <sha256> <minNative> <storagePath>');
  process.exit(2);
}
