// Turning Tesseract's output into the same shape the text-layer search already speaks.
//
// TSV is the one output that carries a box per word without lifting the whole recognition tree into
// memory. Its rows are one per page, block, paragraph, line and word; the level-5 rows are the words
// and are folded back into their line here, so a hit highlights the line that was read rather than a
// single word inside it.
//
// Two boxes are derived from each line. `rect` is a fraction of the recognised bitmap and is what a
// reader-less caller (the build check) can reason about. `parts` is the same box written in PDF user
// space, which is the shape the viewer already highlights a text-layer hit with — that is what makes
// a scanned page highlight correctly even when the reader has turned the sheet.

export const TSV_LEVEL = { PAGE: 1, BLOCK: 2, PARAGRAPH: 3, LINE: 4, WORD: 5 };

const COLUMNS = 12;

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

// A malformed row is dropped rather than repaired: the numbers are positional, so a short line means
// the file is not the TSV it claims to be and guessing at the missing cells would place boxes wrongly.
export function parseTsv(tsv) {
  const rows = [];
  if (typeof tsv !== 'string') return rows;
  for (const raw of tsv.split(/\r?\n/)) {
    if (!raw) continue;
    const cells = raw.split('\t');
    if (cells.length < COLUMNS) continue;
    const level = Number(cells[0]);
    if (!Number.isFinite(level) || level < TSV_LEVEL.BLOCK || level > TSV_LEVEL.WORD) continue;
    const left = Number(cells[6]);
    const top = Number(cells[7]);
    const width = Number(cells[8]);
    const height = Number(cells[9]);
    if (!(width > 0) || !(height > 0)) continue;
    rows.push({
      level,
      block: Number(cells[2]),
      paragraph: Number(cells[3]),
      line: Number(cells[4]),
      word: Number(cells[5]),
      left,
      top,
      width,
      height,
      confidence: Number(cells[10]),
      text: cells.slice(11).join('\t'),
    });
  }
  return rows;
}

// The four corners are converted and re-bounded rather than just two, because a viewport carrying a
// quarter turn maps a bitmap box onto a user-space box with the axes swapped.
function userSpaceBox(toUserSpace, left, top, right, bottom) {
  const corners = [
    toUserSpace(left, top),
    toUserSpace(right, top),
    toUserSpace(left, bottom),
    toUserSpace(right, bottom),
  ];
  if (corners.some((point) => !Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1]))) return null;
  const xs = corners.map((point) => point[0]);
  const ys = corners.map((point) => point[1]);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    bottom: Math.min(...ys),
    top: Math.max(...ys),
  };
}

// `rectsForPart` reads a text-layer run as a baseline plus an ascender and a descender, so the box is
// written back into that shape: the whole line becomes one run, and the two fractions it uses are
// inverted here so the box it reconstructs is exactly the one Tesseract drew.
function partFromBox(box, length) {
  const height = Math.max(1, box.top - box.bottom);
  const unit = height / 1.08;
  return {
    start: 0,
    end: Math.max(1, length),
    width: Math.max(1, box.right - box.left),
    height: unit,
    transform: [unit, 0, 0, unit, box.left, box.bottom + 0.28 * unit],
  };
}

// Line boxes are reported both as fractions of the recognised bitmap and, when a viewport is given, in
// the page's own coordinate system.
export function linesFromTsv(tsv, width, height, { toUserSpace = null } = {}) {
  const imageWidth = Number(width) > 0 ? Number(width) : 0;
  const imageHeight = Number(height) > 0 ? Number(height) : 0;
  const groups = new Map();
  if (!imageWidth || !imageHeight) return [];

  for (const row of parseTsv(tsv)) {
    if (row.level !== TSV_LEVEL.WORD) continue;
    // A negative confidence is Tesseract's marker for a box it decided was not a word at all.
    if (row.confidence < 0) continue;
    const text = String(row.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const key = `${row.block}:${row.paragraph}:${row.line}`;
    let group = groups.get(key);
    if (!group) {
      group = { words: [], minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, confidence: 0 };
      groups.set(key, group);
    }
    group.words.push(text);
    group.minX = Math.min(group.minX, row.left);
    group.minY = Math.min(group.minY, row.top);
    group.maxX = Math.max(group.maxX, row.left + row.width);
    group.maxY = Math.max(group.maxY, row.top + row.height);
    group.confidence += row.confidence;
  }

  const lines = [];
  for (const group of groups.values()) {
    const text = group.words.join(' ').trim();
    if (!text) continue;
    const line = {
      text,
      confidence: Math.round(group.confidence / group.words.length),
      rect: {
        x: clamp01(group.minX / imageWidth),
        y: clamp01(group.minY / imageHeight),
        width: clamp01((group.maxX - group.minX) / imageWidth),
        height: clamp01((group.maxY - group.minY) / imageHeight),
      },
    };
    if (toUserSpace) {
      const box = userSpaceBox(toUserSpace, group.minX, group.minY, group.maxX, group.maxY);
      if (box) line.parts = [partFromBox(box, text.length)];
    }
    lines.push(line);
  }
  // A Map keyed by a string does not promise reading order, so the lines are ordered by where they sit
  // on the sheet. Ties are broken left to right, which is the order a reader takes a table row in.
  lines.sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
  return lines;
}

export function ocrRecordFromResult(data, {
  pageNumber = null,
  pageId = null,
  documentId = null,
  width = 0,
  height = 0,
  language = null,
  viewport = null,
} = {}) {
  const toUserSpace = viewport && typeof viewport.convertToPdfPoint === 'function'
    ? (x, y) => viewport.convertToPdfPoint(x, y)
    : null;
  const lines = linesFromTsv(data?.tsv, width, height, { toUserSpace });
  const text = typeof data?.text === 'string' && data.text.trim() ? data.text : lines.map((line) => line.text).join('\n');
  const record = {
    pageNumber,
    documentId,
    language: language || null,
    text,
    lines,
    charCount: text.replace(/\s+/g, '').length,
    confidence: Number.isFinite(data?.confidence) ? Math.round(data.confidence) : null,
    width: Number(width) || 0,
    height: Number(height) || 0,
    createdAt: Date.now(),
  };
  if (pageId) record.pageId = pageId;
  // The text-layer search asks a page whether it has text before it looks for any; a scanned page
  // answers with what was recognised so the two sources are read by one loop.
  record.hasText = record.charCount > 0;
  return record;
}
