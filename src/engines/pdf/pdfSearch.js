import { acquirePage, releasePage } from './pdfPageLease.js';

export const SEARCH_STATUS = {
  OK: 'ok',
  NO_TEXT_LAYER: 'noTextLayer',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
};

const MAX_MATCHES_PER_QUERY = 500;
const CACHE_PAGE_LIMIT = 240;

function normalizeForSearch(value) {
  return String(value)
    .toLowerCase()
    // U+0640 tatweel is the kashida used to justify Arabic lines; it is not part of a word.
    .replace(/\u0640/g, '')
    .replace(/[ً-ٰ۟]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/[ىي]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[_\-/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// A page's text is stored as lines so a word split across two show-text items still matches.
function itemsToLines(items) {
  const lines = [];
  let current = { text: '', parts: [] };
  for (const item of items) {
    const raw = item.str ?? '';
    current.text += raw;
    if (raw) {
      current.parts.push({
        start: current.text.length - raw.length,
        end: current.text.length,
        transform: item.transform,
        width: item.width || 0,
        height: item.height || 0,
        raw,
      });
    }
    if (item.hasEOL) {
      if (current.text.trim()) lines.push(current);
      current = { text: '', parts: [] };
    }
  }
  if (current.text.trim()) lines.push(current);
  return lines;
}

export async function extractPageText(doc, pageNumber, { cache = null } = {}) {
  if (cache?.has(pageNumber)) return cache.get(pageNumber);
  try {
    const page = await acquirePage(doc, pageNumber);
    const content = await page.getTextContent();
    const items = Array.isArray(content?.items) ? content.items.filter((item) => typeof item.str === 'string') : [];
    const viewport = page.getViewport({ scale: 1 });
    const lines = itemsToLines(items);
    const record = {
      pageNumber,
      lines,
      charCount: items.reduce((total, item) => total + item.str.length, 0),
      width: viewport.width,
      height: viewport.height,
    };
    record.hasText = record.charCount > 0;
    if (cache) {
      cache.set(pageNumber, record);
      if (cache.size > CACHE_PAGE_LIMIT) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
    }
    return record;
  } finally {
    releasePage(doc, pageNumber);
  }
}

export function matchesInPageText(record, normalizedQuery) {
  const found = [];
  if (!record?.hasText || !normalizedQuery) return found;
  for (const line of record.lines) {
    const haystack = normalizeForSearch(line.text);
    let from = 0;
    for (;;) {
      const at = haystack.indexOf(normalizedQuery, from);
      if (at === -1) break;
      // Normalisation can drop diacritics, so map the hit back through the original line bounds.
      const startFraction = at / Math.max(1, haystack.length);
      const endFraction = (at + normalizedQuery.length) / Math.max(1, haystack.length);
      const startChar = Math.floor(startFraction * line.text.length);
      const endChar = Math.max(startChar + 1, Math.floor(endFraction * line.text.length));
      const parts = (line.parts || []).filter((part) => part.end > startChar && part.start < endChar);
      if (parts.length) {
        found.push({
          pageNumber: record.pageNumber,
          snippet: line.text.slice(Math.max(0, startChar - 40), endChar + 60).trim(),
          parts,
        });
      }
      from = at + Math.max(1, normalizedQuery.length);
      if (found.length >= MAX_MATCHES_PER_QUERY) return found;
    }
  }
  return found;
}

// Text item transforms are in PDF user space with a bottom-left origin. The four glyph corners are
// converted individually so the box stays correct on rotated pages, then normalised to 0..1 so the
// same rect works at any zoom level.
export function rectsForPart(part, viewport) {
  const transform = part.transform || [1, 0, 0, 1, 0, 0];
  const originX = transform[4] ?? 0;
  const originY = transform[5] ?? 0;
  const unit = Math.max(4, part.height || Math.abs(transform[3]) || 10);
  const run = Math.max(2, part.width || 0);
  const top = originY + unit * 0.8;
  const bottom = originY - unit * 0.28;
  const corners = [
    [originX, top],
    [originX + run, top],
    [originX, bottom],
    [originX + run, bottom],
  ].map(([x, y]) => viewport.convertToViewportPoint(x, y));

  const xs = corners.map((point) => point[0]);
  const ys = corners.map((point) => point[1]);
  const left = Math.min(...xs) / viewport.width;
  const right = Math.max(...xs) / viewport.width;
  const minY = Math.min(...ys) / viewport.height;
  const maxY = Math.max(...ys) / viewport.height;

  return {
    x: clamp01(left),
    y: clamp01(minY),
    width: clamp01(right - left),
    height: clamp01(maxY - minY),
  };
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

// The same boxes the search highlight uses, but in page points instead of fractions of the page: this is what
// the sheet actually has printed on it, and it is the only honest way to decide where to write an answer so
// that it lands beside the question rather than through it. A page with no text layer answers with nothing,
// which leaves the writer to the margins alone.
export async function printedBoxes(doc, pageNumber) {
  if (!doc) return [];
  let page = null;
  try {
    page = await acquirePage(doc, pageNumber);
    const content = await page.getTextContent();
    const viewport = page.getViewport({ scale: 1 });
    const boxes = [];
    for (const item of Array.isArray(content?.items) ? content.items : []) {
      if (!item || typeof item.str !== 'string' || !item.str.trim()) continue;
      const rect = rectsForPart(
        { transform: item.transform, width: item.width, height: item.height },
        viewport,
      );
      boxes.push({
        x: rect.x * viewport.width,
        y: rect.y * viewport.height,
        width: rect.width * viewport.width,
        height: rect.height * viewport.height,
      });
    }
    return boxes;
  } catch {
    return [];
  } finally {
    if (page) releasePage(doc, pageNumber);
  }
}

export function createSearchSession(doc) {
  const cache = new Map();
  let scannedPages = 0;
  const reset = () => {
    cache.clear();
    scannedPages = 0;
  };
  return {
    doc,
    cache,
    get size() {
      return cache.size;
    },
    get scanned() {
      return scannedPages;
    },
    reset,
  };
}

export async function searchDocument({
  doc,
  query,
  session = null,
  onProgress = null,
  shouldStop = null,
  pageRange = null,
  ocrPages = null,
}) {
  const cache = session?.cache || new Map();
  const normalizedQuery = normalizeForSearch(query);
  const numPages = doc.numPages;
  const startPage = pageRange?.from || 1;
  const endPage = Math.min(numPages, pageRange?.to || numPages);
  const matches = [];
  let pagesWithText = 0;
  let pagesWithoutText = 0;
  let scanned = 0;
  let failed = false;

  for (let pageNumber = startPage; pageNumber <= endPage; pageNumber += 1) {
    if (shouldStop?.()) {
      return { status: SEARCH_STATUS.CANCELLED, matches, pagesWithText, pagesWithoutText, scanned, truncated: false };
    }
    let record = null;
    try {
      record = await extractPageText(doc, pageNumber, { cache });
    } catch {
      failed = true;
    }
    // A page whose own file carries no text is asked what a past OCR run read from it. The stored
    // record is written in the same shape as a text layer — lines of text with their page-space boxes —
    // so one loop reads both sources and a hit on a scanned page highlights like any other.
    if (!record?.hasText && ocrPages) {
      const stored = ocrPages.get?.(pageNumber) || null;
      if (stored?.hasText) record = stored;
    }
    scanned += 1;
    if (record?.hasText) pagesWithText += 1;
    else pagesWithoutText += 1;
    if (record) matches.push(...matchesInPageText(record, normalizedQuery));
    if (onProgress) onProgress({ scanned, total: endPage - startPage + 1, found: matches.length, pageNumber });
    if (matches.length >= MAX_MATCHES_PER_QUERY) {
      return { status: SEARCH_STATUS.OK, matches, pagesWithText, pagesWithoutText, scanned, truncated: true };
    }
    if (pageNumber % 4 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const status = pagesWithText === 0 ? (failed ? SEARCH_STATUS.FAILED : SEARCH_STATUS.NO_TEXT_LAYER) : SEARCH_STATUS.OK;
  return { status, matches, pagesWithText, pagesWithoutText, scanned, truncated: false };
}

export function prepareQuery(query) {
  return normalizeForSearch(query);
}

export function groupMatchesByPage(matches) {
  const byPage = new Map();
  for (const match of matches) {
    const list = byPage.get(match.pageNumber);
    if (list) list.push(match);
    else byPage.set(match.pageNumber, [match]);
  }
  return byPage;
}
