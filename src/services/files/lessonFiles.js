import { normalizeLayer } from '../../engines/annotation/annotationModel.js';
import { LESSON_READ_ERROR, readLessonPackage } from '../../engines/export/lessonReader.js';
import { addDocument, findByFingerprint, updateDocumentMeta } from '../db/documents.js';
import { loadAnnotationLayer, saveAnnotationLayer } from '../db/annotations.js';
import { inspectPdfBlob, metaFromInspection, validatePdfFile } from './pdfFiles.js';

export const LESSON_ACCEPT = '.zip,application/zip,application/x-zip-compressed';

export function looksLikeLessonPackage(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  if (type === 'application/zip' || type === 'application/x-zip-compressed') return true;
  return /\.zip$/i.test(file.name || '');
}

export function classifyLessonFailure(error) {
  const code = error?.code || 'unknown';
  if (code === LESSON_READ_ERROR.NOT_ZIP || code === LESSON_READ_ERROR.NOT_LESSON) return 'notPackage';
  if (code === LESSON_READ_ERROR.CORRUPT) return 'corrupt';
  if (code === LESSON_READ_ERROR.NO_DOCUMENT) return 'noDocument';
  if (code === 'NOT_PDF' || code === 'unsupported') return 'notPackage';
  return 'storage';
}

// The stored document takes its name from the manifest rather than from the archive, because the archive
// is named for the lesson ("الوحدة الثالثة.zip") while the sheet inside keeps the name it was opened under.
function asFile(blob, name) {
  if (typeof File === 'function') return new File([blob], name, { type: 'application/pdf', lastModified: Date.now() });
  return new Blob([blob], { type: 'application/pdf' });
}

// Opening a package is the mirror of writing one: the document goes back into the library (or is matched to
// the copy already there), and the ink is written back a page at a time under the same rule the workspace
// uses, so an imported lesson behaves exactly like one drawn on this machine.
export async function importLessonPackage(file) {
  const pkg = await readLessonPackage(file);
  await validatePdfFile(pkg.documentBlob);
  const inspection = await inspectPdfBlob(pkg.documentBlob);

  const name = pkg.manifest?.document?.name || pkg.documentName || 'lesson.pdf';
  const existing = await findByFingerprint(inspection.fingerprint).catch(() => null);
  const record = existing || (await addDocument(asFile(pkg.documentBlob, name)));
  const patched = await updateDocumentMeta(record.id, metaFromInspection(inspection)).catch(() => record);

  const byPage = new Map();
  for (const item of pkg.items) {
    const page = Number(item?.pageNumber);
    if (!Number.isFinite(page)) continue;
    const list = byPage.get(page) || [];
    list.push(item);
    byPage.set(page, list);
  }

  let restoredPages = 0;
  let replacedPages = 0;
  let restoredItems = 0;
  for (const [page, list] of Array.from(byPage.entries()).sort((a, b) => a[0] - b[0])) {
    const items = normalizeLayer(list, page);
    if (!items.length) continue;
    // A page that already carried ink means this is the second time the lesson has been opened here, and
    // whatever was on it is about to be replaced. That is counted rather than assumed.
    const before = await loadAnnotationLayer(record.id, page).catch(() => []);
    if (before.length) replacedPages += 1;
    await saveAnnotationLayer(record.id, page, items);
    restoredPages += 1;
    restoredItems += items.length;
  }

  return {
    document: { ...record, ...(patched || {}) },
    name,
    duplicated: Boolean(existing),
    restoredPages,
    restoredItems,
    replacedPages,
    inkedPages: pkg.pages.length,
    pagesInPackage: Number(pkg.manifest?.document?.pages) || inspection.numPages || 0,
    requiresPassword: Boolean(inspection.requiresPassword),
    manifest: pkg.manifest,
  };
}
