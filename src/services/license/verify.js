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

export default verifyActivationWith;
