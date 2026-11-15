import { STORES, readAll, readOne, removeOne, writeOne, runTransaction } from './database';
import { ADDED_PAGE_BASE, storedSheet } from '../../engines/pages/sheetModel';

const PREFIX = 'sheets:';
const SEQ_PREFIX = 'addedSeq:';

function keyFor(documentId) {
  return `${PREFIX}${documentId}`;
}

// The arrangement is one small record per document: the reading sequence the reader built out of the
// pages of the file — and out of the pages they added to it. It shares the key/value store with the
// settings, so storing it never needs a schema migration, and `loadSettings()` only reads its own
// whitelisted keys, so this row is invisible to preferences. The page and the extra quarter turns are
// kept for a page of the file; a page the reader added keeps the size it was made at, and the picture it
// was made from. The file itself is never touched.
export async function saveSheetOrder(documentId, sheets) {
  if (!documentId || !Array.isArray(sheets)) return null;
  const value = {
    documentId,
    sheets: sheets.map(storedSheet).filter(Boolean),
    savedAt: Date.now(),
  };
  await writeOne(STORES.settings, { key: keyFor(documentId), value });
  return value;
}

// An absent row means the document was never arranged, which is not the same as an arrangement that
// removed every page: the caller is told apart by a null here and an empty list there.
export async function loadSheetOrder(documentId) {
  if (!documentId) return null;
  try {
    const row = await readOne(STORES.settings, keyFor(documentId));
    const sheets = row?.value?.sheets;
    return Array.isArray(sheets) ? sheets : null;
  } catch {
    return null;
  }
}

export async function deleteSheetOrder(documentId) {
  if (!documentId) return;
  try {
    await removeOne(STORES.settings, keyFor(documentId));
    await removeOne(STORES.settings, `${SEQ_PREFIX}${documentId}`);
  } catch {
    // A missing arrangement is not a storage failure worth surfacing to the reader.
  }
}

export async function clearSheetOrders() {
  const rows = await readAll(STORES.settings);
  const keys = rows
    .filter((row) => {
      const key = String(row?.key || '');
      return key.startsWith(PREFIX) || key.startsWith(SEQ_PREFIX);
    })
    .map((row) => row.key);
  await Promise.all(keys.map((key) => removeOne(STORES.settings, key)));
  return keys.length;
}

// The name of the next page the reader adds, handed out once and never given again — not even after the
// page is taken out or the arrangement is dropped. A number that came back would arrive with the ink of
// the page that used to own it, and the reader would find a line they never drew on a blank sheet.
//
// The counter lives beside the arrangement, read and written in one transaction so two additions in the
// same tick cannot be handed the same name.
export async function allocateAddedNumber(documentId) {
  if (!documentId) return null;
  const key = `${SEQ_PREFIX}${documentId}`;
  return runTransaction([STORES.settings], 'readwrite', (stores) => {
    const store = stores[STORES.settings];
    return new Promise((resolve, reject) => {
      const request = store.get(key);
      request.onsuccess = () => {
        const stored = Math.trunc(Number(request.result?.value));
        const next = Number.isFinite(stored) && stored >= ADDED_PAGE_BASE ? stored : ADDED_PAGE_BASE;
        store.put({ key, value: next + 1 }).onsuccess = () => resolve(next);
      };
      request.onerror = () => reject(request.error);
    });
  });
}

export default {
  saveSheetOrder,
  loadSheetOrder,
  deleteSheetOrder,
  clearSheetOrders,
  allocateAddedNumber,
};
