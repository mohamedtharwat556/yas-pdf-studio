import { readDocumentBlob } from '../db/documents';

// A small picture of a document's first page for the home screen. It is made once, kept as a JPEG in
// localStorage, and made one document at a time so a big library never slows the board down.
const PREFIX = 'yas.thumb.';
let queue = Promise.resolve();

export function cachedThumb(id) {
  try {
    return localStorage.getItem(PREFIX + id) || null;
  } catch {
    return null;
  }
}

export function forgetThumb(id) {
  try {
    localStorage.removeItem(PREFIX + id);
  } catch {
    // nothing stored
  }
}

async function make(id) {
  const blob = await readDocumentBlob(id);
  if (!blob) return null;
  const { loadDocument, closeDocument } = await import('../../engines/pdf/pdfEngine.js');
  const { renderThumbnail } = await import('../../engines/pdf/pdfRenderer.js');
  const doc = await loadDocument({ source: blob });
  try {
    const canvas = document.createElement('canvas');
    await renderThumbnail({ doc, pageNumber: 1, canvas, targetWidth: 240, dpr: 1 });
    const url = canvas.toDataURL('image/jpeg', 0.7);
    try {
      localStorage.setItem(PREFIX + id, url);
    } catch {
      // storage full: the picture is still shown this time
    }
    return url;
  } finally {
    closeDocument(doc).catch?.(() => null);
  }
}

export function loadThumb(id) {
  const cached = cachedThumb(id);
  if (cached) return Promise.resolve(cached);
  const job = queue.then(() => make(id)).catch(() => null);
  queue = job;
  return job;
}
