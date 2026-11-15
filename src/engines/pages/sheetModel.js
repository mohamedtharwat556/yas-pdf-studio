// Phase D — page arrangement.
//
// A sheet is one slot of the reading sequence. It does not hold the page: it points at one page of the
// original file (`source`, 1-based) and carries the extra rotation the reader asked for. The file itself
// is never rewritten, so the original stays byte-for-byte as it was imported and every operation here is
// reversible by simply keeping the previous list.
//
// Ink is stored against the source page, not against the slot, which is what makes a reorder free: page 7
// keeps its strokes when it moves to the top of the sequence. A duplicated sheet therefore shows the same
// page — and the same ink — twice; splitting a copy into a page of its own needs the file to be rebuilt,
// which is Phase F.
//
// A sheet may also hold a page no PDF in this document describes: a blank sheet the reader asked for, or
// a picture lifted in from outside. Those pages are not in the file, so they cannot be named by a page
// number; they are named by a number of their own, taken from a reserved range that no page of any file
// can reach, and they carry their own size because there is nothing to measure. Everything downstream —
// the stack, the rail, the ink — keeps talking about one number per page, so an added page is drawn,
// turned, moved, copied and written on by exactly the same machinery as a page of the file.

export const ROTATION_STEP = 90;

// Page numbers a file can actually have end long before this, so a sheet at or past this mark is a page
// the reader added. The gap also keeps an added page from ever colliding with a real one when a file is
// replaced by a longer one under the same record.
export const ADDED_PAGE_BASE = 1_000_000;

// The kinds a sheet can hold. A sheet with no kind is a page of the file, which is how every sequence
// stored before added pages existed reads back.
export const SHEET_KINDS = { file: 'file', blank: 'blank', image: 'image' };

export function sheetKind(sheet) {
  return sheet?.kind === SHEET_KINDS.blank || sheet?.kind === SHEET_KINDS.image ? sheet.kind : SHEET_KINDS.file;
}

export function isAddedPage(pageNumber) {
  return Number(pageNumber) >= ADDED_PAGE_BASE;
}

// A blank sheet is the size the reader asked for, in points, and carries nothing else.
export function blankSheet({ source, width, height, rotation = 0 } = {}) {
  const w = Number(width);
  const h = Number(height);
  if (!isAddedPage(source) || !(w > 0) || !(h > 0)) return null;
  return { source: Math.trunc(Number(source)), rotation: normalizeRotation(rotation), kind: SHEET_KINDS.blank, width: w, height: h };
}

// A picture page points at the stored image and keeps the size that image is read at, so the sheet is
// laid out and written on before the bytes have been fetched.
export function imageSheet({ source, assetId, width, height, rotation = 0 } = {}) {
  const w = Number(width);
  const h = Number(height);
  if (!isAddedPage(source) || typeof assetId !== 'string' || !assetId || !(w > 0) || !(h > 0)) return null;
  return { source: Math.trunc(Number(source)), rotation: normalizeRotation(rotation), kind: SHEET_KINDS.image, width: w, height: h, assetId };
}

export function insertSheetAt(sheets, index, sheet) {
  const list = Array.isArray(sheets) ? sheets.slice() : [];
  if (!sheet) return list;
  // No slot named is the end of the sequence, which is where a page is added when the reader is not
  // pointing at one. `null` counts as no slot: it would otherwise read as zero and land on the top.
  const named = index !== null && index !== undefined && Number.isFinite(Number(index));
  const at = named ? Math.trunc(Number(index)) : list.length;
  list.splice(Math.max(0, Math.min(at, list.length)), 0, sheet);
  return list;
}

// The size of one sheet in points, before any turn: a page of the file answers with what the file
// measured, an added page answers with what it was made at.
export function sheetMetric(sheet, sourceMetrics) {
  if (!sheet) return null;
  if (sheetKind(sheet) !== SHEET_KINDS.file) {
    return Number(sheet.width) > 0 && Number(sheet.height) > 0 ? { width: sheet.width, height: sheet.height } : null;
  }
  const measured = Array.isArray(sourceMetrics) ? sourceMetrics : [];
  return measured[sheet.source - 1] || null;
}

// One entry of the stored sequence, with nothing in it that the arrangement does not need. An unknown
// kind falls back to a page of the file, so a record written by a newer build never turns into a page
// that cannot be drawn.
export function storedSheet(sheet) {
  const source = Math.trunc(Number(sheet?.source));
  if (!Number.isFinite(source)) return null;
  const rotation = normalizeRotation(sheet?.rotation);
  const kind = sheetKind(sheet);
  if (kind === SHEET_KINDS.file) {
    return source >= 1 ? { source, rotation } : null;
  }
  const width = Number(sheet?.width);
  const height = Number(sheet?.height);
  if (!isAddedPage(source) || !(width > 0) || !(height > 0)) return null;
  if (kind === SHEET_KINDS.image) {
    const assetId = typeof sheet?.assetId === 'string' ? sheet.assetId : '';
    if (!assetId) return null;
    return { source, rotation, kind, width, height, assetId };
  }
  return { source, rotation, kind, width, height };
}

// Rotation is kept as one of four quarter turns. Anything else the reader (or an old record) hands over
// is rounded to the nearest quarter turn and wrapped, so a stored 450° is read back as 90°.
export function normalizeRotation(value) {
  const turns = Math.round((Number(value) || 0) / ROTATION_STEP);
  return (((turns % 4) + 4) % 4) * ROTATION_STEP;
}

function pageCount(numPages) {
  const count = Math.trunc(Number(numPages));
  return Number.isFinite(count) && count > 0 ? count : 0;
}

// The sequence a freshly imported file reads in: every page, once, the right way up.
export function defaultSheets(numPages) {
  const count = pageCount(numPages);
  return Array.from({ length: count }, (_, index) => ({ source: index + 1, rotation: 0 }));
}

// A stored sequence is read back against the file that is open now. A sheet pointing past the end of the
// file is dropped rather than clamped, because the only way that line can be reached is a file that was
// replaced under the same record, and clamping would silently print a page twice.
//
// An added page is kept as it was written: it never depended on the file, so a file that shrank cannot
// take it away. A line that is malformed in its own right — no size, no picture to point at — is dropped
// instead of being drawn as a hole in the sequence.
//
// An absent sequence means "this document was never arranged"; an empty one means "the reader removed
// every page", which is why the two are told apart here and not collapsed into one answer.
export function sanitizeSheets(raw, numPages) {
  if (!Array.isArray(raw)) return defaultSheets(numPages);
  const count = pageCount(numPages);
  const sheets = [];
  for (const entry of raw) {
    const source = Math.trunc(Number(entry?.source));
    if (!Number.isFinite(source)) continue;
    if (isAddedPage(source)) {
      const sheet = storedSheet(entry);
      if (sheet) sheets.push(sheet);
      continue;
    }
    if (source < 1 || source > count) continue;
    sheets.push({ source, rotation: normalizeRotation(entry?.rotation) });
  }
  return sheets;
}

export function sheetSource(sheets, index) {
  const sheet = Array.isArray(sheets) ? sheets[index] : null;
  return sheet ? sheet.source : null;
}

// The slot a page occupies, counted from one. A page that appears twice answers with its first slot, which
// is where search results and "go to page" jumps land.
export function slotForSource(sheets, source) {
  if (!Array.isArray(sheets)) return null;
  const at = sheets.findIndex((sheet) => sheet.source === Number(source));
  return at >= 0 ? at + 1 : null;
}

export function moveSheet(sheets, from, to) {
  const list = Array.isArray(sheets) ? sheets.slice() : [];
  const start = Math.trunc(Number(from));
  const end = Math.trunc(Number(to));
  if (!Number.isFinite(start) || !Number.isFinite(end)) return sheets;
  if (start < 0 || start >= list.length || end < 0 || end >= list.length) return sheets;
  if (start === end) return sheets;
  const [sheet] = list.splice(start, 1);
  list.splice(end, 0, sheet);
  return list;
}

// The last sheet is kept: a document with nothing to read has no page to draw on and no way back, and the
// reader who wants the file gone closes the document instead.
export function removeSheet(sheets, index) {
  const list = Array.isArray(sheets) ? sheets : [];
  const at = Math.trunc(Number(index));
  if (list.length <= 1 || !Number.isFinite(at) || at < 0 || at >= list.length) return sheets;
  return list.filter((_, position) => position !== at);
}

export function duplicateSheet(sheets, index) {
  const list = Array.isArray(sheets) ? sheets.slice() : [];
  const at = Math.trunc(Number(index));
  if (!Number.isFinite(at) || at < 0 || at >= list.length) return sheets;
  list.splice(at + 1, 0, { ...list[at] });
  return list;
}

export function rotateSheet(sheets, index, delta = ROTATION_STEP) {
  const at = Math.trunc(Number(index));
  if (!Array.isArray(sheets) || !Number.isFinite(at) || at < 0 || at >= sheets.length) return sheets;
  return sheets.map((sheet, position) =>
    position === at ? { ...sheet, rotation: normalizeRotation(sheet.rotation + delta) } : sheet
  );
}

export function sheetsArranged(sheets, numPages) {
  const list = Array.isArray(sheets) ? sheets : [];
  if (list.length !== pageCount(numPages)) return true;
  return list.some((sheet, position) => sheet.rotation !== 0 || sheet.source !== position + 1);
}

// One sheet's size on screen. A quarter turn stands the page on its side, so the sheet the stack lays out
// is as tall as the page is wide — the measurement itself is untouched, only its frame is turned.
export function rotateMetric(metric, rotation) {
  if (!metric || !Number.isFinite(metric.width) || !Number.isFinite(metric.height)) return null;
  const turns = normalizeRotation(rotation);
  const standing = turns === 90 || turns === 270;
  return {
    width: standing ? metric.height : metric.width,
    height: standing ? metric.width : metric.height,
    rotation: turns,
  };
}

// The stack is built from the sequence, so a sheet whose page has not been measured yet answers with a
// hole. The viewer stops laying out at the first hole, exactly as it does while a fresh file is measured.
// An added page is never a hole: it brought its own size with it.
export function layoutMetrics(sheets, sourceMetrics) {
  if (!Array.isArray(sheets)) return [];
  return sheets.map((sheet) => rotateMetric(sheetMetric(sheet, sourceMetrics), sheet.rotation));
}

// Ink is written in the page's own upright frame — the frame the exporter paints in — while a turned sheet
// is drawn turned. Positions that live outside the turned frame (the delete chip, the note editor, the
// notice bubble) come back through here so they stay under the finger that asked for them.
export function toVisualPoint(point, { width, height, rotation } = {}) {
  const x = Number(point?.x) || 0;
  const y = Number(point?.y) || 0;
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  switch (normalizeRotation(rotation)) {
    case 90:
      return { x: h - y, y: x };
    case 180:
      return { x: w - x, y: h - y };
    case 270:
      return { x: y, y: w - x };
    default:
      return { x, y };
  }
}

// The way back: a pointer arrives in the frame on screen and the stroke has to be written in the page's
// own frame, so every sample is carried through here before the gesture machinery ever sees it.
export function toSourcePoint(point, { width, height, rotation } = {}) {
  const x = Number(point?.x) || 0;
  const y = Number(point?.y) || 0;
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  switch (normalizeRotation(rotation)) {
    case 90:
      return { x: y, y: h - x };
    case 180:
      return { x: w - x, y: h - y };
    case 270:
      return { x: w - y, y: x };
    default:
      return { x, y };
  }
}

// The same turn written as an SVG transform, so a layer of ink can be painted upright and then laid on
// the turned sheet as one group instead of every stroke being rewritten.
export function rotationMatrix(rotation, width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  switch (normalizeRotation(rotation)) {
    case 90:
      return `matrix(0 1 -1 0 ${h} 0)`;
    case 180:
      return `matrix(-1 0 0 -1 ${w} ${h})`;
    case 270:
      return `matrix(0 -1 1 0 0 ${w})`;
    default:
      return 'matrix(1 0 0 1 0 0)';
  }
}

export default {
  ROTATION_STEP,
  ADDED_PAGE_BASE,
  SHEET_KINDS,
  normalizeRotation,
  sheetKind,
  isAddedPage,
  blankSheet,
  imageSheet,
  insertSheetAt,
  sheetMetric,
  storedSheet,
  defaultSheets,
  sanitizeSheets,
  sheetSource,
  slotForSource,
  moveSheet,
  removeSheet,
  duplicateSheet,
  rotateSheet,
  sheetsArranged,
  rotateMetric,
  layoutMetrics,
  toVisualPoint,
  toSourcePoint,
  rotationMatrix,
};
