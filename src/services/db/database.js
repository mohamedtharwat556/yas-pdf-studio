export const DB_NAME = 'yas-pdf-studio';
export const DB_VERSION = 4;

export const STORES = {
  documents: 'documents',
  pages: 'pages',
  annotations: 'annotations',
  settings: 'settings',
  probes: 'probes',
  assets: 'assets',
  ocrText: 'ocrText',
};

// A page is keyed by its `pageId`, not by its position in the file. The identifier is handed out once
// and then never recomputed, so a page can be moved, duplicated or joined by pages from another file
// while its ink, its fixed geometry and its annotations keep pointing at the same page.
export const PAGE_KEY_PATH = 'pageId';

export class DatabaseUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DatabaseUnavailableError';
    this.code = 'DB_UNAVAILABLE';
  }
}

let connectionPromise = null;

export function hasIndexedDb() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

export function openDatabase() {
  if (!hasIndexedDb()) {
    return Promise.reject(new DatabaseUnavailableError('This browser does not expose window.indexedDB.'));
  }
  if (connectionPromise) return connectionPromise;
  connectionPromise = createConnection().catch((error) => {
    connectionPromise = null;
    throw error;
  });
  return connectionPromise;
}

function createConnection() {
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(new DatabaseUnavailableError(error?.message || 'IndexedDB could not be opened.'));
      return;
    }

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;
      if (event.oldVersion < 1) applyVersion1(db);
      if (event.oldVersion < 2) applyVersion2(db, transaction);
      if (event.oldVersion < 3) applyVersion3(db);
      if (event.oldVersion < 4) applyVersion4(db);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new DatabaseUnavailableError('IndexedDB open failed.'));
    request.onblocked = () => reject(new DatabaseUnavailableError('IndexedDB open blocked by another tab.'));
    request.onversionchange = () => request.result?.close();
  });
}

// pages and annotations are created empty now so Phase 02 does not need a schema migration.
function applyVersion1(db) {
  if (!db.objectStoreNames.contains(STORES.documents)) {
    const documents = db.createObjectStore(STORES.documents, { keyPath: 'id' });
    documents.createIndex('byLastOpenedAt', 'lastOpenedAt');
    documents.createIndex('byAddedAt', 'addedAt');
    documents.createIndex('byName', 'name');
  }

  if (!db.objectStoreNames.contains(STORES.pages)) {
    const pages = db.createObjectStore(STORES.pages, { keyPath: 'id' });
    pages.createIndex('byDocumentId', 'documentId');
    pages.createIndex('byDocumentPage', ['documentId', 'pageNumber']);
  }

  if (!db.objectStoreNames.contains(STORES.annotations)) {
    const annotations = db.createObjectStore(STORES.annotations, { keyPath: 'id' });
    annotations.createIndex('byDocumentId', 'documentId');
    annotations.createIndex('byDocumentPage', ['documentId', 'pageNumber']);
  }

  if (!db.objectStoreNames.contains(STORES.settings)) {
    db.createObjectStore(STORES.settings, { keyPath: 'key' });
  }

  if (!db.objectStoreNames.contains(STORES.probes)) {
    db.createObjectStore(STORES.probes, { keyPath: 'id' });
  }
}

// Version 1 keyed a page row by `documentId:pageNumber`, which made a page's identity its position.
// Version 2 moves the same value into a `pageId` field and makes that field the key, so the identity
// survives a reorder. Nothing is renamed and nothing is recomputed: every existing row keeps the exact
// identifier it already had, which is why a version-1 library opens with all of its rows and strokes
// intact. `pages` and `annotations` end up sharing one identifier per page because version 1 derived
// both from the same `documentId:pageNumber` string.
function applyVersion2(db, transaction) {
  rekeyByPageId(db, transaction, STORES.pages);
  rekeyByPageId(db, transaction, STORES.annotations);
}

// Version 3 adds one empty store for the bytes a reader brings in from outside the file — a picture
// lifted in as a page. It is deliberately its own store and not another row of `settings`: a settings
// read happens on every start and must stay small, while an asset is a blob that is only fetched when
// the sheet pointing at it is on screen. Nothing existing is touched, so a version-1 or version-2
// library opens with every row exactly where it was.
function applyVersion3(db) {
  if (db.objectStoreNames.contains(STORES.assets)) return;
  const assets = db.createObjectStore(STORES.assets, { keyPath: 'id' });
  assets.createIndex('byDocumentId', 'documentId');
}

// Version 4 adds one store for the text recognised on a scanned page. It is keyed by `pageId` for the
// same reason the ink is: the text belongs to the page, not to its position, so reordering the file
// keeps the recognition attached to the sheet it was read from. Nothing existing is touched, so a
// version-1, -2 or -3 library opens with every row exactly where it was.
function applyVersion4(db) {
  if (db.objectStoreNames.contains(STORES.ocrText)) return;
  const ocrText = db.createObjectStore(STORES.ocrText, { keyPath: PAGE_KEY_PATH });
  ocrText.createIndex('byDocumentId', 'documentId');
  ocrText.createIndex('byDocumentPage', ['documentId', 'pageNumber']);
}

function rekeyByPageId(db, transaction, storeName) {
  if (!db.objectStoreNames.contains(storeName)) {
    createPageStore(db, storeName);
    return;
  }
  const legacy = transaction.objectStore(storeName);
  if (legacy.keyPath === PAGE_KEY_PATH) return;
  const rows = [];
  // A cursor keeps the version-change transaction open while the rows are lifted out, because an
  // object store cannot be altered in place: it has to be dropped and rebuilt around the new key.
  legacy.openCursor().onsuccess = (event) => {
    const cursor = event.target.result;
    if (cursor) {
      rows.push(cursor.value);
      cursor.continue();
      return;
    }
    db.deleteObjectStore(storeName);
    const store = createPageStore(db, storeName);
    for (const row of rows) {
      const { id, ...rest } = row;
      store.put({ ...rest, [PAGE_KEY_PATH]: pageIdFromLegacyRow(row, id) });
    }
  };
}

function createPageStore(db, storeName) {
  const store = db.createObjectStore(storeName, { keyPath: PAGE_KEY_PATH });
  store.createIndex('byDocumentId', 'documentId');
  store.createIndex('byDocumentPage', ['documentId', 'pageNumber']);
  return store;
}

// The version-1 key is the page's first identity, so it is reused verbatim rather than replaced.
function pageIdFromLegacyRow(row, previousId) {
  if (row && typeof row.pageId === 'string' && row.pageId) return row.pageId;
  if (typeof previousId === 'string' && previousId) return previousId;
  if (row && row.documentId && Number.isFinite(row.pageNumber)) return `${row.documentId}:${row.pageNumber}`;
  return `page_legacy_${Math.random().toString(36).slice(2)}`;
}

export function runTransaction(storeNames, mode, executor) {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const transaction = db.transaction(storeNames, mode);
        const stores = {};
        for (const name of storeNames) stores[name] = transaction.objectStore(name);
        let result;
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error || new Error(transaction.aborted ? 'aborted' : 'Transaction aborted'));
        result = executor(stores, transaction);
      })
  );
}

export function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Request blocked'));
  });
}

export async function readAll(storeName) {
  const rows = await runTransaction([storeName], 'readonly', (stores) => requestToPromise(stores[storeName].getAll()));
  return Array.isArray(rows) ? rows : [];
}

export async function readOne(storeName, key) {
  return runTransaction([storeName], 'readonly', (stores) => requestToPromise(stores[storeName].get(key)));
}

export async function writeOne(storeName, value) {
  await runTransaction([storeName], 'readwrite', (stores) => stores[storeName].put(value));
  return value;
}

export async function removeOne(storeName, key) {
  await runTransaction([storeName], 'readwrite', (stores) => stores[storeName].delete(key));
}

export async function clearStore(storeName) {
  await runTransaction([storeName], 'readwrite', (stores) => stores[storeName].clear());
}

export async function countStore(storeName) {
  return runTransaction([storeName], 'readonly', (stores) => requestToPromise(stores[storeName].count()));
}
