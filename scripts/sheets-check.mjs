#!/usr/bin/env node
// Deterministic checks for the DOM-free Phase D page-arrangement engine: quarter-turn rotation, the
// stored sequence, the reorder/copy/delete operations and the turned frame the viewer lays out.
// Run with `npm run check:sheets`.
import assert from 'node:assert/strict';
import {
  ADDED_PAGE_BASE,
  ROTATION_STEP,
  SHEET_KINDS,
  blankSheet,
  defaultSheets,
  duplicateSheet,
  imageSheet,
  insertSheetAt,
  isAddedPage,
  layoutMetrics,
  moveSheet,
  normalizeRotation,
  removeSheet,
  rotateMetric,
  rotateSheet,
  rotationMatrix,
  sanitizeSheets,
  sheetKind,
  sheetMetric,
  sheetSource,
  sheetsArranged,
  slotForSource,
  storedSheet,
  toSourcePoint,
  toVisualPoint,
} from '../src/engines/pages/sheetModel.js';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

const sheet = (source, rotation = 0) => ({ source, rotation });
const sources = (sheets) => sheets.map((entry) => entry.source);
const rotations = (sheets) => sheets.map((entry) => entry.rotation);

check('a quarter turn is ninety degrees', () => {
  assert.equal(ROTATION_STEP, 90);
});

check('rotation snaps to the nearest quarter turn and wraps both ways', () => {
  assert.equal(normalizeRotation(0), 0);
  assert.equal(normalizeRotation(90), 90);
  assert.equal(normalizeRotation(180), 180);
  assert.equal(normalizeRotation(270), 270);
  assert.equal(normalizeRotation(360), 0, 'a full turn reads as no turn');
  assert.equal(normalizeRotation(450), 90, 'five quarter turns wrap to one');
  assert.equal(normalizeRotation(-90), 270, 'turning back from upright lands on three quarters');
  assert.equal(normalizeRotation(-450), 270);
  assert.equal(normalizeRotation(44), 0, 'just under a quarter still reads upright');
  assert.equal(normalizeRotation(46), 90, 'just over a quarter rounds up to a quarter');
  assert.equal(normalizeRotation('90'), 90, 'a stored string is still a number');
});

check('a missing or unreadable rotation is upright, never NaN', () => {
  assert.equal(normalizeRotation(undefined), 0);
  assert.equal(normalizeRotation(null), 0);
  assert.equal(normalizeRotation(NaN), 0);
  assert.equal(normalizeRotation('sideways'), 0);
});

check('a fresh file reads page one to the last, once each, upright', () => {
  const sheets = defaultSheets(3);
  assert.deepEqual(sources(sheets), [1, 2, 3]);
  assert.deepEqual(rotations(sheets), [0, 0, 0]);
});

check('a file with no pages produces no sheets', () => {
  assert.deepEqual(defaultSheets(0), []);
  assert.deepEqual(defaultSheets(-4), []);
  assert.deepEqual(defaultSheets('nonsense'), []);
  assert.equal(defaultSheets('4').length, 4, 'a numeric string still counts');
});

check('an absent sequence falls back to the whole file', () => {
  assert.deepEqual(sources(sanitizeSheets(null, 3)), [1, 2, 3]);
  assert.deepEqual(sources(sanitizeSheets(undefined, 3)), [1, 2, 3]);
});

check('an empty sequence means every page was removed, not "never arranged"', () => {
  const kept = sanitizeSheets([], 3);
  assert.deepEqual(kept, [], 'the two states must not collapse into one answer');
  assert.equal(sheetsArranged(kept, 3), true, 'an emptied document is an arrangement');
});

check('a sheet pointing past the end of the file is dropped, not clamped', () => {
  const kept = sanitizeSheets([sheet(1), sheet(9), sheet(2)], 3);
  assert.deepEqual(sources(kept), [1, 2], 'a page printed twice would be worse than a page lost');
});

check('a stored sequence keeps its order and its turns through a round trip', () => {
  const kept = sanitizeSheets([sheet(3, 90), sheet(1), sheet(1, 450), sheet(2, -90)], 3);
  assert.deepEqual(sources(kept), [3, 1, 1, 2]);
  assert.deepEqual(rotations(kept), [90, 0, 90, 270]);
});

check('a source that is not a whole number in range is skipped', () => {
  const kept = sanitizeSheets([sheet(0), sheet(-1), sheet(2.7), sheet('3')], 3);
  assert.deepEqual(sources(kept), [2, 3]);
});

check('a slot answers with its page and an empty slot answers with nothing', () => {
  const sheets = [sheet(5), sheet(7)];
  assert.equal(sheetSource(sheets, 0), 5);
  assert.equal(sheetSource(sheets, 1), 7);
  assert.equal(sheetSource(sheets, 2), null);
  assert.equal(sheetSource(null, 0), null);
});

check('a page that appears twice answers with its first slot', () => {
  const sheets = [sheet(3), sheet(1), sheet(3)];
  assert.equal(slotForSource(sheets, 3), 1, 'search results and page jumps land on the first copy');
  assert.equal(slotForSource(sheets, 1), 2);
  assert.equal(slotForSource(sheets, '3'), 1, 'a numeric string still matches');
  assert.equal(slotForSource(sheets, 8), null);
  assert.equal(slotForSource(null, 1), null);
});

check('moving a sheet shifts the rest and leaves the original list alone', () => {
  const before = [sheet(1), sheet(2), sheet(3), sheet(4)];
  const after = moveSheet(before, 0, 2);
  assert.deepEqual(sources(after), [2, 3, 1, 4]);
  assert.deepEqual(sources(before), [1, 2, 3, 4], 'the caller keeps its list');
  assert.deepEqual(sources(moveSheet(before, 3, 0)), [4, 1, 2, 3], 'dragging a page to the top');
});

check('a move that goes nowhere or leaves the list is refused', () => {
  const list = [sheet(1), sheet(2)];
  assert.equal(moveSheet(list, 1, 1), list, 'dropping a page on itself is not a change');
  assert.equal(moveSheet(list, 0, 5), list, 'a drop beyond the end is not a change');
  assert.equal(moveSheet(list, -1, 0), list);
  assert.equal(moveSheet(list, 8, 0), list);
  assert.equal(moveSheet(list, 'x', 0), list);
});

check('the last sheet is never removed', () => {
  const two = [sheet(1), sheet(2)];
  const one = removeSheet(two, 0);
  assert.deepEqual(sources(one), [2]);
  assert.deepEqual(sources(two), [1, 2], 'the original list is untouched');
  const last = [sheet(9)];
  assert.equal(removeSheet(last, 0), last, 'a document with nothing to read has no way back');
  assert.deepEqual(sources(removeSheet(last, 0)), [9]);
});

check('removing a slot that is not there changes nothing', () => {
  const list = [sheet(1), sheet(2), sheet(3)];
  assert.equal(removeSheet(list, 7), list);
  assert.equal(removeSheet(list, -1), list);
});

check('a duplicate sits directly under its original, as a copy not a link', () => {
  const before = [sheet(1), sheet(2, 90)];
  const after = duplicateSheet(before, 1);
  assert.deepEqual(sources(after), [1, 2, 2]);
  assert.deepEqual(rotations(after), [0, 90, 90]);
  assert.notEqual(after[1], after[2], 'editing the copy must not touch the original slot');
  assert.deepEqual(after[1], after[2]);
  assert.deepEqual(sources(before), [1, 2], 'the caller keeps its list');
});

check('duplicating a slot that is not there changes nothing', () => {
  const list = [sheet(1)];
  assert.equal(duplicateSheet(list, 1), list);
  assert.equal(duplicateSheet(list, -1), list);
});

check('rotating one sheet turns it a quarter at a time and wraps', () => {
  const list = [sheet(1), sheet(2)];
  assert.deepEqual(rotations(rotateSheet(list, 1)), [0, 90], 'a quarter turn by default');
  assert.deepEqual(rotations(rotateSheet(list, 1, 180)), [0, 180]);
  assert.deepEqual(rotations(rotateSheet(list, 1, -90)), [0, 270]);
  const spun = rotateSheet(list, 1, 270);
  assert.deepEqual(rotations(rotateSheet(spun, 1, 270)), [0, 180], 'two three-quarter turns make a half');
  assert.deepEqual(rotations(rotateSheet(list, 1, 360)), [0, 0], 'a full turn is no turn');
});

check('rotating one sheet leaves the others and the original list alone', () => {
  const before = [sheet(1), sheet(2, 90), sheet(3)];
  const after = rotateSheet(before, 1);
  assert.deepEqual(rotations(after), [0, 180, 0]);
  assert.deepEqual(rotations(before), [0, 90, 0], 'the caller keeps its list');
  assert.equal(rotateSheet(before, 5), before, 'a slot that is not there changes nothing');
});

check('an unarranged file says so and any real arrangement says otherwise', () => {
  assert.equal(sheetsArranged(defaultSheets(3), 3), false, 'page order as imported is not an arrangement');
  assert.equal(sheetsArranged([sheet(3), sheet(2), sheet(1)], 3), true);
  assert.equal(sheetsArranged([sheet(1, 90), sheet(2), sheet(3)], 3), true, 'a turn is an arrangement');
  assert.equal(sheetsArranged([sheet(1)], 3), true, 'a shorter sequence is an arrangement');
  assert.equal(sheetsArranged(defaultSheets(3), 5), true, 'a file that no longer matches is an arrangement');
  assert.equal(sheetsArranged(null, 3), true, 'a missing sequence is not the shipped order');
});

check('a quarter turn stands the sheet on its side', () => {
  const metric = { width: 100, height: 200 };
  assert.deepEqual(rotateMetric(metric, 0), { width: 100, height: 200, rotation: 0 });
  assert.deepEqual(rotateMetric(metric, 90), { width: 200, height: 100, rotation: 90 });
  assert.deepEqual(rotateMetric(metric, 180), { width: 100, height: 200, rotation: 180 });
  assert.deepEqual(rotateMetric(metric, 270), { width: 200, height: 100, rotation: 270 });
});

check('a sheet that has not been measured has no frame', () => {
  assert.equal(rotateMetric(null, 0), null);
  assert.equal(rotateMetric(undefined, 90), null);
  assert.equal(rotateMetric({ width: NaN, height: 10 }, 0), null);
  assert.equal(rotateMetric({ width: 10 }, 0), null);
});

check('the stack is laid out from the sequence, so a moved page brings its size with it', () => {
  const measured = [{ width: 100, height: 200 }, { width: 300, height: 400 }];
  const sheets = [sheet(2, 90), sheet(1)];
  assert.deepEqual(layoutMetrics(sheets, measured), [
    { width: 400, height: 300, rotation: 90 },
    { width: 100, height: 200, rotation: 0 },
  ]);
});

check('a sheet whose page is not measured yet leaves a hole to stop the layout at', () => {
  assert.deepEqual(layoutMetrics([sheet(1), sheet(2)], [{ width: 10, height: 20 }]), [
    { width: 10, height: 20, rotation: 0 },
    null,
  ]);
  assert.deepEqual(layoutMetrics([sheet(1)], []), [null]);
  assert.deepEqual(layoutMetrics(null, [{ width: 10, height: 20 }]), []);
});

check('a point is carried out of the upright page frame into the turned one', () => {
  const frame = { width: 100, height: 200 };
  assert.deepEqual(toVisualPoint({ x: 10, y: 20 }, { ...frame, rotation: 0 }), { x: 10, y: 20 });
  assert.deepEqual(toVisualPoint({ x: 10, y: 20 }, { ...frame, rotation: 90 }), { x: 180, y: 10 });
  assert.deepEqual(toVisualPoint({ x: 10, y: 20 }, { ...frame, rotation: 180 }), { x: 90, y: 180 });
  assert.deepEqual(toVisualPoint({ x: 10, y: 20 }, { ...frame, rotation: 270 }), { x: 20, y: 90 });
});

check('four quarter turns bring a point back exactly where it started', () => {
  const frame = { width: 100, height: 200 };
  const start = { x: 33, y: 77 };
  let point = start;
  for (let turn = 0; turn < 4; turn += 1) point = toVisualPoint(point, { ...frame, rotation: 90 });
  assert.deepEqual(point, start, 'a full spin must not drift');
});

check('a point with no coordinates is the corner, not a crash', () => {
  assert.deepEqual(toVisualPoint(undefined, { width: 10, height: 20, rotation: 90 }), { x: 20, y: 0 });
  assert.deepEqual(toVisualPoint({ x: null, y: '4' }, { width: 10, height: 20, rotation: 90 }), { x: 16, y: 0 });
  assert.deepEqual(toVisualPoint({ x: 1, y: 2 }), { x: 1, y: 2 }, 'an upright page carries the point through untouched');
});

check('a point on screen is carried back into the page frame a stroke is written in', () => {
  const frame = { width: 100, height: 200 };
  assert.deepEqual(toSourcePoint({ x: 10, y: 20 }, { ...frame, rotation: 0 }), { x: 10, y: 20 });
  assert.deepEqual(toSourcePoint({ x: 180, y: 10 }, { ...frame, rotation: 90 }), { x: 10, y: 20 });
  assert.deepEqual(toSourcePoint({ x: 90, y: 180 }, { ...frame, rotation: 180 }), { x: 10, y: 20 });
  assert.deepEqual(toSourcePoint({ x: 20, y: 90 }, { ...frame, rotation: 270 }), { x: 10, y: 20 });
});

check('every finger position survives the trip out to the screen and back', () => {
  const frame = { width: 100, height: 200 };
  for (const rotation of [0, 90, 180, 270]) {
    for (const point of [{ x: 0, y: 0 }, { x: 17, y: 3 }, { x: 100, y: 200 }, { x: 61, y: 139 }]) {
      assert.deepEqual(
        toSourcePoint(toVisualPoint(point, { ...frame, rotation }), { ...frame, rotation }),
        point,
        `rotation ${rotation} lost the point`
      );
    }
  }
});

check('the ink group transform is the same turn the points were carried through', () => {
  const frame = { width: 100, height: 200 };
  const apply = (matrix, point) => {
    const values = matrix.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const [a, b, c, d, e, f] = values;
    return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f };
  };
  for (const rotation of [0, 90, 180, 270]) {
    const matrix = rotationMatrix(rotation, frame.width, frame.height);
    for (const point of [{ x: 0, y: 0 }, { x: 17, y: 3 }, { x: 100, y: 200 }]) {
      assert.deepEqual(
        apply(matrix, point),
        toVisualPoint(point, { ...frame, rotation }),
        `rotation ${rotation} drew the group somewhere else`
      );
    }
  }
  assert.equal(rotationMatrix(0, 100, 200), 'matrix(1 0 0 1 0 0)', 'an upright page needs no transform');
});

// ---- pages the reader added: a blank sheet or a picture lifted in from outside ----

const blank = blankSheet({ source: ADDED_PAGE_BASE, width: 595, height: 842 });
const picture = imageSheet({ source: ADDED_PAGE_BASE + 1, assetId: 'asset-1', width: 200, height: 100 });

check('a blank sheet is exactly the size the reader asked for, and nothing else', () => {
  assert.deepEqual(blank, { source: ADDED_PAGE_BASE, rotation: 0, kind: 'blank', width: 595, height: 842 });
  assert.equal(blankSheet({ source: 4, width: 10, height: 10 }), null, 'a page of the file is not an added page');
  assert.equal(blankSheet({ source: ADDED_PAGE_BASE, width: 0, height: 10 }), null, 'a sheet with no size cannot be laid out');
  assert.equal(blankSheet({ source: ADDED_PAGE_BASE, width: -5, height: 10 }), null);
  assert.equal(blankSheet({}), null);
});

check('a picture page points at its stored bytes and carries the size to read them at', () => {
  assert.deepEqual(picture, {
    source: ADDED_PAGE_BASE + 1,
    rotation: 0,
    kind: 'image',
    width: 200,
    height: 100,
    assetId: 'asset-1',
  });
  assert.equal(imageSheet({ source: ADDED_PAGE_BASE, assetId: '', width: 10, height: 10 }), null, 'a picture with no bytes is not a page');
  assert.equal(imageSheet({ source: 2, assetId: 'asset-1', width: 10, height: 10 }), null);
  assert.equal(imageSheet({ source: ADDED_PAGE_BASE, assetId: 'asset-1', width: 0, height: 10 }), null);
});

check('a page number at or past the reserved mark is an added page', () => {
  assert.equal(isAddedPage(ADDED_PAGE_BASE - 1), false, 'a real file page is never mistaken for an added one');
  assert.equal(isAddedPage(ADDED_PAGE_BASE), true);
  assert.equal(isAddedPage('1000000'), true, 'a stored string still reads as a number');
  assert.equal(isAddedPage('nonsense'), false);
});

check('a sheet with no kind is a page of the file, however it was stored', () => {
  assert.equal(sheetKind(sheet(3)), SHEET_KINDS.file, 'every sequence written before added pages reads back as pages of the file');
  assert.equal(sheetKind({ kind: 'nonsense' }), SHEET_KINDS.file, 'a kind this build does not know must not become an undrawable page');
  assert.equal(sheetKind(blank), SHEET_KINDS.blank);
  assert.equal(sheetKind(picture), SHEET_KINDS.image);
  assert.equal(sheetKind(null), SHEET_KINDS.file);
});

check('storing a sequence keeps only what the arrangement needs', () => {
  assert.deepEqual(storedSheet(sheet(4, 90)), { source: 4, rotation: 90 }, 'a page of the file keeps no size of its own');
  assert.deepEqual(storedSheet(blank), blank);
  assert.deepEqual(storedSheet(picture), picture);
  assert.equal(storedSheet({ source: ADDED_PAGE_BASE, kind: 'blank' }), null, 'an added page with no size is not stored');
  assert.equal(storedSheet({ source: ADDED_PAGE_BASE, kind: 'image', width: 10, height: 10 }), null, 'a picture page with no asset is not stored');
  assert.equal(storedSheet({ source: 0 }), null);
});

check('an added page is dropped into the slot asked for and the original list is left alone', () => {
  const before = [sheet(1), sheet(2)];
  const after = insertSheetAt(before, 1, blank);
  assert.deepEqual(sources(after), [1, ADDED_PAGE_BASE, 2]);
  assert.deepEqual(sources(before), [1, 2], 'the caller keeps its list');
  assert.deepEqual(sources(insertSheetAt([sheet(1)], 9, blank)), [1, ADDED_PAGE_BASE], 'an index past the end lands last');
  assert.deepEqual(sources(insertSheetAt([sheet(1)], null, blank)), [1, ADDED_PAGE_BASE], 'no index means the end of the sequence');
  assert.equal(insertSheetAt([sheet(1)], 0, null).length, 1, 'nothing to insert changes nothing');
});

check('an added page answers with its own size and never with a line in the file', () => {
  const measured = [{ width: 100, height: 200 }];
  assert.deepEqual(sheetMetric(blank, measured), { width: 595, height: 842 });
  assert.deepEqual(sheetMetric(sheet(1), measured), { width: 100, height: 200 });
  assert.equal(sheetMetric(sheet(2), measured), null, 'a page the file never measured is still a hole');
  assert.equal(sheetMetric(null, measured), null);
});

check('the stack lays an added page out beside the file without waiting on a measurement', () => {
  assert.deepEqual(layoutMetrics([sheet(1), blank], [{ width: 10, height: 20 }]), [
    { width: 10, height: 20, rotation: 0 },
    { width: 595, height: 842, rotation: 0 },
  ]);
  assert.deepEqual(layoutMetrics([blank, sheet(1)], []), [
    { width: 595, height: 842, rotation: 0 },
    null,
  ], 'a blank sheet still lays out when nothing in the file has been measured');
  const turned = rotateSheet([blank], 0, 90);
  assert.deepEqual(layoutMetrics(turned, []), [{ width: 842, height: 595, rotation: 90 }], 'a turned added page stands on its side like any other');
});

check('a stored added page survives a round trip and a malformed one is dropped', () => {
  const kept = sanitizeSheets(
    [
      sheet(1),
      { source: ADDED_PAGE_BASE, rotation: 0, kind: 'blank', width: 595, height: 842 },
      { source: ADDED_PAGE_BASE + 1, kind: 'blank' },
      { source: ADDED_PAGE_BASE + 2, kind: 'image', width: 10, height: 20 },
      { source: ADDED_PAGE_BASE + 3, kind: 'image', assetId: 'asset-1', width: 10, height: 20 },
    ],
    1
  );
  assert.deepEqual(sources(kept), [1, ADDED_PAGE_BASE, ADDED_PAGE_BASE + 3], 'a blank with no size and a picture with no bytes are dropped rather than drawn as holes');
  assert.equal(kept[1].kind, 'blank');
  assert.equal(kept[1].width, 595);
  assert.equal(kept[2].assetId, 'asset-1');
});

check('a file that shrank keeps the pages the reader added', () => {
  const kept = sanitizeSheets([sheet(1), sheet(5), blank], 2);
  assert.deepEqual(sources(kept), [1, ADDED_PAGE_BASE], 'the file page past the end goes, the page the reader added stays');
  assert.equal(sheetsArranged(kept, 2), true, 'an added page is an arrangement');
});

check('an added page moves, copies and turns by the same rules as any other sheet', () => {
  const list = [sheet(1), blank];
  assert.deepEqual(sources(moveSheet(list, 1, 0)), [ADDED_PAGE_BASE, 1]);
  const copied = duplicateSheet(list, 1);
  assert.deepEqual(sources(copied), [1, ADDED_PAGE_BASE, ADDED_PAGE_BASE], 'the copy shows the same page twice');
  assert.notEqual(copied[1], copied[2], 'editing the copy must not touch the original slot');
  assert.deepEqual(rotations(rotateSheet(list, 1)), [0, 90]);
  assert.deepEqual(sources(removeSheet(list, 0)), [ADDED_PAGE_BASE]);
  assert.equal(slotForSource(list, ADDED_PAGE_BASE), 2);
});

const failed = results.filter((entry) => !entry.ok);
for (const entry of results) {
  if (entry.ok) console.log(`PASS  ${entry.name}`);
  else console.log(`FAIL  ${entry.name}\n      ${entry.message}`);
}
console.log(`\n${results.length - failed.length}/${results.length} page checks passed`);
if (failed.length) process.exitCode = 1;
