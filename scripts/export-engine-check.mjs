#!/usr/bin/env node
// Deterministic checks for the DOM-free parts of the Phase 04 export: the two coordinate systems, the
// language decision, the vector/raster text choice and the painting of every ink tool. Run with
// `npm run check:export`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { BlendMode, LineCapStyle, PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees } from 'pdf-lib';
import { displayToUser, normalizeRotation, pageFrame, pathMapper, createPageFrame, itemsByPage } from '../src/engines/export/pageSpace.js';
import { toRgb, paintShape } from '../src/engines/export/inkPaint.js';
import { exportMode, textLayout, paintText, angleLabelVector, TEXT_LINE_HEIGHT } from '../src/engines/export/textPaint.js';
import { angleInfo, isParallel, isPerpendicular, parallelThrough, perpendicularFromPoint } from '../src/engines/geometry/index.js';
import {
  countLetters,
  dominantLanguage,
  isRtlText,
  isWinAnsiText,
  normalizeLanguageTag,
  readSourceLanguage,
  textNeedsRaster,
} from '../src/engines/export/language.js';
import { exportFileName } from '../src/services/files/download.js';
import { createLessonPackage } from '../src/engines/export/lessonPackage.js';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

const pt = (x, y) => ({ x, y });
const plain = (width, height) => ({ originX: 0, originY: 0, rotation: 0, width, height });

// ---- the two coordinate systems ---------------------------------------------------------------------
check('a plain page maps the display top-left onto the user-space top-left', () => {
  const frame = plain(612, 792);
  assert.deepEqual(displayToUser(0, 0, frame), { x: 0, y: 792 });
  assert.deepEqual(displayToUser(612, 792, frame), { x: 612, y: 0 });
});

check('a MediaBox that does not start at zero shifts the ink with the page', () => {
  const frame = { originX: 20, originY: 200, rotation: 0, width: 612, height: 792 };
  assert.deepEqual(displayToUser(0, 0, frame), { x: 20, y: 992 });
});

check('rotation is read as a quarter turn in either notation', () => {
  assert.equal(normalizeRotation({ angle: 90, type: 'degrees' }), 90);
  assert.equal(normalizeRotation(270), 270);
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(45), 0);
  assert.equal(normalizeRotation(undefined), 0);
});

check('a rotated page reports the size the reader sees', () => {
  const page = { getMediaBox: () => ({ x: 0, y: 0, width: 612, height: 792 }), getRotation: () => ({ angle: 90 }) };
  const frame = pageFrame(page);
  assert.equal(frame.width, 792);
  assert.equal(frame.height, 612);
});

check('every rotated page maps its four corners without mirroring', () => {
  const media = { width: 612, height: 792 };
  const cases = [
    { rotation: 0, display: [[0, 0], [612, 0], [0, 792], [612, 792]], user: [[0, 792], [612, 792], [0, 0], [612, 0]] },
    { rotation: 90, display: [[0, 0], [792, 0], [0, 612], [792, 612]], user: [[0, 0], [0, 792], [612, 0], [612, 792]] },
    { rotation: 180, display: [[0, 0], [612, 0], [0, 792], [612, 792]], user: [[612, 0], [0, 0], [612, 792], [0, 792]] },
    { rotation: 270, display: [[0, 0], [792, 0], [0, 612], [792, 612]], user: [[612, 792], [612, 0], [0, 792], [0, 0]] },
  ];
  for (const testCase of cases) {
    const swapped = testCase.rotation === 90 || testCase.rotation === 270;
    const frame = {
      originX: 0,
      originY: 0,
      rotation: testCase.rotation,
      width: swapped ? media.height : media.width,
      height: swapped ? media.width : media.height,
    };
    testCase.display.forEach(([x, y], index) => {
      const point = displayToUser(x, y, frame);
      assert.deepEqual([point.x, point.y], testCase.user[index], `rotation ${testCase.rotation} corner ${index}`);
    });
  }
});

check('path emission lands SVG y-down coordinates in y-up user space', () => {
  const map = pathMapper(plain(612, 792));
  assert.deepEqual(map(100, 20), [100, -772]);
});

check('ink is grouped per page, in order, and junk is dropped', () => {
  const pages = itemsByPage([
    { tool: 'pen', pageNumber: 2, points: [pt(0, 0), pt(1, 1)] },
    { tool: 'pen', pageNumber: 1, points: [pt(0, 0), pt(1, 1)] },
    { tool: 'select', pageNumber: 1, points: [] },
    { tool: 'pen', pageNumber: 0, points: [pt(0, 0)] },
    null,
  ]);
  assert.deepEqual(Array.from(pages.keys()), [2, 1]);
  assert.equal(pages.get(1).length, 1);
});

// ---- painting each tool as a real path ----------------------------------------------------------------
const recorded = () => {
  const calls = [];
  return {
    calls,
    page: { drawSvgPath: (path, options) => calls.push({ path, options }), drawText: (text, options) => calls.push({ text, options }) },
  };
};
const identityFrame = { map: (x, y) => [x, -y], toUser: (x, y) => ({ x, y: -y }), rotation: 0 };

check('a pen stroke is stroked with round caps and full opacity', () => {
  const { page, calls } = recorded();
  paintShape(page, { tool: 'pen', color: '#e53935', width: 3, opacity: 1, points: [pt(10, 20), pt(30, 25), pt(50, 30)] }, identityFrame);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, 'M 10 -20 Q 30 -25 40 -27.5 L 50 -30');
  assert.equal(calls[0].options.borderWidth, 3);
  assert.equal(calls[0].options.borderOpacity, 1);
  assert.equal(calls[0].options.borderLineCap, LineCapStyle.Round);
  assert.equal(calls[0].options.blendMode, undefined);
});

check('the highlighter keeps its translucency and its multiply blend', () => {
  const { page, calls } = recorded();
  paintShape(page, { tool: 'highlighter', color: '#f9a825', width: 14, opacity: 0.4, points: [pt(0, 0), pt(100, 2)] }, identityFrame);
  assert.equal(calls[0].options.borderOpacity, 0.4);
  assert.equal(calls[0].options.blendMode, BlendMode.Multiply);
  assert.equal(calls[0].options.borderLineCap, LineCapStyle.Butt);
});

check('a rectangle closes its box and an ellipse is four curves', () => {
  const { page, calls } = recorded();
  paintShape(page, { tool: 'rectangle', width: 2, color: '#111111', points: [pt(10, 10), pt(60, 40)] }, identityFrame);
  paintShape(page, { tool: 'ellipse', width: 2, color: '#111111', points: [pt(0, 0), pt(100, 50)] }, identityFrame);
  assert.match(calls[0].path, /^M 10 -10 L 60 -10 L 60 -40 L 10 -40 Z$/);
  assert.equal((calls[1].path.match(/C/g) || []).length, 4);
  assert.match(calls[1].path, /Z$/);
});

check('an arrow paints its shaft and its head as one gesture', () => {
  const { page, calls } = recorded();
  paintShape(page, { tool: 'arrow', width: 4, color: '#e53935', points: [pt(0, 0), pt(80, 0)] }, identityFrame);
  assert.equal(calls[0].path, 'M 0 0 L 80 0 M 67.75 -5.9 L 80 0 L 67.75 5.9');
});

check('a regular polygon is closed sides, and a collapsed one paints nothing', () => {
  const { page, calls } = recorded();
  assert.equal(paintShape(page, { tool: 'polygon', width: 2, color: '#1a73e8', sides: 4, points: [pt(50, 50), pt(90, 50)] }, identityFrame), true);
  assert.equal(calls[0].path, 'M 90 -50 L 50 -90 L 10 -50 L 50 -10 Z');
  assert.equal(paintShape(page, { tool: 'polygon', width: 2, sides: 6, points: [pt(50, 50), pt(50, 50)] }, identityFrame), false);
  assert.equal(calls.length, 1, 'a shape with no radius has nothing to print');
});

check('an angle paints two arms and an arc of cubic curves', () => {
  const { page, calls } = recorded();
  const item = { tool: 'angle', width: 2, color: '#43a047', points: [pt(100, 100), pt(200, 100), pt(100, 20)] };
  assert.equal(paintShape(page, item, identityFrame), true);
  const path = calls[0].path;
  assert.equal((path.match(/M/g) || []).length, 3, 'two arms and one arc');
  assert.equal((path.match(/C/g) || []).length, 1, 'a quarter turn is one cubic');
  assert.ok(!/NaN|Infinity/.test(path));
  // A straight half-turn is longer than a Bézier may cover honestly, so it is chopped before the arcs are
  // written: two pieces of a quarter turn each, never one sweeping curve that bulges off the radius.
  const flat = { tool: 'angle', width: 2, points: [pt(0, 0), pt(100, 0), pt(-100, 0.5)] };
  paintShape(page, flat, identityFrame);
  assert.equal((calls[1].path.match(/C/g) || []).length, 2, 'a near half turn is two cubics');
});

check('the measured degree is written as selectable text at its own size', () => {
  const { page, calls } = recorded();
  const font = { widthOfTextAtSize: (text, size) => text.length * size * 0.55 };
  const item = { tool: 'angle', color: '#43a047', opacity: 1, points: [pt(100, 100), pt(200, 100), pt(100, 20)] };
  const info = angleInfo(item);
  assert.equal(angleLabelVector(page, item, identityFrame, font), 1);
  assert.equal(calls[0].text, '90°');
  assert.match(calls[0].text, /^([0-9]+)°$/, 'a degree is inside the standard fonts’ repertoire');
  assert.equal(calls[0].options.size, info.fontSize);
  // Middle anchoring on screen, left anchoring in a PDF: the width is measured and pulled back by half.
  assert.deepEqual(
    { x: calls[0].options.x, y: calls[0].options.y },
    { x: info.baseline.x - (calls[0].text.length * info.fontSize * 0.55) / 2, y: -info.baseline.y }
  );
  assert.equal(angleLabelVector(page, { tool: 'angle', points: [pt(0, 0), pt(1, 1)] }, identityFrame, font), 0);
});

check('a degenerate shape paints nothing instead of a dot', () => {
  const { page, calls } = recorded();
  assert.equal(paintShape(page, { tool: 'rectangle', width: 2, points: [pt(5, 5), pt(5, 5)] }, identityFrame), false);
  assert.equal(paintShape(page, { tool: 'pen', width: 2, points: [] }, identityFrame), false);
  assert.equal(calls.length, 0);
});

check('colours are read as 0..1 triples and bad values fall back to black', () => {
  const red = toRgb('#e53935');
  assert.equal(red.red.toFixed(3), '0.898');
  assert.equal(toRgb('nonsense').red, 0);
  assert.equal(toRgb('#ffffff').blue.toFixed(2), '1.00');
});

// ---- the language decision ----------------------------------------------------------------------------
check('letters are counted by script, not by presence', () => {
  assert.deepEqual(countLetters('مرحبا hello'), { arabic: 5, latin: 5 });
  assert.deepEqual(countLetters('123 · ٤٥٦'), { arabic: 0, latin: 0 });
});

check('only the standard fonts’ repertoire is vector text', () => {
  assert.equal(isWinAnsiText('Grade 6 — worksheet'), false); // an em dash is outside WinAnsi
  assert.equal(isWinAnsiText('Café naïve'), true);
  assert.equal(isWinAnsiText('مرحبا'), false);
  assert.equal(isRtlText('مرحبا'), true);
  assert.equal(isRtlText('hello'), false);
});

check('a note is split as one mode, never half-shaped and half-encoded', () => {
  assert.equal(textNeedsRaster({ text: 'Salam\nمرحبا' }), true);
  assert.equal(textNeedsRaster({ text: 'Salam\nAhlan' }), false);
  assert.equal(exportMode({ tool: 'text', text: 'مرحبا' }), 'raster');
  assert.equal(exportMode({ tool: 'text', text: 'hello' }), 'vector');
});

check('an unlabelled file is called Arabic when the teacher wrote in Arabic', () => {
  assert.equal(dominantLanguage({ name: 'scan_001.pdf', texts: ['أهلاً وسهلاً بالصف السادس'] }), 'ar-EG');
  assert.equal(dominantLanguage({ name: 'Worksheet.pdf', texts: ['Answer question 4'] }), 'en-US');
  assert.equal(dominantLanguage({ name: '', texts: [], fallback: 'ar-EG' }), 'ar-EG');
});

check('a Latin filename cannot outvote the teacher’s own Arabic ink', () => {
  assert.equal(dominantLanguage({ name: 'Unit3-Worksheet.pdf', texts: ['مرحبا بالصف السادس'], fallback: 'en-US' }), 'ar-EG');
  assert.equal(dominantLanguage({ name: 'ورقة-الصف.pdf', texts: ['Answer question 4'], fallback: 'ar-EG' }), 'en-US');
  assert.equal(dominantLanguage({ name: 'Worksheet.pdf', texts: [], fallback: 'ar-EG' }), 'en-US');
});

check('language tags are completed the way a reader expects them', () => {
  assert.equal(normalizeLanguageTag('ar'), 'ar-EG');
  assert.equal(normalizeLanguageTag('en'), 'en-US');
  assert.equal(normalizeLanguageTag('fr-FR'), 'fr-FR');
  assert.equal(normalizeLanguageTag(''), '');
});

check('a note keeps the layout the screen used', () => {
  const layout = textLayout({ text: 'a\nb\nc', fontSize: 20 });
  assert.equal(layout.lines.length, 3);
  assert.equal(layout.lineHeight, 25);
  assert.equal(layout.baselineOffset, 16);
  assert.equal(layout.height, 20 * 3 * TEXT_LINE_HEIGHT);
});

// ---- a real file, written and read back ---------------------------------------------------------------
// Saved content streams are Flate-compressed and strings are hex-encoded, so a word cannot be found by
// searching the bytes: the stream has to be inflated and the string decoded before it can be asserted.
function pageContent(doc, index) {
  const entry = doc.getPage(index).node.Contents();
  const refs = entry instanceof PDFArray ? entry.asArray() : entry ? [entry] : [];
  const chunks = [];
  for (const refOrStream of refs) {
    const stream = refOrStream instanceof PDFRawStream ? refOrStream : doc.context.lookup(refOrStream);
    if (!stream) continue;
    const raw = Buffer.from(stream.getContents());
    const isCompressed = stream.dict.lookup(PDFName.of('Filter'));
    try {
      chunks.push(isCompressed ? zlib.inflateSync(raw) : raw);
    } catch {
      chunks.push(raw);
    }
  }
  return Buffer.concat(chunks).toString('latin1');
}

function shownText(content) {
  const parts = [];
  for (const match of content.matchAll(/<([0-9A-Fa-f\s]+)>\s*Tj/g)) {
    parts.push(Buffer.from(match[1].replace(/\s+/g, ''), 'hex').toString('latin1'));
  }
  for (const match of content.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)) {
    parts.push(match[1].replace(/\\([()\\])/g, '$1'));
  }
  return parts.join('\n');
}

// Every `m` operand is one path start; drawSvgPath wraps them in scale(1,-1), so the landed point is the
// operand with its y flipped back.
function pathStarts(content) {
  return [...content.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)\s+m\b/g)].map((match) => [Number(match[1]), -Number(match[2])]);
}

// A 1×1 transparent PNG: the raster path only needs a decodable image here, since the shaping itself is
// the browser's job and is verified in the real export run instead.
const TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

await checkAsync('a rotated page carries the ink to the corner the reader saw', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.setMediaBox(0, 200, 612, 792);
  page.setRotation(degrees(90));
  const frame = createPageFrame(page);
  assert.equal(frame.width, 792);
  assert.equal(frame.height, 612);
  paintShape(page, { tool: 'pen', color: '#111111', width: 3, opacity: 1, points: [pt(0, 0), pt(40, 0)] }, frame);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const painted = await paintText(page, { tool: 'text', text: 'Q1', x: 10, y: 20, fontSize: 18, color: '#111111', opacity: 1 }, frame, { font });
  assert.equal(painted.mode, 'vector');
  doc.setLanguage('ar-EG');
  const bytes = await doc.save({ useObjectStreams: true });
  const content = pageContent(await PDFDocument.load(bytes), 0);
  assert.ok(!/NaN|Infinity/.test(content), 'no coordinate may be NaN or infinite');
  const landed = frame.toUser(0, 0);
  assert.deepEqual(pathStarts(content)[0], [landed.x, landed.y], 'the stroke lands on the sheet the reader saw');
  const reloaded = await PDFDocument.load(bytes);
  assert.equal(readSourceLanguage(reloaded), 'ar-EG');
  assert.equal(reloaded.getPageCount(), 1);
});

await checkAsync('vector text is written into the content stream, not a picture', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const frame = createPageFrame(page);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const painted = await paintText(page, { tool: 'text', text: 'Bonjour\ncafé', x: 20, y: 30, fontSize: 16, color: '#111111', opacity: 1 }, frame, { font });
  assert.equal(painted.mode, 'vector');
  assert.equal(painted.lines, 2);
  const content = pageContent(await PDFDocument.load(await doc.save()), 0);
  const text = shownText(content);
  assert.equal(text, 'Bonjour\ncafé', 'the Latin note is real text in the file');
  assert.ok(!/\S\s+Do\b/.test(content), 'a vector note must not become a picture');
});

await checkAsync('an Arabic note is rasterised instead of being encoded as boxes', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const frame = createPageFrame(page);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const painted = await paintText(
    page,
    { tool: 'text', text: 'مرحبا', x: 20, y: 30, fontSize: 16, color: '#111111', opacity: 1 },
    frame,
    {
      pdfDoc: doc,
      font,
      rasterize: async () => ({ dataUrl: TRANSPARENT_PNG, widthUnits: 60, heightUnits: 30, scale: 2 }),
    }
  );
  assert.equal(painted.mode, 'raster');
  assert.equal(painted.lines, 1);
  const content = pageContent(await PDFDocument.load(await doc.save()), 0);
  assert.match(content, /\S\s+Do\b/, 'the shaped note reaches the file as an image');
  assert.ok(!shownText(content).includes('مرحبا'), 'Arabic is never written through a WinAnsi font');
});

await checkAsync('the exporter writes a real file that keeps the pages and asks for its own identity', async () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'test-files/test-20p.pdf'));
  const { exportAnnotatedPdf } = await import('../src/engines/export/pdfExporter.js');
  const result = await exportAnnotatedPdf({
    source,
    items: [{ id: 'note-1', tool: 'text', pageNumber: 1, x: 40, y: 60, fontSize: 18, text: 'Answer question 4', color: '#111111', opacity: 1 }],
    documentName: 'test-20p.pdf',
    fallbackLanguage: 'en-US',
  });
  const written = await PDFDocument.load(result.bytes);
  const original = await PDFDocument.load(source);
  assert.equal(written.getPageCount(), original.getPageCount());
  assert.equal(result.stats.vectorLines, 1);
  assert.equal(result.language, 'en-US');
  assert.notEqual(String(written.context.trailerInfo.ID), String(original.context.trailerInfo.ID), 'a marked copy must not re-import as the clean original');
  const firstPage = shownText(pageContent(written, 0));
  assert.ok(firstPage.includes('Answer question 4'), 'the note reaches the file as real text');
  assert.ok(firstPage.includes('YAS Test - Page 1'), 'the worksheet’s own words survive the flatten');
  assert.equal(readSourceLanguage(written), 'en-US', 'the file declares the language it is written in');
});

await checkAsync('geometry ink reaches the file as vectors that keep their construction', async () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'test-files/test-20p.pdf'));
  const { exportAnnotatedPdf } = await import('../src/engines/export/pdfExporter.js');
  const base = { a: pt(60, 700), b: pt(420, 700) };
  const parallel = parallelThrough(base, pt(200, 500));
  const drop = perpendicularFromPoint(base, pt(300, 400));
  const angle = { id: 'angle-1', tool: 'angle', pageNumber: 1, color: '#43a047', width: 2, opacity: 1, points: [pt(100, 200), pt(300, 200), pt(100, 60)] };
  const result = await exportAnnotatedPdf({
    source,
    items: [
      { id: 'line-1', tool: 'line', pageNumber: 1, color: '#111111', width: 2, opacity: 1, points: [base.a, base.b] },
      { id: 'line-2', tool: 'line', pageNumber: 1, color: '#1a73e8', width: 2, opacity: 1, points: [parallel.a, parallel.b] },
      { id: 'line-3', tool: 'line', pageNumber: 1, color: '#e53935', width: 2, opacity: 1, points: [drop.a, drop.b] },
      { id: 'poly-1', tool: 'polygon', pageNumber: 1, color: '#1a73e8', width: 2, opacity: 1, sides: 5, points: [pt(450, 300), pt(500, 300)] },
      angle,
    ],
    documentName: 'test-20p.pdf',
    fallbackLanguage: 'en-US',
  });
  assert.deepEqual(result.stats.warnings, [], 'geometry ink must not be reported as undrawable');
  assert.equal(result.stats.shapes, 5);
  assert.equal(result.stats.vectorLines, 1, 'the degree number is one line of real text');
  const written = await PDFDocument.load(result.bytes);
  const content = pageContent(written, 0);
  assert.ok(!/NaN|Infinity/.test(content), 'no coordinate may be NaN or infinite');
  assert.ok(shownText(content).includes('90°'), 'the measured angle is selectable text in the file');
  assert.ok(!/\S\s+Do\b/.test(content), 'a construction is never flattened into a picture');
  // The point of a construction is that the printed page still obeys it, so the segments are read back
  // through the page’s own mapping and tested there rather than on the screen.
  const frame = createPageFrame(written.getPage(0));
  const mapped = (segment) => ({ a: frame.toUser(segment.a.x, segment.a.y), b: frame.toUser(segment.b.x, segment.b.y) });
  assert.ok(isParallel(mapped(base), mapped(parallel)), 'the parallel leaves the file parallel');
  assert.ok(isPerpendicular(mapped(base), mapped(drop)), 'the perpendicular leaves the file perpendicular');
});

await checkAsync('a protected file is refused before any copy is written', async () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'test-files/test-encrypted.pdf'));
  const { exportAnnotatedPdf } = await import('../src/engines/export/pdfExporter.js');
  let refusal = null;
  let result = null;
  try {
    result = await exportAnnotatedPdf({ source, items: [], documentName: 'test-encrypted.pdf', fallbackLanguage: 'en-US' });
  } catch (error) {
    refusal = error;
  }
  assert.equal(result, null, 'a still-encrypted copy must never reach the teacher as a saved file');
  assert.equal(refusal?.code, 'passwordRequired', 'the workspace turns exactly this code into the sentence about a protected file');
  assert.equal(refusal?.stage, 'load');
});

check('the saved name keeps the original and drops characters a filesystem refuses', () => {
  assert.equal(exportFileName('Unit 3/Lesson:pdf.pdf', 'annotated'), 'Unit 3 Lesson pdf (annotated).pdf');
  assert.equal(exportFileName('ورقة', 'مُعلَّم عليه'), 'ورقة (مُعلَّم عليه).pdf');
  assert.equal(exportFileName('Unit 3.pdf', 'annotated', 'zip'), 'Unit 3 (annotated).zip');
  assert.equal(exportFileName('Unit 3.pdf', '', 'pdf'), 'Unit 3.pdf');
});

// ---- the lesson package -----------------------------------------------------------------------------
// A ZIP is only worth writing if a reader that knows nothing about this app can walk it, so the archive is
// parsed here from the bytes alone and every entry is re-checked against node's own CRC implementation.
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  assert.ok(end >= 0, 'the archive must end with an end-of-central-directory record');
  const count = view.getUint16(end + 10, true);
  assert.equal(count, view.getUint16(end + 8, true), 'the two entry counts must agree');
  const entries = [];
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < count; i += 1) {
    assert.equal(view.getUint32(at, true), 0x02014b50, 'a central directory entry must start with its signature');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = view.getUint32(at + 42, true);
    assert.equal(view.getUint32(local, true), 0x04034b50, 'a local header must start with its signature');
    assert.equal(view.getUint32(local + 22, true), size, 'the two sizes must agree for a stored entry');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    entries.push({ name, flags, method, size, crc, data: bytes.subarray(start, start + size) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  assert.equal(at, end, 'the central directory must run straight into the end-of-central-directory record');
  return entries;
}

await checkAsync('a lesson package is one ZIP holding the document, the ink and a manifest', async () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'test-files/test-20p.pdf'));
  const ink = [
    { id: 'a', tool: 'text', pageNumber: 1, text: 'first answer', x: 10, y: 20 },
    { id: 'b', tool: 'pen', pageNumber: 3, points: [pt(1, 1), pt(2, 2)] },
    { id: 'c', tool: 'pen', pageNumber: 3, points: [pt(3, 3), pt(4, 4)] },
    { id: 'd', tool: 'pen', pageNumber: 2, points: [] },
  ];
  const pkg = await createLessonPackage({
    pdfBlob: new Blob([source], { type: 'application/pdf' }),
    pdfName: 'Algebra.pdf',
    ink,
    metadata: { pageCount: 20, language: 'ar-EG' },
  });
  assert.equal(pkg.blob.type, 'application/zip');
  const entries = readZip(new Uint8Array(await pkg.blob.arrayBuffer()));
  assert.deepEqual(entries.map((entry) => entry.name), ['metadata.json', 'ink.json', 'Algebra.pdf']);
  for (const entry of entries) {
    assert.equal(entry.method, 0, 'a stored entry needs no decompressor to be read');
    assert.equal(zlib.crc32(entry.data), entry.crc, `${entry.name} must pass the reader's own CRC check`);
  }
  assert.deepEqual(Buffer.from(entries[2].data), source, 'the document inside is the bytes the teacher started from');
  const manifest = JSON.parse(Buffer.from(entries[0].data).toString('utf8'));
  assert.equal(manifest.format, 'yas-lesson-package');
  assert.equal(manifest.document.name, 'Algebra.pdf');
  assert.equal(manifest.document.pages, 20);
  assert.equal(manifest.document.language, 'ar-EG');
  assert.equal(manifest.ink.items, 4);
  assert.equal(manifest.ink.pages, 3, 'pages 1, 2 and 3 carry ink');
  const inkFile = JSON.parse(Buffer.from(entries[1].data).toString('utf8'));
  assert.deepEqual(inkFile.pages, [1, 2, 3], 'the pages are listed once and in order');
  assert.equal(inkFile.items.length, 4, 'the ink travels whole rather than as a summary');
  assert.equal(inkFile.items[0].text, 'first answer', 'an item keeps the fields the studio will need again');
});

await checkAsync('a document named in Arabic keeps its name inside the archive', async () => {
  const pkg = await createLessonPackage({
    pdfBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }),
    pdfName: 'ورقة عمل.pdf',
    ink: [],
    metadata: {},
  });
  const [metadata, ink, document] = readZip(new Uint8Array(await pkg.blob.arrayBuffer()));
  assert.equal(document.name, 'ورقة عمل.pdf');
  assert.equal(document.flags & 0x0800, 0x0800, 'a non-ASCII name must be flagged as UTF-8');
  assert.equal(document.size, 3);
  assert.equal(JSON.parse(Buffer.from(metadata.data).toString('utf8')).ink.pages, 0, 'a lesson with no ink still has a manifest');
  assert.deepEqual(JSON.parse(Buffer.from(ink.data).toString('utf8')).items, []);
});

await checkAsync('a package without a document is refused rather than written empty', async () => {
  assert.equal(await createLessonPackage({ pdfName: 'x.pdf', ink: [] }), null);
  assert.equal(await createLessonPackage({ pdfBlob: new Blob([]), ink: [] }), null);
});

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} export checks passed`);
process.exitCode = failed.length ? 1 : 0;
