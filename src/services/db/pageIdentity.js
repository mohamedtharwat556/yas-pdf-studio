import { STORES, PAGE_KEY_PATH, runTransaction, requestToPromise } from './database.js';
import { createId } from '../../utils/id.js';

// A page identifier is handed out once and then kept for the life of the page, so a page can change
// position — or arrive from another file — without its ink and its geometry being reattached to
// whatever now sits at the old number. Everything in this module exists to answer one question:
// "which page is this?", and to answer it the same way from every caller.

// A page that no PDF describes — a blank sheet, a page lifted out of another document — starts life
// with an identifier of its own rather than borrowing a position.
export function newPageId() {
  return createId('page');
}

// The identifier version 1 gave a page of a file: its document and the position it held then. It is
// still the identity of a page whose geometry has not been measured yet, so the row that is written
// when the page is measured and the ink that is drawn before that agree on one name.
export function legacyPageId(documentId, pageNumber) {
  return `${documentId}:${pageNumber}`;
}

export function pageIdFor(documentId, pageNumber, existingId) {
  if (typeof existingId === 'string' && existingId) return existingId;
  if (!documentId || !Number.isFinite(pageNumber)) return newPageId();
  return legacyPageId(documentId, pageNumber);
}

// The identity a page already carries, read from the page-geometry row that the viewer writes once
// the file has been measured. A page that has no row yet falls back to the identity it is about to be
// given, which is why the fallback is a computation and not a throw.
export async function resolvePageId(documentId, pageNumber) {
  if (!documentId || !Number.isFinite(pageNumber)) return null;
  const row = await runTransaction([STORES.pages], 'readonly', (stores) =>
    requestToPromise(stores[STORES.pages].index('byDocumentPage').get([documentId, pageNumber]))
  );
  return (row && row[PAGE_KEY_PATH]) || pageIdFor(documentId, pageNumber, null);
}

// One identifier per page number, taken in a single pass so a multi-page write never re-reads the
// store per page.
export async function loadPageIdMap(documentId) {
  const map = new Map();
  if (!documentId) return map;
  const rows = await runTransaction([STORES.pages], 'readonly', (stores) =>
    requestToPromise(stores[STORES.pages].index('byDocumentId').getAll(IDBKeyRange.only(documentId)))
  );
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Number.isFinite(row?.pageNumber) && row[PAGE_KEY_PATH]) map.set(row.pageNumber, row[PAGE_KEY_PATH]);
  }
  return map;
}
