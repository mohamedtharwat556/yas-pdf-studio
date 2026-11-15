import { STORES, readOne, removeOne, writeOne } from './database';
import { createId } from '../../utils/id';

const PROBE_TEXT = 'YAS-PDF-STUDIO-PROBE';

export function canConstructBlob() {
  if (typeof Blob !== 'function') return false;
  try {
    return new Blob(['x']).size === 1;
  } catch {
    return false;
  }
}

// Writes a Blob into IndexedDB and reads it back, so Blob support is verified instead of assumed.
export async function probeBlobRoundTrip() {
  if (!canConstructBlob()) {
    return { status: 'unsupported', detail: 'Blob constructor unavailable.' };
  }
  const token = createId('probe');
  try {
    await writeOne(STORES.probes, { id: token, createdAt: Date.now(), blob: new Blob([PROBE_TEXT], { type: 'text/plain' }) });
    const stored = await readOne(STORES.probes, token);
    const blob = stored?.blob;
    if (!(blob instanceof Blob)) {
      return { status: 'unsupported', detail: 'IndexedDB rejected the Blob value.' };
    }
    const text = typeof blob.text === 'function' ? await blob.text() : await readViaFileReader(blob);
    return text === PROBE_TEXT
      ? { status: 'supported', detail: `${PROBE_TEXT.length} bytes written and read back.` }
      : { status: 'unsupported', detail: 'Stored content did not match.' };
  } catch (error) {
    return { status: 'unknown', detail: error?.message || 'Probe failed.' };
  } finally {
    await removeOne(STORES.probes, token).catch(() => {});
  }
}

function readViaFileReader(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

export async function probeDatabase() {
  try {
    const { openDatabase } = await import('./database');
    const db = await openDatabase();
    const names = Array.from(db.objectStoreNames || []);
    return { status: 'supported', detail: `${db.name} v${db.version} · ${names.join(', ')}` };
  } catch (error) {
    if (error?.code === 'DB_UNAVAILABLE') return { status: 'unsupported', detail: error.message };
    return { status: 'unknown', detail: error?.message || 'Database open failed.' };
  }
}
