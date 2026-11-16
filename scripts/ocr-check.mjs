#!/usr/bin/env node
// Deterministic checks for the OCR engine: the boxes Tesseract reports, the text that is stored, and
// the way a recognised page joins the existing search. Run with `npm run check:ocr`.
//
// The recogniser itself needs a browser — WASM, a worker and a canvas — so it is proved separately by
// `scripts/browser-ocr-probe.mjs`. What is checked here is everything around it that can be wrong on
// its own: the TSV folding, the pixel-to-page mapping, the shape of the stored record, and the fact
// that a page with no text layer is answered from what a read run wrote down.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  OCR_CORE_PATH,
  OCR_DEFAULT_LANGUAGE,
  OCR_LANG_PATH,
  OCR_SHIPPED_LANGUAGES,
  OCR_WORKER_PATH,
  normalizeOcrLanguages,
  ocrWorkerOptions,
} from '../src/engines/ocr/ocrAssets.js';
import { TSV_LEVEL, linesFromTsv, ocrRecordFromResult, parseTsv } from '../src/engines/ocr/ocrLayout.js';
import { SEARCH_STATUS, matchesInPageText, prepareQuery, rectsForPart, searchDocument } from '../src/engines/pdf/pdfSearch.js';
import { DB_VERSION, STORES } from '../src/services/db/database.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

// --- the fixture ---------------------------------------------------------------------------------
// A page of 595 x 842 points, recognised from a bitmap twice that size, which is what a 300 dpi
// raster of A4 really is. Two lines of two words, plus rows a real TSV file always carries and rows a
// damaged one does, so the parser is asked to keep the first and drop the second.
const PAGE = { width: 595, height: 842 };
const SCALE = 2;
const IMAGE = { width: PAGE.width * SCALE, height: PAGE.height * SCALE };

function tsvRow({ level, block = 1, paragraph = 1, line = 1, word = 1, left, top, width, height, confidence = 90, text = '' }) {
  return [level, 1, block, paragraph, line, word, left, top, width, height, confidence, text].join('\t');
}

const WORDS = [
  { line: 1, word: 1, left: 200, top: 300, width: 60, height: 40, text: 'Hello' },
  { line: 1, word: 2, left: 270, top: 300, width: 50, height: 40, text: 'world' },
  { line: 2, word: 1, left: 200, top: 400, width: 70, height: 40, text: 'Second' },
  { line: 2, word: 2, left: 200, top: 600, width: 40, height: 40, text: 'noise', confidence: -1 },
];

const TSV = [
  tsvRow({ level: TSV_LEVEL.PAGE, left: 0, top: 0, width: IMAGE.width, height: IMAGE.height, confidence: -1 }),
  ...WORDS.map((word) => tsvRow({ ...word, level: TSV_LEVEL.WORD })),
  'this\trow\tis\tshort',
  '',
  '   ',
].join('\n');

// An image pixel maps to a page point by the inverse of the raster scale, which is exactly what a
// PDF.js viewport does. The viewport here is the raster's own, so a box measured in pixels and a box
// measured in page points are two readings of the same rectangle.
const viewport = {
  width: IMAGE.width,
  height: IMAGE.height,
  convertToPdfPoint: (x, y) => [x / SCALE, y / SCALE],
  convertToViewportPoint: (x, y) => [x * SCALE, y * SCALE],
};

// The same page with a quarter turn on it: the two axes swap, which is the case a two-corner
// conversion gets wrong and the reason the box is rebuilt from all four.
const rotatedViewport = {
  width: IMAGE.height,
  height: IMAGE.width,
  convertToPdfPoint: (x, y) => [y / SCALE, x / SCALE],
  convertToViewportPoint: (x, y) => [y * SCALE, x * SCALE],
};

// --- the vendored engine -------------------------------------------------------------------------

await check('every asset tesseract asks for is shipped beside the app', () => {
  const assets = [
    ['ocr/worker.min.js', 50_000],
    ['ocr/core/tesseract-core-lstm.wasm.js', 1_000_000],
    ['ocr/core/tesseract-core-simd-lstm.wasm.js', 1_000_000],
    ['ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js', 1_000_000],
    ['ocr/lang/eng.traineddata.gz', 500_000],
    ['ocr/lang/ara.traineddata.gz', 500_000],
  ];
  for (const [name, bytes] of assets) {
    const file = path.join(ROOT, 'public', name);
    assert.ok(fs.existsSync(file), `${name} is missing — run npm run vendor:ocr`);
    assert.ok(fs.statSync(file).size > bytes, `${name} is only ${fs.statSync(file).size} bytes`);
  }
});

await check('no loose .wasm is shipped: the cores embed their own module', () => {
  const core = path.join(ROOT, 'public/ocr/core');
  const loose = fs.readdirSync(core).filter((name) => name.endsWith('.wasm'));
  assert.deepEqual(loose, [], `found ${loose.join(', ')}`);
});

await check('the worker is pointed at the shipped files rather than a CDN', () => {
  const options = ocrWorkerOptions();
  assert.equal(options.workerPath, OCR_WORKER_PATH);
  assert.equal(options.corePath, OCR_CORE_PATH);
  assert.equal(options.langPath, OCR_LANG_PATH);
  for (const value of [options.workerPath, options.corePath, options.langPath]) {
    assert.ok(value.startsWith('/ocr/'), `${value} is not served from the app's own origin`);
  }
  assert.equal(options.cacheMethod, 'none', 'the ungzipped model must not be copied into IndexedDB');
  assert.equal(options.gzip, true, 'the shipped traineddata is gzipped');
});

await check('the language set is the pair that ships, with Arabic leading', () => {
  assert.deepEqual(OCR_SHIPPED_LANGUAGES, ['ara', 'eng']);
  assert.equal(OCR_DEFAULT_LANGUAGE, 'ara+eng');
  assert.equal(normalizeOcrLanguages(), 'ara+eng');
  assert.equal(normalizeOcrLanguages(''), 'ara+eng');
  assert.equal(normalizeOcrLanguages('eng'), 'eng');
  assert.equal(normalizeOcrLanguages(['ARA', ' eng ']), 'ara+eng');
  assert.equal(normalizeOcrLanguages('ara+eng'), 'ara+eng');
});

await check('the store has a home for the recognised text', () => {
  assert.equal(STORES.ocrText, 'ocrText');
  assert.ok(DB_VERSION >= 4, `DB_VERSION is ${DB_VERSION}`);
});

// --- reading the TSV -----------------------------------------------------------------------------

await check('TSV rows are read by column, and damaged rows are dropped rather than guessed at', () => {
  const rows = parseTsv(TSV);
  assert.equal(rows.length, WORDS.length, `read ${rows.length} rows`);
  assert.deepEqual(
    rows.map((row) => row.text),
    WORDS.map((word) => word.text),
  );
  assert.equal(rows[0].level, TSV_LEVEL.WORD);
  assert.equal(rows[1].left, 270);
  assert.equal(rows[2].line, 2);
  assert.equal(rows[3].confidence, -1);
  assert.deepEqual(parseTsv('not a tsv at all'), []);
  assert.deepEqual(parseTsv(null), []);
});

await check('words are folded back into their line, in reading order', () => {
  const lines = linesFromTsv(TSV, IMAGE.width, IMAGE.height);
  assert.equal(lines.length, 2, `folded into ${lines.length} lines`);
  assert.equal(lines[0].text, 'Hello world');
  assert.equal(lines[1].text, 'Second');
  assert.ok(lines[0].rect.y < lines[1].rect.y, 'the upper line is read first');
});

await check('a line is boxed as a fraction of the recognised bitmap', () => {
  const [first] = linesFromTsv(TSV, IMAGE.width, IMAGE.height);
  assert.ok(Math.abs(first.rect.x - 200 / IMAGE.width) < 1e-9, `x ${first.rect.x}`);
  assert.ok(Math.abs(first.rect.y - 300 / IMAGE.height) < 1e-9, `y ${first.rect.y}`);
  assert.ok(Math.abs(first.rect.width - 120 / IMAGE.width) < 1e-9, `width ${first.rect.width}`);
  assert.ok(Math.abs(first.rect.height - 40 / IMAGE.height) < 1e-9, `height ${first.rect.height}`);
});

await check('a word Tesseract rejected is not part of any line', () => {
  const lines = linesFromTsv(TSV, IMAGE.width, IMAGE.height);
  assert.equal(lines.length, 2, 'the negative-confidence word made no third line');
  assert.equal(
    lines.some((line) => line.text.includes('noise')),
    false,
  );
});

await check('an empty bitmap size cannot produce boxes', () => {
  assert.deepEqual(linesFromTsv(TSV, 0, 0), []);
});

// --- the boxes the highlighter uses --------------------------------------------------------------

await check('the box written in page space highlights exactly where the words were read', () => {
  const lines = linesFromTsv(TSV, IMAGE.width, IMAGE.height, { toUserSpace: viewport.convertToPdfPoint });
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.equal(line.parts.length, 1, 'each line is one run of text');
    const rect = rectsForPart(line.parts[0], viewport);
    assert.ok(Math.abs(rect.x - line.rect.x) < 1e-9, `x ${rect.x} vs ${line.rect.x}`);
    assert.ok(Math.abs(rect.y - line.rect.y) < 1e-9, `y ${rect.y} vs ${line.rect.y}`);
    assert.ok(Math.abs(rect.width - line.rect.width) < 1e-9, `width ${rect.width} vs ${line.rect.width}`);
    assert.ok(Math.abs(rect.height - line.rect.height) < 1e-9, `height ${rect.height} vs ${line.rect.height}`);
  }
});

await check('under a quarter turn the box is transposed, not lost', () => {
  const [line] = linesFromTsv(TSV, IMAGE.width, IMAGE.height, { toUserSpace: rotatedViewport.convertToPdfPoint });
  const rect = rectsForPart(line.parts[0], rotatedViewport);
  const expected = {
    x: 200 / rotatedViewport.width,
    y: 300 / rotatedViewport.height,
    width: 120 / rotatedViewport.width,
    height: 40 / rotatedViewport.height,
  };
  assert.ok(Math.abs(rect.x - expected.x) < 1e-9, `x ${rect.x} vs ${expected.x}`);
  assert.ok(Math.abs(rect.y - expected.y) < 1e-9, `y ${rect.y} vs ${expected.y}`);
  assert.ok(Math.abs(rect.width - expected.width) < 1e-9, `width ${rect.width} vs ${expected.width}`);
  assert.ok(Math.abs(rect.height - expected.height) < 1e-9, `height ${rect.height} vs ${expected.height}`);
});

await check('with no viewport the fractions are still reported, and no page-space box is invented', () => {
  const [line] = linesFromTsv(TSV, IMAGE.width, IMAGE.height);
  assert.equal(line.parts, undefined);
  assert.ok(line.rect.width > 0);
});

// --- the stored record ---------------------------------------------------------------------------

const record = ocrRecordFromResult(
  { text: 'Hello world\nSecond', tsv: TSV, confidence: 88.6 },
  { pageNumber: 3, pageId: 'page-3', documentId: 'doc-1', width: IMAGE.width, height: IMAGE.height, language: 'ara+eng', viewport },
);

await check('a finished read is stored as the page it belongs to', () => {
  assert.equal(record.pageNumber, 3);
  assert.equal(record.pageId, 'page-3');
  assert.equal(record.documentId, 'doc-1');
  assert.equal(record.language, 'ara+eng');
  assert.equal(record.confidence, 89);
  assert.equal(record.width, IMAGE.width);
  assert.equal(record.height, IMAGE.height);
  assert.ok(record.createdAt > 0);
});

await check('the stored record carries both the text and the boxes the search needs', () => {
  assert.equal(record.hasText, true);
  assert.equal(record.charCount, 'HelloworldSecond'.length);
  assert.equal(record.lines.length, 2);
  assert.ok(record.lines[0].parts.length > 0);
});

await check('a page that came back blank is stored as a page with no text', () => {
  const blank = ocrRecordFromResult({ text: '   ', tsv: '', confidence: 0 }, { pageNumber: 1, width: 10, height: 10 });
  assert.equal(blank.hasText, false);
  assert.equal(blank.charCount, 0);
  assert.deepEqual(blank.lines, []);
});

// --- joining the search --------------------------------------------------------------------------

await check('a word read off a page is found the same way a text-layer word is', () => {
  const found = matchesInPageText(record, prepareQuery('WORLD'));
  assert.equal(found.length, 1, `found ${found.length} matches`);
  assert.equal(found[0].pageNumber, 3);
  assert.equal(found[0].parts.length, 1);
});

await check('an Arabic query is normalised the same way on a recognised page', () => {
  // The shape a stored row is read back in: text plus the boxes, diacritics and all.
  const arabicText = 'الطَّاقَةُ';
  const arabic = {
    pageNumber: 1,
    text: arabicText,
    hasText: true,
    charCount: arabicText.length,
    lines: [
      {
        text: arabicText,
        rect: { x: 0, y: 0, width: 1, height: 0.1 },
        parts: [{ start: 0, end: arabicText.length }],
      },
    ],
  };
  const found = matchesInPageText(arabic, prepareQuery('الطاقه'));
  assert.equal(found.length, 1, 'the query matched without its diacritics');
});

function scannedDoc(numPages) {
  return {
    numPages,
    getPage: async () => ({
      getTextContent: async () => ({ items: [] }),
      getViewport: () => ({ width: PAGE.width, height: PAGE.height }),
      cleanup() {},
    }),
  };
}

await check('a document with no text layer still reports that it has none', async () => {
  const result = await searchDocument({ doc: scannedDoc(2), query: 'world' });
  assert.equal(result.status, SEARCH_STATUS.NO_TEXT_LAYER);
  assert.equal(result.matches.length, 0);
  assert.equal(result.pagesWithoutText, 2);
});

await check('the same document is searchable once its pages have been read', async () => {
  const pages = new Map([[2, { ...record, pageNumber: 2 }]]);
  const result = await searchDocument({ doc: scannedDoc(2), query: 'world', ocrPages: pages });
  assert.equal(result.status, SEARCH_STATUS.OK);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].pageNumber, 2);
  assert.equal(result.pagesWithText, 1);
  assert.equal(result.pagesWithoutText, 1);
});

await check('a page that does carry text is never answered from a stale read', async () => {
  const doc = {
    numPages: 1,
    getPage: async () => ({
      getTextContent: async () => ({
        items: [{ str: 'printed world', hasEOL: true, transform: [1, 0, 0, 1, 10, 10], width: 40, height: 10 }],
      }),
      getViewport: () => ({ width: PAGE.width, height: PAGE.height }),
      cleanup() {},
    }),
  };
  const stale = new Map([[1, { ...record, pageNumber: 1, text: 'something else', lines: [] }]]);
  const result = await searchDocument({ doc, query: 'world', ocrPages: stale });
  assert.equal(result.status, SEARCH_STATUS.OK);
  assert.equal(result.matches.length, 1);
  assert.ok(result.matches[0].snippet.includes('printed'), `snippet was "${result.matches[0].snippet}"`);
});

const failed = results.filter((result) => !result.ok);
for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.ok ? '' : `\n      ${result.message}`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} OCR checks passed`);
process.exitCode = failed.length ? 1 : 0;
