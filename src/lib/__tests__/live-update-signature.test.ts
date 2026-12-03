// Live Update bundle signature guard (security-critical: the signature is the only thing that stops a public-bucket file
// or a tampered app_bundles row from pushing code to every device). Runs under the finance gate (tsx).
//
// It does NOT import ../live-update (that module pulls the Vite-only supabase client, which crashes under tsx). Instead it
// reads the embedded public key and the canonical-manifest format straight out of the source file and verifies a REAL
// published bundle's signature against them with the SAME library the app uses (@noble/ed25519). So if anyone changes the
// embedded key or the canonical format in production, the known-good signature stops validating and this test fails.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { verifyAsync } from '@noble/ed25519';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../live-update.ts');
const src = readFileSync(SRC, 'utf8');

let passed = 0, failed = 0;
async function check(name: string, actual: unknown, expected: unknown) {
  const a = await actual;
  if (a === expected) passed++;
  else { failed++; console.log(`FAIL ${name}: expected ${String(expected)} got ${String(a)}`); }
}

// Public key exactly as embedded in the app.
const PUB = (src.match(/BUNDLE_PUBLIC_KEY_B64\s*=\s*'([A-Za-z0-9+/=]+)'/) || [])[1] || '';
const b64 = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
// Canonical string — MUST mirror canonicalManifest() in the source (channel pinned to 'any').
const canon = (b: { version: string; sha256: string; min_native_code: number; storage_path: string }) =>
  `${b.version}|${b.sha256}|any|${b.min_native_code}|${b.storage_path}`;
const verify = (b: { version: string; sha256: string; min_native_code: number; storage_path: string; signature: string }, key = PUB) =>
  (!key || !b.signature) ? Promise.resolve(false)
    : verifyAsync(b64(b.signature), new TextEncoder().encode(canon(b)), b64(key)).catch(() => false);

// Real live stable bundle (app_bundles row 1.5.297-w9) with its genuine CI signature.
const w9 = {
  version: '1.5.297-w9',
  sha256: '343e7b4597561cb8fbc38094ec770a35003b85d521ddebbeabf0c2ccf6809a34',
  min_native_code: 685,
  storage_path: '1.5.297-w9.zip',
  signature: '+emVoM+kfKQfiAl7VLpHSQ8tUL6sakI7X8HjDyK/PgllICpEuQxla7ZoMG55A+GgxcID2TthRW+T4gMlf8cKAw==',
};

async function run() {
  await check('SIG public key embedded in source', PUB.length >= 40, true);
  // The source still signs with the frozen canonical format (so beta→stable promotion never breaks a signature).
  await check('SIG canonical format frozen in source', src.includes('${b.version}|${b.sha256}|any|${b.min_native_code}|${b.storage_path}'), true);
  await check('SIG genuine bundle accepted', verify(w9), true);
  await check('SIG one flipped signature byte rejected', verify({ ...w9, signature: 'A' + w9.signature.slice(1) }), false);
  await check('SIG signature not transferable to another version', verify({ ...w9, version: '1.5.297-evil' }), false);
  await check('SIG altered sha256 (swapped zip) rejected', verify({ ...w9, sha256: '0'.repeat(64) }), false);
  await check('SIG lowered min_native_code rejected', verify({ ...w9, min_native_code: 1 }), false);
  await check('SIG altered storage_path rejected', verify({ ...w9, storage_path: 'evil.zip' }), false);
  await check('SIG empty key fails closed', verify(w9, ''), false);
  console.log(`${failed ? 'FAIL' : 'PASS'} live-update-signature: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void run();
