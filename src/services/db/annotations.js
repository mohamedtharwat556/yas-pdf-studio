import { STORES, PAGE_KEY_PATH, runTransaction, requestToPromise, readOne, writeOne } from './database.js';
import { resolvePageId } from './pageIdentity.js';

// One row holds the whole ink layer of one page, so a page loads, saves and deletes as a unit and a
// half-written stroke can never appear on its own. It is reader data: losing it loses work, so writes
// are kept small and only happen once the pen stops moving. The row is keyed by the page's identity
// rather than by its number, so ink keeps following the page it was written on.
export async function loadAnnotationLayer(documentId, pageNumber) {
  if (!documentId || !Number.isFinite(pageNumber)) return [];
  const pageId = await resolvePageId(documentId, pageNumber);
  if (!pageId) return [];
  const row = await runTransaction([STORES.annotations], 'readonly', (stores) =>
    requestToPromise(stores[STORES.annotations].get(pageId))
  );
  return Array.isArray(row?.items) ? row.items : [];
}

// An emptied page removes its row instead of storing an empty array, so deleting a document's ink
// leaves nothing behind for the storage estimate to count.
export async function saveAnnotationLayer(documentId, pageNumber, items) {
  if (!documentId || !Number.isFinite(pageNumber)) return 0;
  const pageId = await resolvePageId(documentId, pageNumber);
  if (!pageId) return 0;
  const list = Array.isArray(items) ? items : [];
  await runTransaction([STORES.annotations], 'readwrite', (stores) => {
    const store = stores[STORES.annotations];
    if (list.length === 0) store.delete(pageId);
    else store.put({ [PAGE_KEY_PATH]: pageId, documentId, pageNumber, items: list, updatedAt: Date.now() });
  });
  return list.length;
}

// Export reads every page of ink in one pass: a teacher marks a handful of pages of a worksheet and the
// flattened file has to carry all of them, including the pages the viewer never rendered.
export async function loadAllAnnotationLayers(documentId) {
  if (!documentId) return [];
  const rows = await runTransaction([STORES.annotations], 'readonly', (stores) =>
    requestToPromise(stores[STORES.annotations].index('byDocumentId').getAll(IDBKeyRange.only(documentId)))
  );
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && Number.isFinite(row.pageNumber) && Array.isArray(row.items) && row.items.length > 0)
    .sort((a, b) => a.pageNumber - b.pageNumber);
}

async function removeByDocument(documentId) {  if (!documentId) return 0;
  let removed = 0;
  await runTransaction([STORES.annotations], 'readwrite', (stores) =>
    new Promise((resolve, reject) => {
      const cursor = stores[STORES.annotations].index('byDocumentId').openCursor(IDBKeyRange.only(documentId));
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

export async function deleteAnnotationsForDocument(documentId) {
  return removeByDocument(documentId);
}

export async function clearAnnotations() {
  await runTransaction([STORES.annotations], 'readwrite', (stores) => stores[STORES.annotations].clear());
}

const TOOL_STYLE_KEY = 'toolStyle';

// The chosen pen style is one settings row, so it is not a schema change and it survives a reload.
export async function loadToolStyle() {
  const row = await readOne(STORES.settings, TOOL_STYLE_KEY);
  const value = row?.value;
  if (!value || typeof value !== 'object') return null;
  const style = {};
  if (typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color)) style.color = value.color;
  if (typeof value.altColor === 'string' && /^#[0-9a-f]{6}$/i.test(value.altColor)) style.altColor = value.altColor;
  if (Number.isFinite(value.width) && value.width > 0 && value.width <= 120) style.width = value.width;
  return Object.keys(style).length ? style : null;
}

export async function saveToolStyle(style) {
  if (!style || typeof style !== 'object') return null;
  await writeOne(STORES.settings, {
    key: TOOL_STYLE_KEY,
    value: { color: style.color || null, altColor: style.altColor || null, width: style.width || null },
  });
  return style;
}
