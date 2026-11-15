import { STORES, readOne, removeOne, runTransaction, requestToPromise } from './database';
import { createId } from '../../utils/id';

// An asset is bytes the reader brought in from outside the file — a picture lifted in as a page. It is
// kept in its own store, apart from settings and apart from the document, so a start-up settings read
// never has to lift a megabyte of image, and deleting a document can take its assets with it in one pass.
// The row keeps the picture's own size as well as the size the page is read at, so a sheet can be laid
// out from the record alone and only ask for the bytes when the page comes on screen.
export async function saveAsset({ documentId = null, type = null, blob, width = null, height = null, source = 'import' } = {}) {
  if (!blob) return null;
  const record = {
    id: createId('asset'),
    documentId,
    type: type || blob.type || 'application/octet-stream',
    width: Number.isFinite(Number(width)) && Number(width) > 0 ? Number(width) : null,
    height: Number.isFinite(Number(height)) && Number(height) > 0 ? Number(height) : null,
    sizeBytes: Number.isFinite(blob.size) ? blob.size : 0,
    source,
    createdAt: Date.now(),
    blob,
  };
  await runTransaction([STORES.assets], 'readwrite', (stores) => {
    stores[STORES.assets].put(record);
  });
  return { id: record.id, type: record.type, width: record.width, height: record.height, sizeBytes: record.sizeBytes };
}

export async function readAsset(id) {
  if (!id) return null;
  const row = await readOne(STORES.assets, id);
  return row && row.blob ? row : null;
}

export async function removeAsset(id) {
  if (!id) return;
  try {
    await removeOne(STORES.assets, id);
  } catch {
    // An asset that is already gone is not a failure worth surfacing to the reader.
  }
}

// One pass per document: the sheets that pointed at these bytes are leaving with them.
export async function deleteAssetsForDocument(documentId) {
  if (!documentId) return 0;
  const keys = await runTransaction([STORES.assets], 'readonly', (stores) =>
    requestToPromise(stores[STORES.assets].index('byDocumentId').getAllKeys(IDBKeyRange.only(documentId)))
  );
  const list = Array.isArray(keys) ? keys : [];
  if (!list.length) return 0;
  await runTransaction([STORES.assets], 'readwrite', (stores) => {
    const store = stores[STORES.assets];
    for (const key of list) store.delete(key);
  });
  return list.length;
}

export async function clearAssets() {
  await runTransaction([STORES.assets], 'readwrite', (stores) => stores[STORES.assets].clear());
}
