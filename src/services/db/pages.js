import { STORES, PAGE_KEY_PATH, runTransaction, requestToPromise } from './database';
import { loadPageIdMap, pageIdFor } from './pageIdentity';

// Page geometry is cached so a reopened document can lay out its pages before PDF.js
// walks the file again. It is derived data: losing it only costs a re-measure.
export async function savePageMetrics(documentId, metrics, { source = 'pdfjs' } = {}) {
  if (!documentId || !Array.isArray(metrics) || metrics.length === 0) return 0;
  // A page keeps the identifier it was first given: measuring a document again — on a second open —
  // must never renumber a page that already has ink filed against its name.
  const known = await loadPageIdMap(documentId);
  const now = Date.now();
  const rows = metrics
    .map((metric, index) =>
      metric && Number.isFinite(metric.width) && Number.isFinite(metric.height)
        ? {
            [PAGE_KEY_PATH]: pageIdFor(documentId, index + 1, known.get(index + 1)),
            documentId,
            pageNumber: index + 1,
            width: metric.width,
            height: metric.height,
            rotation: metric.rotation || 0,
            label: metric.label || null,
            source,
            updatedAt: now,
          }
        : null
    )
    .filter(Boolean);
  if (!rows.length) return 0;

  await runTransaction([STORES.pages], 'readwrite', (stores) => {
    const store = stores[STORES.pages];
    for (const row of rows) store.put(row);
  });
  return rows.length;
}

export async function loadPageMetrics(documentId) {
  if (!documentId) return [];
  const rows = await runTransaction([STORES.pages], 'readonly', (stores) =>
    requestToPromise(stores[STORES.pages].index('byDocumentId').getAll(IDBKeyRange.only(documentId)))
  );
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && Number.isFinite(row.pageNumber))
    .sort((a, b) => a.pageNumber - b.pageNumber)
    .map((row) => ({ width: row.width, height: row.height, rotation: row.rotation || 0, label: row.label || null }));
}

export async function countPagesForDocument(documentId) {
  const rows = await runTransaction([STORES.pages], 'readonly', (stores) =>
    requestToPromise(stores[STORES.pages].index('byDocumentId').getAllKeys(IDBKeyRange.only(documentId)))
  );
  return Array.isArray(rows) ? rows.length : 0;
}

export async function deletePagesForDocument(documentId) {
  if (!documentId) return 0;
  let removed = 0;
  await runTransaction([STORES.pages], 'readwrite', (stores) =>
    new Promise((resolve, reject) => {
      const cursor = stores[STORES.pages].index('byDocumentId').openCursor(IDBKeyRange.only(documentId));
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

export async function clearPages() {
  await runTransaction([STORES.pages], 'readwrite', (stores) => stores[STORES.pages].clear());
}
