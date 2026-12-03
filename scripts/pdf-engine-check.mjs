#!/usr/bin/env node
// Deterministic checks for the DOM-free parts of the PDF engine: navigation math and search
// normalisation. Run with `npm run check:pdf`.
import assert from 'node:assert/strict';
import {
  ZOOM_MAX,
  ZOOM_MIN,
  buildLayout,
  clampPage,
  clampZoom,
  dominantPage,
  fitScale,
  movePage,
  pageAtOffset,
  parsePageInput,
  scrollForAnchor,
  scrollForPage,
  stepZoom,
  visibleRange,
  zoomPercent,
} from '../src/engines/pdf/pdfNavigation.js';
import { prepareQuery, matchesInPageText } from '../src/engines/pdf/pdfSearch.js';
import { acquirePage, releasePage } from '../src/engines/pdf/pdfPageLease.js';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

const a4 = { width: 595.28, height: 841.89, rotation: 0, label: null };
const metrics20 = Array.from({ length: 20 }, () => a4);
const layout = buildLayout({ metrics: metrics20, scale: 1 });

check('layout stacks every page with a gap and reports a total', () => {
  assert.equal(layout.heights.length, 20);
  assert.equal(layout.offsets.length, 20);
  assert.equal(layout.offsets[0], 0);
  assert.ok(Math.abs(layout.offsets[1] - 855.89) < 0.01, `second page offset ${layout.offsets[1]}`);
  assert.ok(Math.abs(layout.total - (20 * 841.89 + 19 * 14)) < 0.01, `total ${layout.total}`);
});

check('pageAtOffset resolves the page under a scroll offset', () => {
  assert.equal(pageAtOffset(layout, 0), 1);
  assert.equal(pageAtOffset(layout, 100), 1);
  assert.equal(pageAtOffset(layout, 860), 2);
  assert.equal(pageAtOffset(layout, layout.total), 20);
});

check('scrollForPage lands on the page top, not one gap above it', () => {
  for (let page = 1; page <= 20; page += 1) {
    const top = scrollForPage(layout, page);
    assert.equal(pageAtOffset(layout, top + 8), page, `page ${page} scrolled to ${top}`);
    assert.ok(top >= 0);
  }
});

check('scrollForPage centres a short page inside a tall viewport', () => {
  const top = scrollForPage(layout, 5, { center: true, viewportHeight: 1600 });
  const pageTop = layout.offsets[4];
  assert.ok(top <= pageTop, `centred ${top} should sit above page top ${pageTop}`);
  assert.equal(dominantPage(layout, top, 1600), 5);
});

check('dominantPage follows the visible majority, including the clamped last page', () => {
  assert.equal(dominantPage(layout, 0, 600), 1);
  assert.equal(dominantPage(layout, 855.89, 600), 2);
  // Halfway across a boundary the taller share wins.
  assert.equal(dominantPage(layout, 500, 600), 1);
  assert.equal(dominantPage(layout, 500, 900), 2);
  // The browser clamps the last page, so its top can never reach the viewport top.
  const clamped = layout.total - 600;
  assert.equal(dominantPage(layout, clamped, 600), 20);
});

check('visibleRange mounts the viewport plus a bounded overscan only', () => {
  const range = visibleRange(layout, 0, 600, 2);
  assert.equal(range.start, 1);
  assert.equal(range.end, 3);
  const middle = visibleRange(layout, layout.offsets[9] + 100, 600, 2);
  assert.ok(middle.end - middle.start < 6, `mounted ${middle.end - middle.start + 1} pages`);
  assert.ok(middle.start >= 8 && middle.end <= 14, `${middle.start}..${middle.end}`);
  const last = visibleRange(layout, layout.total - 600, 600, 2);
  assert.equal(last.end, 20);
  assert.ok(last.start > 1, 'must not mount the whole document at the end');
});

check('zoom steps move one level at a time in both directions', () => {
  assert.equal(stepZoom(1, 1), 1.25);
  assert.equal(stepZoom(1.25, -1), 1);
  assert.equal(stepZoom(1, -1), 0.75);
  assert.equal(stepZoom(0.75, -1), 0.5);
  assert.equal(stepZoom(0.5, -1), 0.4, `below the step ladder it nudges by 0.1, got ${stepZoom(0.5, -1)}`);
  assert.equal(stepZoom(3, 1), 4);
  assert.equal(stepZoom(6, 1), 6, 'clamped at the ceiling');
  assert.equal(stepZoom(ZOOM_MIN, -1), ZOOM_MIN, 'clamped at the floor');
  let down = 1;
  for (let i = 0; i < 40; i += 1) down = stepZoom(down, -1);
  assert.equal(down, ZOOM_MIN);
});

check('fit scales respect the container and the clamp', () => {
  const width = fitScale({ mode: 'width', pageWidth: 595.28, pageHeight: 841.89, containerWidth: 1247, containerHeight: 647 });
  assert.ok(width > 2 && width < 2.2, `fit width ${width}`);
  assert.ok(fitScale({ mode: 'width', pageWidth: 595.28, pageHeight: 841.89, containerWidth: 32, containerHeight: 647 }) <= width);
  const page = fitScale({ mode: 'page', pageWidth: 595.28, pageHeight: 841.89, containerWidth: 1247, containerHeight: 647 });
  assert.ok(page < width, 'fit page is the tighter of the two');
  assert.ok(Math.abs(page - (647 - 28) / 841.89) < 0.001, `fit page ${page}`);
  assert.equal(fitScale({ mode: 'exact', pageWidth: 595.28, pageHeight: 841.89, containerWidth: 1247, containerHeight: 647 }), 1);
  assert.equal(fitScale({ mode: 'width', pageWidth: 0, pageHeight: 0, containerWidth: 0, containerHeight: 0 }), 1);
});

check('reading position survives a zoom change', () => {
  const before = buildLayout({ metrics: metrics20, scale: 1 });
  const scrollTop = before.offsets[3] + before.heights[3].height * 0.5;
  const anchor = { page: 4, withinPage: 0.5 };
  const after = buildLayout({ metrics: metrics20, scale: 2 });
  const applied = scrollForAnchor(after, anchor);
  assert.ok(Math.abs(applied - (after.offsets[3] + after.heights[3].height * 0.5)) < 0.01, `applied ${applied}`);
  assert.equal(pageAtOffset(before, scrollTop), 4, 'sanity: anchor page before zoom');
  assert.equal(scrollForAnchor(after, null), 0);
});

check('page input parsing rejects nonsense', () => {
  assert.equal(parsePageInput('7', 20), 7);
  assert.equal(parsePageInput('  12 ', 20), 12);
  assert.equal(parsePageInput('p14', 20), 14);
  assert.equal(parsePageInput('21', 20), null);
  assert.equal(parsePageInput('0', 20), null);
  assert.equal(parsePageInput('', 20), null);
  assert.equal(parsePageInput('abc', 20), null);
  assert.equal(clampPage(99, 20), 20);
  assert.equal(clampPage(-3, 20), 1);
  assert.equal(clampPage(null, 20), 1);
  assert.equal(movePage(20, 1, 20), 20);
  assert.equal(movePage(1, -1, 20), 1);
  assert.equal(zoomPercent(2.049), '205%');
  assert.equal(clampZoom(999), ZOOM_MAX);
});

check('search normalisation folds Arabic variants and diacritics', () => {
  assert.equal(prepareQuery('مدرســة'), prepareQuery('مدرسة'));
  assert.equal(prepareQuery('MATCH'), 'match');
  assert.equal(prepareQuery('  a__b '), 'a b');
  assert.equal(prepareQuery('   '), '', 'a whitespace-only query must not scan the document');
  const record = {
    pageNumber: 1,
    hasText: true,
    charCount: 12,
    lines: [{ text: 'الدرس الأول', parts: [{ start: 0, end: 11, transform: [1, 0, 0, 1, 0, 0], width: 60, height: 12, raw: 'الدرس الأول' }] }],
  };
  assert.ok(matchesInPageText(record, prepareQuery('الدرس')).length === 1);
  assert.ok(matchesInPageText(record, prepareQuery('غير موجود')).length === 0);
  assert.ok(matchesInPageText({ ...record, hasText: false }, 'الدرس').length === 0, 'a scanned page has no text layer');
});

check('search folds the Arabic shapes a typed query never carries', () => {
  assert.equal(prepareQuery('مؤسسة'), prepareQuery('موسسه'), 'waw with hamza reads as waw');
  assert.equal(prepareQuery('قائلة'), prepareQuery('قايله'), 'yeh with hamza reads as yeh');
  assert.equal(prepareQuery('على'), prepareQuery('علي'), 'alef maksura reads as yeh');
  assert.equal(prepareQuery('مُدَرِّس'), 'مدرس', 'harakat are dropped rather than kept as letters');
  assert.equal(prepareQuery('الصفحة ٣'), prepareQuery('الصفحة 3'), 'Arabic-Indic digits fold to ASCII');
  assert.equal(prepareQuery('۳۴'), '34', 'extended Arabic-Indic digits fold too');
  assert.equal(prepareQuery('\u200fالدرس\u200f'), 'الدرس', 'bidi marks are not part of the word');
  assert.equal(prepareQuery('\u00a0الدرس'), 'الدرس', 'a non-breaking space collapses like any space');
  assert.equal(prepareQuery('\uFEFB'), 'لا', 'a presentation form falls back to its base letters');
  assert.equal(prepareQuery('٠١٢٣٤٥٦٧٨٩'), '0123456789');
});

check('a highlight stays on the word when folding shortens the line', () => {
  const line = 'كتابُ الطالب';
  const record = {
    pageNumber: 2,
    hasText: true,
    charCount: line.length,
    lines: [
      {
        text: line,
        parts: [
          { start: 0, end: 5, transform: [1, 0, 0, 1, 0, 0], width: 30, height: 12, raw: 'كتابُ' },
          { start: 6, end: line.length, transform: [1, 0, 0, 1, 40, 0], width: 40, height: 12, raw: 'الطالب' },
        ],
      },
    ],
  };
  const hit = matchesInPageText(record, prepareQuery('الطالب'));
  assert.equal(hit.length, 1);
  assert.equal(hit[0].parts.length, 1, 'only the item that carries the word is highlighted');
  assert.equal(hit[0].parts[0].start, 6, 'the highlight starts where the word starts, not scaled off it');
});

check('a word split across two show-text items still matches', () => {
  const record = {
    pageNumber: 3,
    hasText: true,
    charCount: 10,
    lines: [
      {
        text: 'phy sics',
        parts: [
          { start: 0, end: 3, transform: [1, 0, 0, 1, 0, 0], width: 18, height: 10, raw: 'phy' },
          { start: 4, end: 8, transform: [1, 0, 0, 1, 20, 0], width: 26, height: 10, raw: 'sics' },
        ],
      },
    ],
  };
  const hits = matchesInPageText(record, 'physics');
  assert.equal(hits.length, 0, 'the gap between two show-text items stays a space');
  const joined = matchesInPageText(record, prepareQuery('phy  sics'));
  assert.equal(joined.length, 1);
  assert.equal(joined[0].pageNumber, 3);
  assert.equal(joined[0].parts.length, 2, 'both items are reported so the highlight covers the run');
});

async function checkAsync(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

function fakeDoc() {
  const calls = { getPage: 0, cleanup: 0 };
  const doc = {
    getPage: async (pageNumber) => {
      calls.getPage += 1;
      return { pageNumber, cleanup: () => { calls.cleanup += 1; } };
    },
  };
  return { doc, calls };
}

await checkAsync('a shared page proxy is released only after its last user', async () => {
  const { doc, calls } = fakeDoc();
  const canvas = await acquirePage(doc, 4);
  const thumb = await acquirePage(doc, 4);
  assert.equal(calls.getPage, 1, 'PDF.js is asked for the page once');
  assert.equal(canvas, thumb, 'both users get the same proxy');
  releasePage(doc, 4);
  assert.equal(calls.cleanup, 0, 'a render still in flight keeps the lease alive');
  releasePage(doc, 4);
  assert.equal(calls.cleanup, 1, 'the last user hands the proxy back');
  releasePage(doc, 4);
  assert.equal(calls.cleanup, 1, 'an extra release cannot double-destroy the transport');
});

await checkAsync('a proxy that lands after its last user left is handed back', async () => {
  const { doc, calls } = fakeDoc();
  let resolveGet = null;
  doc.getPage = () => {
    calls.getPage += 1;
    return new Promise((resolve) => {
      resolveGet = resolve;
    });
  };
  const pending = acquirePage(doc, 9);
  releasePage(doc, 9);
  assert.equal(calls.cleanup, 0, 'there is no proxy to clean yet');
  resolveGet({ cleanup: () => { calls.cleanup += 1; } });
  await pending;
  assert.equal(calls.cleanup, 1, 'the fetch is dropped as soon as it arrives');
});

await checkAsync('re-acquiring mid-fetch keeps the shared proxy alive', async () => {
  const { doc, calls } = fakeDoc();
  let resolveGet = null;
  doc.getPage = () => {
    calls.getPage += 1;
    return new Promise((resolve) => {
      resolveGet = resolve;
    });
  };
  const first = acquirePage(doc, 12);
  releasePage(doc, 12);
  const second = acquirePage(doc, 12);
  resolveGet({ cleanup: () => { calls.cleanup += 1; } });
  const page = await second;
  assert.equal(await first, page, 'PDF.js returns the same proxy to the new user');
  assert.equal(calls.cleanup, 0, 'the abandoned lease must not destroy a proxy that is in use');
  releasePage(doc, 12);
  assert.equal(calls.cleanup, 1, 'the page is released once the new user is done');
});

await checkAsync('a rejected page fetch does not strand the lease', async () => {
  const { doc, calls } = fakeDoc();
  const original = doc.getPage;
  doc.getPage = async (pageNumber) => {
    if (pageNumber === 7) throw new Error('page is out of range');
    return original(pageNumber);
  };
  await assert.rejects(() => acquirePage(doc, 7), /out of range/);
  releasePage(doc, 7);
  assert.equal(calls.cleanup, 0, 'a proxy that never existed cannot be destroyed');
  doc.getPage = original;
  const page = await acquirePage(doc, 7);
  assert.equal(page.pageNumber, 7, 'the same page number is fetchable again afterwards');
  releasePage(doc, 7);
  assert.equal(calls.cleanup, 1);
});

const failed = results.filter((r) => !r.ok);for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} engine checks passed`);
process.exitCode = failed.length ? 1 : 0;
