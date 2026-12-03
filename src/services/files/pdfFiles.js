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

// A blank board for a lesson with no sheet: a few wide white pages stored like any opened PDF, so the
// ink, the page strip, export and the recent list all work on it unchanged. Each tap makes a new one,
// named with the day and time so yesterday's board is easy to find again.
export async function createBlankBoard(label = 'Board', pages = 3) {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setProducer('YAS PDF Studio');
  doc.setCreator('YAS PDF Studio');
  for (let i = 0; i < pages; i += 1) doc.addPage([1600, 900]);
  const bytes = await doc.save();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `${label} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.pdf`;
  const file =
    typeof File === 'function'
      ? new File([bytes], name, { type: 'application/pdf', lastModified: now.getTime() })
      : Object.assign(new Blob([bytes], { type: 'application/pdf' }), { name });
  return storePdfFile(file);
}

// A photo of a worksheet, a scanned page or a picture from WhatsApp opens like a PDF: it becomes a one-page
// document the size of the picture, so the pen, the board and export all work on it the same way.
export const IMAGE_ACCEPT = 'image/png,image/jpeg,.png,.jpg,.jpeg';

export function looksLikeImage(file) {
  const type = String(file?.type || '').toLowerCase();
  return type === 'image/png' || type === 'image/jpeg' || /\.(png|jpe?g)$/i.test(file?.name || '');
}

export async function imageToPdfFile(file) {
  const { PDFDocument } = await import('pdf-lib');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  const doc = await PDFDocument.create();
  doc.setProducer('YAS PDF Studio');
  doc.setCreator('YAS PDF Studio');
  const image = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  // Very large photos are scaled so the longer side is 2000 points: sharp on a board, light to store.
  const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
  const width = image.width * scale;
  const height = image.height * scale;
  doc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  const out = await doc.save();
  const name = `${String(file.name || 'image').replace(/\.(png|jpe?g)$/i, '')}.pdf`;
  return typeof File === 'function'
    ? new File([out], name, { type: 'application/pdf', lastModified: Date.now() })
    : Object.assign(new Blob([out], { type: 'application/pdf' }), { name });
}
