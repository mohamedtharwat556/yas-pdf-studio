#!/usr/bin/env node
// The seller's side of activation. The app carries only the public key and can check a code, never make
// one; the private key that makes codes lives in YAS-LICENSE-PRIVATE-KEY.json in the project folder, which
// is kept out of git. Lose that file and no new code can be issued for this build — back it up.
//
//   npm run license -- init                    create the key pair (once) and print the public key
//   npm run license -- ABCD-EFGH-JKLM-NPQR     print the activation code for that device id
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto as crypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY_FILE = path.join(ROOT, 'YAS-LICENSE-PRIVATE-KEY.json');
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' };

function base64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function normaliseDeviceId(text) {
  const clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  if (clean.length !== 16) return null;
  return clean.match(/.{4}/g).join('-');
}

export async function signDevice(privateJwk, deviceId) {
  const key = await crypto.subtle.importKey('jwk', privateJwk, ALGORITHM, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`YAS1|${deviceId}`));
  return `YAS-${base64url(new Uint8Array(signature))}`;
}

async function main() {
  const arg = process.argv[2];
  if (arg === 'init') {
    if (fs.existsSync(KEY_FILE)) {
      console.error(`A key already exists: ${KEY_FILE}\nIt is not replaced, because codes already sold depend on it.`);
      process.exitCode = 1;
      return;
    }
    const pair = await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
    const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    fs.writeFileSync(KEY_FILE, JSON.stringify({ privateJwk, publicJwk }, null, 2));
    console.log(`Private key written to ${KEY_FILE} — keep a backup and never share it.`);
    console.log('Public key for src/services/license/license.js:');
    console.log(JSON.stringify({ kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y }));
    return;
  }
  const deviceId = normaliseDeviceId(arg);
  if (!deviceId) {
    console.error('usage: npm run license -- init | npm run license -- <DEVICE-ID shown on the activation screen>');
    process.exitCode = 1;
    return;
  }
  if (process.argv.includes('--long')) {
    if (!fs.existsSync(KEY_FILE)) {
      console.error(`No private key at ${KEY_FILE}. Run "npm run license -- init" first.`);
      process.exitCode = 1;
      return;
    }
    const { privateJwk } = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
    console.log(`Device:          ${deviceId}`);
    console.log(`Activation code: ${await signDevice(privateJwk, deviceId)}`);
    return;
  }
  // The short code by default: it is what a teacher can type on a board. --long makes the signed one.
  const secretFile = path.join(path.dirname(KEY_FILE), 'license-short-secret.txt');
  if (!fs.existsSync(secretFile)) {
    console.error(`No short-code secret at ${secretFile}. It must be the same file the app was built with.`);
    process.exitCode = 1;
    return;
  }
  const { makeShortCode } = await import('../src/services/license/verify.js');
  console.log(`Device:          ${deviceId}`);
  console.log(`Activation code: ${await makeShortCode(deviceId, fs.readFileSync(secretFile, 'utf8').trim())}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
