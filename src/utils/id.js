export function createId(prefix = 'id') {
  const cryptoRef = typeof crypto !== 'undefined' ? crypto : null;
  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') {
    return `${prefix}_${cryptoRef.randomUUID()}`;
  }
  const random = cryptoRef && typeof cryptoRef.getRandomValues === 'function'
    ? cryptoRef.getRandomValues(new Uint32Array(2)).join('-')
    : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  return `${prefix}_${random}`;
}
