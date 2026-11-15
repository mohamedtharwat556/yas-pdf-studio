import pdfjs, { configurePdfWorker, standardFontDataUrl, workerThreadSupported } from './pdfWorker';
import { acquirePage, releasePage } from './pdfPageLease.js';
import { DOC_ERROR, DocumentLoadError, classifyLoadFailure, classifyRenderFailure, toBytes } from './pdfErrors.js';

// The renderer and the exporter both speak the same error vocabulary, so the codes are named once in
// `pdfErrors.js` and handed on here; callers of the viewer keep importing them from this module.
export { DOC_ERROR, DocumentLoadError, classifyLoadFailure, classifyRenderFailure };
export { readSourceBytes } from './pdfErrors.js';

export function workerAvailable() {
  return workerThreadSupported();
}

export async function loadDocument({ source, password = null, onProgress = null, signal = null }) {
  configurePdfWorker();
  const data = await toBytes(source);

  const loadingTask = pdfjs.getDocument({
    data,
    password: password || undefined,
    standardFontDataUrl: standardFontDataUrl(),
    // Board WebViews may block eval; PDF.js falls back to a slower path instead of failing.
    isEvalSupported: false,
    useSystemFonts: false,
    disableAutoFetch: true,
    rangeChunkSize: 128 * 1024,
    verbosity: 0,
  });

  if (onProgress) loadingTask.onProgress = onProgress;
  if (signal) {
    if (signal.aborted) {
      await loadingTask.destroy();
      throw new DocumentLoadError(DOC_ERROR.CANCELLED, 'Document load cancelled.');
    }
    signal.addEventListener('abort', () => loadingTask.destroy(), { once: true });
  }

  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (error) {
    throw classifyLoadFailure(error);
  }

  return doc;
}

export async function readDocumentInfo(doc) {
  let info = {};
  let contentMetadata = null;
  try {
    const meta = await doc.getMetadata();
    info = meta?.info || {};
    contentMetadata = meta?.metadata || null;
  } catch {
    info = {};
  }
  const outline = await hasOutline(doc);
  return {
    numPages: doc.numPages,
    fingerprint: Array.isArray(doc.fingerprints) ? doc.fingerprints[0] || null : null,
    encrypted: Boolean(doc.isEncrypted ?? info.IsEncrypted),
    title: (info.Title || '').trim() || null,
    author: (info.Author || '').trim() || null,
    subject: (info.Subject || '').trim() || null,
    keywords: (info.Keywords || '').trim() || null,
    creator: (info.Creator || '').trim() || null,
    producer: (info.Producer || '').trim() || null,
    creationDate: info.CreationDate || null,
    modificationDate: info.ModDate || null,
    hasOutline: outline,
    metadataPresent: Boolean(contentMetadata),
  };
}

export async function hasOutline(doc) {
  try {
    const outline = await doc.getOutline();
    return Array.isArray(outline) && outline.length > 0;
  } catch {
    return false;
  }
}

// Page boxes are needed before layout can be measured; the loop yields so a 1000-page file
// never blocks the main thread for longer than one chunk.
export async function readPageMetrics(doc, { onPage = null, shouldStop = null, yieldEvery = 6 } = {}) {
  const count = doc.numPages;
  const metrics = new Array(count);
  let firstPage = null;
  try {
    firstPage = await acquirePage(doc, 1);
    metrics[0] = viewportMetric(firstPage);
    if (onPage) onPage(1, metrics[0]);
  } catch (error) {
    throw classifyLoadFailure(error);
  } finally {
    releasePage(doc, 1);
  }

  let sinceYield = 0;
  for (let pageNumber = 2; pageNumber <= count; pageNumber += 1) {
    if (shouldStop && shouldStop()) break;
    try {
      const page = await acquirePage(doc, pageNumber);
      metrics[pageNumber - 1] = viewportMetric(page);
      if (onPage) onPage(pageNumber, metrics[pageNumber - 1]);
      releasePage(doc, pageNumber);
    } catch {
      releasePage(doc, pageNumber);
      metrics[pageNumber - 1] = { ...metrics[0] };
    }
    sinceYield += 1;
    if (sinceYield >= Math.max(1, yieldEvery)) {
      sinceYield = 0;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return { metrics, fallback: metrics[0] };
}

export function viewportMetric(page) {
  const viewport = page.getViewport({ scale: 1 });
  return {
    width: round2(viewport.width),
    height: round2(viewport.height),
    rotation: ((page.rotate % 360) + 360) % 360,
    label: page.label || null,
  };
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

export async function closeDocument(doc) {
  if (!doc) return false;
  try {
    await doc.destroy();
    return true;
  } catch {
    return false;
  }
}

export function pdfEngineVersion() {
  configurePdfWorker();
  return pdfjs.version;
}

export default { loadDocument, readDocumentInfo, readPageMetrics, closeDocument };
