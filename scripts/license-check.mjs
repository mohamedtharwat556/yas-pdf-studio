#!/usr/bin/env node
// The two halves of activation agree: a code made by the seller's key opens exactly the device it was made
// for, and nothing else. Uses a throwaway key pair, so it never needs the real private key.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { normaliseDeviceId, signDevice } from './license-keygen.mjs';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const { verifyActivationWith, makeShortCode, verifyShortCode } = await import('../src/services/license/verify.js');

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateJwk = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
const publicJwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
const device = 'ABCD-EFGH-JKLM-NPQR';

await check('a code made for a device opens that device', async () => {
  const code = await signDevice(privateJwk, device);
  assert.equal(await verifyActivationWith(publicJwk, device, code), true);
});

await check('the same code does not open another device', async () => {
  const code = await signDevice(privateJwk, device);
  assert.equal(await verifyActivationWith(publicJwk, 'ABCD-EFGH-JKLM-NPQS', code), false);
});

await check('a tampered or made-up code is refused', async () => {
  const code = await signDevice(privateJwk, device);
  const flipped = code.slice(0, -2) + (code.endsWith('A') ? 'BB' : 'AA');
  assert.equal(await verifyActivationWith(publicJwk, device, flipped), false);
  assert.equal(await verifyActivationWith(publicJwk, device, 'YAS-1234'), false);
  assert.equal(await verifyActivationWith(publicJwk, device, ''), false);
});

await check('spaces and line breaks pasted with a code are ignored', async () => {
  const code = await signDevice(privateJwk, device);
  const messy = ` ${code.slice(0, 30)}\n${code.slice(30)} `;
  assert.equal(await verifyActivationWith(publicJwk, device, messy), true);
});

await check('device ids are read however the customer types them', () => {
  assert.equal(normaliseDeviceId('abcd efgh jklm npqr'), device);
  assert.equal(normaliseDeviceId('ABCDEFGHJKLMNPQR'), device);
  assert.equal(normaliseDeviceId('too-short'), null);
});

await check('a short code opens its device, however it is typed, and no other', async () => {
  const code = await makeShortCode(device);
  assert.match(code, /^YAS-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  assert.equal(await makeShortCode(device), code);
  assert.equal(await verifyShortCode(device, code), true);
  assert.equal(await verifyShortCode(device, code.toLowerCase().replace(/-/g, ' ')), true);
  assert.equal(await verifyShortCode(device, code.slice(4).replace(/O/g, '0').replace(/I/g, '1')), true);
  assert.equal(await verifyShortCode('ABCD-EFGH-JKLM-NPQS', code), false);
  assert.equal(await verifyShortCode(device, code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A')), false);
  assert.equal(await verifyShortCode(device, 'YAS-1234'), false);
});

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} license checks passed`);
process.exitCode = failed.length ? 1 : 0;
