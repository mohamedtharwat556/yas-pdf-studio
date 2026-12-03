// Checking an activation code against a public key. Kept apart from license.js so it has no storage or
// platform imports and the round trip with the seller's key script can be proved in Node.
function fromBase64url(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const raw = atob(padded);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export async function verifyActivationWith(publicJwk, deviceId, code) {
  const text = String(code || '').replace(/\s+/g, '');
  if (!/^YAS-[A-Za-z0-9_-]{40,}$/.test(text)) return false;
  try {
    const key = await crypto.subtle.importKey('jwk', publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      fromBase64url(text.slice(4)),
      new TextEncoder().encode(`YAS1|${deviceId}`)
    );
  } catch {
    return false;
  }
}

// The short code: 16 letters and digits a teacher can type on a board or hear over the phone, such as
// YAS-K7MQ-2XPA-9RTD-HV4C. It is an HMAC of the device id under a secret both the app and the seller's
// script carry. Far shorter than the signed code above, at the cost that someone who digs the secret out of
// the app could make codes; the seller chose that trade for teachers. Signed codes still open the studio.
// The secret is not in the source: the build reads it from license-short-secret.txt (kept out of git, see
// vite.config.js) and the seller's script reads the same file. A build without it accepts no short code.
const BUILT_SECRET = typeof __YAS_SHORT_SECRET__ === 'string' ? __YAS_SHORT_SECRET__ : '';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function hexBytes(hex) {
  return Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
}

// Read the code however it was typed: lower case, without dashes, with a 0 for an O or a 1 for an I.
export function normaliseShortCode(code) {
  let text = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (text.startsWith('YAS')) text = text.slice(3);
  text = text.replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  return /^[A-Z2-7]{16}$/.test(text) ? text : null;
}

export async function makeShortCode(deviceId, secret = BUILT_SECRET) {
  if (!/^[0-9a-f]{32,}$/i.test(secret || '')) throw new Error('No short-code secret.');
  const key = await crypto.subtle.importKey('raw', hexBytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`YAS2|${deviceId}`)));
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of mac) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5 && out.length < 16) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length === 16) break;
  }
  return `YAS-${out.match(/.{4}/g).join('-')}`;
}

export async function verifyShortCode(deviceId, code, secret = BUILT_SECRET) {
  const typed = normaliseShortCode(code);
  if (!typed || !secret) return false;
  const expected = normaliseShortCode(await makeShortCode(deviceId, secret));
  let diff = 0;
  for (let i = 0; i < 16; i += 1) diff |= typed.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export default verifyActivationWith;
