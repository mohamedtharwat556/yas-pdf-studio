import { STORES, PAGE_KEY_PATH, runTransaction, requestToPromise } from './database.js';
import { resolvePageId } from './pageIdentity.js';

// The text a scanned page was read as. It is one row per page, keyed by the page's identity for the
// same reason the ink is: the recognition belongs to the sheet, not to the position it happened to
// hold when it was read, so pages can be reordered without the text losing its place.
//
// The row only exists once a reader has asked for the page to be read. Nothing here runs during
// import — OCR is a deliberate action, and a library of digital PDFs must never pay for it.

// Recognised text is dropped when a page is emptied of it rather than stored as an empty record, so
// a page that was read again and came back blank leaves nothing for the storage estimate to count.
export async function saveOcrPage(documentId, pageNumber, record) {
  if (!documentId || !Number.isFinite(pageNumber) || !record) return null;
  const pageId = await resolvePageId(documentId, pageNumber);
  if (!pageId) return null;
  const row = {
    [PAGE_KEY_PATH]: pageId,
    documentId,
    pageNumber,
    language: record.language || null,
    text: typeof record.text === 'string' ? record.text : '',
    lines: Array.isArray(record.lines) ? record.lines : [],
    charCount: Number.isFinite(record.charCount) ? record.charCount : 0,
    confidence: Number.isFinite(record.confidence) ? record.confidence : null,
    width: Number(record.width) || 0,
    height: Number(record.height) || 0,
    updatedAt: Date.now(),
  };
  await runTransaction([STORES.ocrText], 'readwrite', (stores) => stores[STORES.ocrText].put(row));
  return row;
}

export async function loadOcrPage(documentId, pageNumber) {
  if (!documentId || !Number.isFinite(pageNumber)) return null;
  const pageId = await resolvePageId(documentId, pageNumber);
  if (!pageId) return null;
  return readOcrPageByKey(pageId);
}

export async function readOcrPageByKey(pageId) {
  if (!pageId) return null;
  const row = await runTransaction([STORES.ocrText], 'readonly', (stores) =>
    requestToPromise(stores[STORES.ocrText].get(pageId))
  );
  return normalizeRow(row);
}

// The whole document in one pass. Search walks page by page, and a read per page would put an
// IndexedDB round trip in front of every page of a 500-page scan.
export async function loadOcrMapForDocument(documentId) {
  const map = new Map();
  if (!documentId) return map;
  const rows = await runTransaction([STORES.ocrText], 'readonly', (stores) =>
    requestToPromise(stores[STORES.ocrText].index('byDocumentId').getAll(IDBKeyRange.only(documentId)))
  );
  for (const row of Array.isArray(rows) ? rows : []) {
    const record = normalizeRow(row);
    if (record && Number.isFinite(record.pageNumber)) map.set(record.pageNumber, record);
  }
  return map;
}

export async function deleteOcrPage(documentId, pageNumber) {
  if (!documentId || !Number.isFinite(pageNumber)) return;
  const pageId = await resolvePageId(documentId, pageNumber);
  if (!pageId) return;
  await runTransaction([STORES.ocrText], 'readwrite', (stores) => stores[STORES.ocrText].delete(pageId));
}

export async function deleteOcrForDocument(documentId) {
  if (!documentId) return 0;
  let removed = 0;
  await runTransaction([STORES.ocrText], 'readwrite', (stores) =>
    new Promise((resolve, reject) => {
      const cursor = stores[STORES.ocrText].index('byDocumentId').openCursor(IDBKeyRange.only(documentId));
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) {
          resolve();
          return;
        }
        current.delete();
        removed += 1;
        current.continue();
      };
      cursor.onerror = () => reject(cursor.error);
    })
  );
  return removed;
}

export async function clearOcrText() {
  await runTransaction([STORES.ocrText], 'readwrite', (stores) => stores[STORES.ocrText].clear());
}

export async function countOcrPages() {
  return runTransaction([STORES.ocrText], 'readonly', (stores) => requestToPromise(stores[STORES.ocrText].count()));
}

// A row that was written by an older build, or interrupted mid-write, must not reach the search loop
// as a half-built record: one bad row would otherwise look like a page with no text at all.
function normalizeRow(row) {
  if (!row || typeof row !== 'object') return null;
  const lines = Array.isArray(row.lines)
    ? row.lines.filter((line) => line && typeof line.text === 'string' && line.rect && Number.isFinite(line.rect.x))
    : [];
  const text = typeof row.text === 'string' ? row.text : '';
  if (!text && !lines.length) return null;
  return {
    pageId: row[PAGE_KEY_PATH] || row.pageId || null,
    documentId: row.documentId || null,
    pageNumber: Number.isFinite(row.pageNumber) ? row.pageNumber : null,
    language: row.language || null,
    text,
    lines,
    charCount: Number.isFinite(row.charCount) ? row.charCount : text.replace(/\s+/g, '').length,
    confidence: Number.isFinite(row.confidence) ? row.confidence : null,
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    updatedAt: row.updatedAt || null,
    hasText: Boolean(text.trim() || lines.length),
  };
}
