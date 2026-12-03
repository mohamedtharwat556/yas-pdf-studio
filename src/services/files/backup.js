import { createLessonPackage, buildStoredZip } from '../../engines/export/lessonPackage.js';
import { readZipEntries } from '../../engines/export/lessonReader.js';
import { loadAllAnnotationLayers } from '../db/annotations.js';
import { listDocumentsWithBlob } from '../db/documents.js';
import { importLessonPackage } from './lessonFiles.js';

// One file that carries every lesson on this board: each stored document with all its ink (the whiteboard
// included) as a lesson package, inside one ZIP with a small index. Restoring it on any board, after a
// factory reset or in another classroom, brings the whole library back. A lesson already here is matched by
// its content and gets its ink back rather than a second copy.
export const BACKUP_FORMAT = 'yas-backup';
export const BACKUP_ACCEPT = '.zip,application/zip,application/x-zip-compressed';

function safeName(name, index) {
  const base = String(name || `lesson-${index + 1}`).replace(/[\/:*?"<>|]/g, '_').slice(0, 80);
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

export async function createBackup(onProgress) {
  const docs = (await listDocumentsWithBlob()).filter((doc) => doc?.blob);
  const entries = [];
  const lessons = [];
  for (let index = 0; index < docs.length; index += 1) {
    const doc = docs[index];
    onProgress?.({ done: index, total: docs.length });
    const rows = await loadAllAnnotationLayers(doc.id).catch(() => []);
    const ink = [];
    for (const row of rows) for (const item of row.items) ink.push({ ...item, pageNumber: row.pageNumber });
    const pkg = await createLessonPackage({
      pdfBlob: doc.blob,
      pdfName: safeName(doc.name, index),
      ink,
      metadata: { pageCount: doc.numPages || doc.pages || 0 },
    });
    const file = `lessons/${String(index + 1).padStart(3, '0')}.zip`;
    entries.push({ name: file, blob: pkg.blob });
    lessons.push({ file, name: doc.name, inkItems: ink.length });
  }
  const index = { format: BACKUP_FORMAT, version: 1, created: new Date().toISOString(), lessons };
  entries.unshift({ name: 'backup.json', blob: new Blob([JSON.stringify(index, null, 2)], { type: 'application/json' }) });
  onProgress?.({ done: docs.length, total: docs.length });
  const blob = await buildStoredZip(entries);
  return { blob, count: docs.length };
}

export async function restoreBackup(file, onProgress) {
  const entries = await readZipEntries(file);
  const indexEntry = entries.find((entry) => entry.name === 'backup.json');
  let index = null;
  try {
    index = indexEntry ? JSON.parse(new TextDecoder().decode(indexEntry.bytes)) : null;
  } catch {
    index = null;
  }
  if (index?.format !== BACKUP_FORMAT) {
    const error = new Error('That file is not a YAS backup.');
    error.code = 'NOT_BACKUP';
    throw error;
  }
  const packages = entries.filter((entry) => /^lessons\/.+\.zip$/.test(entry.name));
  let restored = 0;
  let failed = 0;
  for (let i = 0; i < packages.length; i += 1) {
    onProgress?.({ done: i, total: packages.length });
    try {
      await importLessonPackage(new Blob([packages[i].bytes], { type: 'application/zip' }));
      restored += 1;
    } catch {
      failed += 1;
    }
  }
  onProgress?.({ done: packages.length, total: packages.length });
  return { restored, failed, total: packages.length };
}
