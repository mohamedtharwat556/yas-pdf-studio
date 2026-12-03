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

const SECRET = webcrypto.getRandomValues(new Uint8Array(24)).reduce((h, b) => h + b.toString(16).padStart(2, '0'), '');
await check('a short code opens its device, however it is typed, and no other', async () => {
  const code = await makeShortCode(device, SECRET);
  assert.match(code, /^YAS-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  assert.equal(await makeShortCode(device, SECRET), code);
  assert.equal(await verifyShortCode(device, code, SECRET), true);
  assert.equal(await verifyShortCode(device, code.toLowerCase().replace(/-/g, ' '), SECRET), true);
  assert.equal(await verifyShortCode(device, code.slice(4).replace(/O/g, '0').replace(/I/g, '1'), SECRET), true);
  assert.equal(await verifyShortCode('ABCD-EFGH-JKLM-NPQS', code, SECRET), false);
  assert.equal(await verifyShortCode(device, code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A'), SECRET), false);
  assert.equal(await verifyShortCode(device, 'YAS-1234', SECRET), false);
  assert.equal(await verifyShortCode(device, code), false, 'a build without the secret accepts no short code');
});

const { trialStep, TRIAL_DAYS } = await import('../src/services/license/license.js');
const H = 60 * 60 * 1000;
const D = 24 * H;
const T0 = Date.UTC(2026, 11, 1, 8);
const left = (state) => TRIAL_DAYS * D - state.used;
function run(times) {
  let state = {};
  for (const now of times) state = trialStep(state, now);
  return state;
}

await check('the trial runs three calendar days, closed or open', () => {
  assert.ok(left(run([T0, T0 + 2 * D])) > 0);
  assert.ok(left(run([T0, T0 + 3 * D + H])) <= 0);
});

await check('a clock reset to an old date does not end the trial', () => {
  const state = run([T0, T0 + 2 * H, Date.UTC(2020, 0, 1)]);
  assert.ok(left(state) > 2 * D, `left ${left(state) / H}h`);
});

await check('a clock left on an old date does not stretch the trial', () => {
  const old = Date.UTC(2020, 0, 1);
  const times = [T0, T0 + H, old];
  for (let h = 1; h <= 80; h += 1) times.push(old + h * H);
  assert.ok(left(run(times)) <= 0);
});

await check('setting the clock right again counts only the time really gone', () => {
  const old = Date.UTC(2020, 0, 1);
  const state = run([T0, T0 + H, old, old + 5 * H, T0 + 7 * H]);
  const usedH = state.used / H;
  assert.ok(usedH >= 7 && usedH <= 13, `used ${usedH}h`);
});

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} license checks passed`);
process.exitCode = failed.length ? 1 : 0;
