import { addDocument } from '../db/documents';

export const PDF_ACCEPT = 'application/pdf, .pdf';
export const PDF_MAX_BYTES = 512 * 1024 * 1024;

export function looksLikePdf(file) {
  if (!file) return false;
  const byMime = (file.type || '').toLowerCase() === 'application/pdf';
  const byName = /\.pdf$/i.test(file.name || '');
  return byMime || byName;
}

export async function hasPdfMagicBytes(file) {
  const blob = file instanceof Blob ? file : null;
  if (!blob || blob.size < 5) return false;
  try {
    const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
    return String.fromCharCode(...head) === '%PDF-';
  } catch {
    return false;
  }
}

export function classifyImportFailure(error) {
  const code = error?.code || 'unknown';
  if (code === 'NOT_PDF') return 'notPdf';
  if (code === 'corrupted') return 'corrupt';
  if (code === 'unsupported') return 'unsupported';
  return 'storage';
}

// Only the file header is checked here; the structural parse happens in inspectPdfBlob so a
// truncated or non-PDF file never reaches the library.
export async function validatePdfFile(file) {
  if (!looksLikePdf(file)) {
    const error = new Error('not-pdf');
    error.code = 'NOT_PDF';
    throw error;
  }
  if (!(await hasPdfMagicBytes(file))) {
    const error = new Error('not-pdf');
    error.code = 'NOT_PDF';
    throw error;
  }
  if (Number.isFinite(file?.size) && file.size > PDF_MAX_BYTES) {
    const error = new Error('too-large');
    error.code = 'unsupported';
    throw error;
  }
  return file;
}

export async function storePdfFile(file) {
  await validatePdfFile(file);
  return addDocument(file);
}

export async function inspectPdfBlob(blob) {
  const { DOC_ERROR, closeDocument, loadDocument, readDocumentInfo } = await import('../../engines/pdf');
  let doc = null;
  try {
    doc = await loadDocument({ source: blob });
    const info = await readDocumentInfo(doc);
    return { ...info, requiresPassword: false };
  } catch (error) {
    const code = error?.code || DOC_ERROR.UNKNOWN;
    if (code === DOC_ERROR.PASSWORD_REQUIRED) {
      return { numPages: 0, encrypted: true, requiresPassword: true, title: null, producer: null, creator: null, fingerprint: null };
    }
    throw error;
  } finally {
    if (doc) await closeDocument(doc);
  }
}

export function metaFromInspection(info) {
  return {
    numPages: Number.isFinite(info?.numPages) ? info.numPages : null,
    fingerprint: info?.fingerprint || null,
    title: info?.title || null,
    author: info?.author || null,
    producer: info?.producer || null,
    creator: info?.creator || null,
    requiresPassword: Boolean(info?.requiresPassword || info?.encrypted),
  };
}

export function supportsFilePicker() {
  if (typeof document === 'undefined') return false;
  const input = document.createElement('input');
  input.type = 'file';
  return input.type === 'file';
}
