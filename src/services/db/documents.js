import { STORES, readAll, readOne, writeOne, removeOne, clearStore, countStore } from './database';
import { deletePagesForDocument, clearPages } from './pages';
import { deleteAnnotationsForDocument, clearAnnotations } from './annotations';
import { clearReadingPositions, clearLastOpenedDocument, deleteReadingPosition, loadLastOpenedDocument } from './positions';
import { clearSheetOrders, deleteSheetOrder } from './sheets';
import { clearAssets, deleteAssetsForDocument } from './assets';
import { createId } from '../../utils/id';

function toRecord(file, blob, now) {
  return {
    id: createId('doc'),
    name: (file && file.name) || 'document.pdf',
    mimeType: (file && file.type) || 'application/pdf',
    sizeBytes: Number.isFinite(blob?.size) ? blob.size : 0,
    fileLastModified: Number.isFinite(file?.lastModified) ? file.lastModified : null,
    addedAt: now,
    lastOpenedAt: null,
    numPages: null,
    fingerprint: null,
    pdfVersion: null,
    requiresPassword: false,
    title: null,
    author: null,
    producer: null,
    creator: null,
    metricsCached: false,
    blob,
  };
}

export async function listDocuments() {
  const rows = await readAll(STORES.documents);
  return rows
    .filter((row) => row && row.id)
    .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || (b.addedAt || 0) - (a.addedAt || 0))
    .map(stripBlob);
}

export async function listDocumentsWithBlob() {
  const rows = await readAll(STORES.documents);
  return rows.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || (b.addedAt || 0) - (a.addedAt || 0));
}

export async function getDocument(id) {
  if (!id) return null;
  const row = await readOne(STORES.documents, id);
  return row || null;
}

export async function addDocument(file) {
  const blob = file instanceof Blob ? file : null;
  if (!blob) throw new Error('A Blob or File is required to add a document.');
  const record = toRecord(file, blob, Date.now());
  await writeOne(STORES.documents, record);
  return stripBlob(record);
}

// A large PDF must not be stored twice, so an import that matches an existing fingerprint reuses
// that record instead of writing another copy of the bytes.
export async function findByFingerprint(fingerprint) {
  if (!fingerprint) return null;
  const rows = await readAll(STORES.documents);
  const match = rows.find((row) => row && row.fingerprint === fingerprint && row.blob);
  return match ? stripBlob(match) : null;
}

export async function touchDocument(id) {
  const record = await getDocument(id);
  if (!record) return null;
  record.lastOpenedAt = Date.now();
  await writeOne(STORES.documents, record);
  return stripBlob(record);
}

// Metadata-only patch: the stored blob is re-written untouched, so a document is never duplicated.
export async function updateDocumentMeta(id, patch = {}) {
  const record = await getDocument(id);
  if (!record) return null;
  const { blob, ...existing } = record;
  const next = { ...existing, blob };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'id' || key === 'blob') continue;
    next[key] = value;
  }
  await writeOne(STORES.documents, next);
  return stripBlob(next);
}

export async function deleteDocument(id) {
  await removeOne(STORES.documents, id);
  await deletePagesForDocument(id);
  await deleteReadingPosition(id);
  // A pointer at a document that no longer exists would put a resume card on the home screen that
  // opens nothing, so it goes with the document it points at.
  const lastOpened = await loadLastOpenedDocument().catch(() => null);
  if (lastOpened?.documentId === id) await clearLastOpenedDocument();
  await deleteSheetOrder(id);
  // Pictures the reader lifted into this document have no meaning without it.
  await deleteAssetsForDocument(id);
  // Ink is the one thing the reader authored, so it goes with the document instead of orphaning rows.
  await deleteAnnotationsForDocument(id);
}

export async function clearDocuments() {
  await clearStore(STORES.documents);
  await clearPages();
  await clearReadingPositions();
  await clearLastOpenedDocument();
  await clearSheetOrders();
  await clearAnnotations();
  await clearAssets();
}

export async function countDocuments() {
  return countStore(STORES.documents);
}

export async function totalDocumentBytes() {
  const rows = await listDocuments();
  return rows.reduce((sum, row) => sum + (Number.isFinite(row.sizeBytes) ? row.sizeBytes : 0), 0);
}

// Metadata-only view: callers must read the blob explicitly for the workspace engine.
function stripBlob(record) {
  if (!record) return record;
  const { blob, ...meta } = record;
  return { ...meta, hasLocalCopy: Boolean(blob) };
}

export async function readDocumentBlob(id) {
  const record = await getDocument(id);
  return record?.blob || null;
}
