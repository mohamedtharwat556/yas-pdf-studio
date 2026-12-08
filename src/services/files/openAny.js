import { findByFingerprint, updateDocumentMeta } from '../db/documents';
import {
  IMAGE_ACCEPT,
  PDF_ACCEPT,
  classifyImportFailure,
  imageToPdfFile,
  inspectPdfBlob,
  looksLikeImage,
  metaFromInspection,
  storePdfFile,
  validatePdfFile,
} from './pdfFiles';
import { LESSON_ACCEPT, classifyLessonFailure, importLessonPackage, looksLikeLessonPackage } from './lessonFiles';

// One "Open" button that takes whatever the teacher picks: a PDF, a picture or a saved lesson.
export const ANY_ACCEPT = [PDF_ACCEPT, IMAGE_ACCEPT, LESSON_ACCEPT].join(',');

// Returns the id of the document to open. Throws { kind } when the file cannot be opened.
export async function openPickedFile(picked) {
  if (looksLikeLessonPackage(picked)) {
    try {
      const opened = await importLessonPackage(picked);
      return opened.document.id;
    } catch (reason) {
      const error = new Error(reason?.message || 'lesson');
      error.kind = `lesson:${classifyLessonFailure(reason)}`;
      throw error;
    }
  }
  try {
    const file = looksLikeImage(picked) ? await imageToPdfFile(picked) : picked;
    await validatePdfFile(file);
    const inspection = await inspectPdfBlob(file);
    const existing = await findByFingerprint(inspection.fingerprint).catch(() => null);
    const record = existing || (await storePdfFile(file));
    await updateDocumentMeta(record.id, metaFromInspection(inspection)).catch(() => null);
    return record.id;
  } catch (reason) {
    const error = new Error(reason?.message || 'open');
    error.kind = classifyImportFailure(reason);
    throw error;
  }
}
