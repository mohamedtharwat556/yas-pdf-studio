#!/usr/bin/env node
// Deterministic checks for the DOM-free parts of the Phase 03 ink layer: stroke geometry, hit testing,
// item normalisation and undo/redo. Run with `npm run check:draw`.
import assert from 'node:assert/strict';
import {
  appendPoint,
  arrowHeadPath,
  clampToPage,
  constrainShape,
  distance,
  distanceToSegment,
  eraseFromItem,
  hitTest,
  itemBounds,
  rectFromPoints,
  resizeItem,
  simplify,
  strokePath,
  translateItem,
} from '../src/engines/drawing/drawMath.js';
import { createAnnotationHistory } from '../src/engines/drawing/drawHistory.js';
import { recognizeShape } from '../src/engines/drawing/shapeRecognize.js';
import { BOARD_PAPERS, paperMarks } from '../src/engines/annotation/boardPaper.js';
import {
  ANNOTATION_TOOLS,
  CONSTRUCTION_TOOLS,
  GEOMETRY_TOOLS,
  INK_TOOLS,
  PALETTE,
  PRESENTATION_TOOLS,
  WIDTHS,
  createItem,
  findItem,
  isAngleTool,
  isConstructionTool,
  isPolygonTool,
  isPresentationTool,
  isTwoPointTool,
  normalizeItem,
  normalizeLayer,
  toolDefaults,
} from '../src/engines/annotation/annotationModel.js';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

const pt = (x, y) => ({ x, y });

check('distance and distanceToSegment measure the way the hit test needs', () => {
  assert.equal(distance(pt(0, 0), pt(3, 4)), 5);
  assert.equal(distanceToSegment(pt(2, 3), pt(0, 0), pt(4, 0)), 3);
  assert.equal(distanceToSegment(pt(-2, 1), pt(0, 0), pt(4, 0)), Math.hypot(2, 1), 'beyond the start it is the endpoint');
  assert.equal(distanceToSegment(pt(9, 2), pt(0, 0), pt(4, 0)), Math.hypot(5, 2), 'beyond the end it is the endpoint');
  assert.equal(distanceToSegment(pt(1, 6), pt(2, 2), pt(2, 2)), Math.hypot(1, 4), 'a degenerate segment is a point');
});

check('simplify keeps the shape of a stroke and drops the redundant samples', () => {
  const straight = Array.from({ length: 40 }, (_, i) => pt(i, i));
  const collapsed = simplify(straight, 1);
  assert.equal(collapsed.length, 2, `${collapsed.length} points for a straight line`);
  assert.deepEqual(collapsed[0], pt(0, 0));
  assert.deepEqual(collapsed[1], pt(39, 39));

  const triangle = [...straight, ...Array.from({ length: 40 }, (_, i) => pt(39 + i, 39 - i))];
  const kept = simplify(triangle, 1);
  assert.ok(kept.length <= 4, `corner survived with ${kept.length} points`);
  assert.deepEqual(kept[1], pt(39, 39), 'the corner itself is kept');

  assert.equal(simplify([pt(1, 1)]).length, 1, 'one point is returned as-is');
  assert.equal(simplify([pt(1, 1), pt(2, 2)], 1).length, 2, 'two points cannot be simplified');
  assert.equal(simplify([], 1).length, 0);
  assert.equal(simplify([pt(0, 0), pt(5, 5), pt(9, 9)], 0).length, 3, 'zero tolerance keeps everything');
  assert.notEqual(simplify([pt(0, 0), pt(5, 5), pt(9, 9)], 0)[0], undefined);
});

check('simplify survives a stroke with no samples in the middle', () => {
  const jitter = [pt(0, 0), ...Array.from({ length: 500 }, (_, i) => pt(i, Math.sin(i / 8) * 6)), pt(500, 0)];
  const out = simplify(jitter, 0.8);
  assert.ok(out.length > 4 && out.length < jitter.length, `wave reduced to ${out.length} points`);
});

check('strokePath draws a smooth curve without inventing endpoints', () => {
  assert.equal(strokePath([]), '');
  assert.match(strokePath([pt(4, 4)]), /^M 4 4 L 4 4$/);
  assert.equal(strokePath([pt(0, 0), pt(10, 10)]), 'M 0 0 L 10 10');
  const d = strokePath([pt(0, 0), pt(5, 8), pt(10, 0), pt(15, 8)]);
  assert.ok(d.startsWith('M 0 0'), d);
  assert.ok(d.endsWith('L 15 8'), d);
  assert.equal((d.match(/Q/g) || []).length, 2, 'one quadratic per interior sample but the last');
  assert.doesNotMatch(d, /NaN/, 'no NaN reaches the DOM');
});

check('rectFromPoints and arrowHeadPath are direction independent', () => {
  assert.deepEqual(rectFromPoints(pt(30, 40), pt(10, 10)), { x: 10, y: 10, width: 20, height: 30 });
  assert.deepEqual(rectFromPoints(pt(10, 10), pt(30, 40)), { x: 10, y: 10, width: 20, height: 30 });
  const head = arrowHeadPath(pt(0, 0), pt(50, 0), 4)
    .split(' ')
    .filter((token) => token !== 'M' && token !== 'L')
    .map(Number);
  assert.equal(head.length, 6, 'two wings and the apex');
  assert.deepEqual(head.slice(2, 4), [50, 0], 'the apex is the arrow end, not the start');
  assert.ok(head[0] < 50 && head[4] < 50, 'both wings trail behind the apex');
  assert.equal(head[1], -head[5], 'the head is symmetric about the shaft');
});

check('shift squares a shape without ever collapsing it', () => {
  const square = constrainShape('rectangle', pt(10, 10), pt(80, 40), true);
  assert.equal(square.x - 10, square.y - 10, 'both edges take the same length');
  assert.equal(Math.abs(square.x - 10), 70, 'the longer edge is the one the reader dragged');
  // The drag a teacher actually makes with one hand: dead level across the page.
  const level = constrainShape('rectangle', pt(10, 10), pt(110, 10), true);
  assert.equal(Math.abs(level.x - 10), 100, 'a horizontal drag still gets a square');
  assert.equal(Math.abs(level.y - 10), 100, 'and it is as tall as it is wide');
  const up = constrainShape('ellipse', pt(100, 100), pt(40, 100), true);
  assert.ok(up.x < 100 && up.y > 100, 'a drag to the left keeps going left and takes a side');
  assert.deepEqual(constrainShape('rectangle', pt(5, 5), pt(5, 5), true), { x: 5, y: 5 }, 'no drag is still no shape');
});

check('shift snaps a line or an arrow to the nearest quarter turn', () => {
  const off = { x: 100, y: 4 };
  assert.deepEqual(constrainShape('line', pt(0, 0), off, false), off, 'without shift the reader keeps their angle');
  const snapped = constrainShape('line', pt(0, 0), off, true);
  assert.equal(snapped.y, 0, 'a two-degree tilt becomes flat');
  assert.equal(snapped.x, Math.hypot(off.x, off.y), 'and the length survives');
  const diagonal = constrainShape('arrow', pt(0, 0), { x: 60, y: 48 }, true);
  assert.ok(Math.abs(Math.abs(diagonal.x) - Math.abs(diagonal.y)) < 0.001, 'a near-diagonal becomes a true 45');
});

check('itemBounds describes every tool the rail offers', () => {
  assert.deepEqual(itemBounds({ tool: 'pen', points: [pt(10, 20), pt(40, 5), pt(12, 60)] }), { x: 10, y: 5, width: 30, height: 55 });
  assert.deepEqual(itemBounds({ tool: 'rectangle', points: [pt(40, 50), pt(10, 10)] }), { x: 10, y: 10, width: 30, height: 40 });
  const text = itemBounds({ tool: 'text', x: 100, y: 200, text: 'abc\ndee', fontSize: 20 });
  assert.equal(text.x, 100, 'text is anchored at its top-left');
  assert.equal(text.y, 200);
  assert.equal(text.height, 20 * 1.25 * 2, 'two lines at 1.25 leading');
  assert.ok(text.width > 20 && text.width < 100, `width ${text.width}`);
  assert.deepEqual(itemBounds({ tool: 'line', points: [] }), { x: 0, y: 0, width: 0, height: 0 }, 'a shape with no geometry has no bounds');
});

check('hitTest finds the ink a reader points at and ignores the ink they do not', () => {
  const pen = { tool: 'pen', width: 3, points: [pt(0, 0), pt(50, 50), pt(100, 0)] };
  assert.equal(hitTest(pen, pt(50, 49), 6), true, 'on the stroke');
  assert.equal(hitTest(pen, pt(50, 10), 6), false, 'in the gap between the arms');
  assert.equal(hitTest(pen, pt(300, 300), 6), false, 'nowhere near');

  const box = { tool: 'rectangle', width: 3, points: [pt(0, 0), pt(100, 60)] };
  assert.equal(hitTest(box, pt(50, 1), 6), true, 'along the top edge');
  assert.equal(hitTest(box, pt(50, 30), 6), false, 'the middle of an outline is not ink');
  assert.equal(hitTest(box, pt(-2, 58), 6), true, 'a corner counts');

  const circle = { tool: 'ellipse', width: 3, points: [pt(0, 0), pt(100, 60)] };
  assert.equal(hitTest(circle, pt(50, 0), 6), true, 'the top of the ellipse');
  assert.equal(hitTest(circle, pt(50, 30), 6), true, 'a thin ellipse still has an interior reach');
  assert.equal(hitTest(circle, pt(99, 59), 6), false, 'the bounding-box corner is outside the curve');

  const line = { tool: 'line', width: 4, points: [pt(0, 0), pt(80, 0)] };
  assert.equal(hitTest(line, pt(40, 3), 4), true, 'a wide line is easier to tap');
  assert.equal(hitTest(line, pt(40, 30), 4), false);
  assert.equal(hitTest({ tool: 'arrow', width: 4, points: [pt(0, 0), pt(80, 80)] }, pt(79, 79), 6), true);
  assert.equal(hitTest({ tool: 'highlighter', width: 14, points: [pt(0, 0)] }, pt(4, 4), 4), true, 'a single tap is tappable');
  assert.equal(hitTest({ tool: 'text', x: 10, y: 10, text: 'hi', fontSize: 18 }, pt(20, 20), 8), true);
  assert.equal(hitTest({ tool: 'text', x: 10, y: 10, text: 'hi', fontSize: 18 }, pt(200, 200), 8), false);
  assert.equal(hitTest(pen, pt(0, 0), 6), true);
  assert.equal(hitTest(null, pt(0, 0), 6), false, 'nothing to hit is not an error');
  assert.equal(hitTest({ tool: 'pen', points: [] }, pt(0, 0), 6), false);
});

check('a thin item is still hittable because tolerance is never allowed to collapse', () => {
  const hair = { tool: 'line', width: 0.5, points: [pt(0, 0), pt(40, 0)] };
  assert.equal(hitTest(hair, pt(20, 0), 0), true, 'tolerance 0 still hits the exact line');
  assert.equal(hitTest(hair, pt(20, 0), -5), true, 'a negative tolerance cannot make an item unhittable');
});

check('translateItem and resizeItem move every tool without mutating it', () => {
  const pen = { id: 'p1', tool: 'pen', points: [pt(0, 0), pt(10, 10)] };
  const moved = translateItem(pen, 5, -3);
  assert.deepEqual(moved.points, [pt(5, -3), pt(15, 7)]);
  assert.deepEqual(pen.points, [pt(0, 0), pt(10, 10)], 'the original item is untouched');
  const text = translateItem({ tool: 'text', x: 1, y: 2, text: 'a', fontSize: 20 }, 4, 4);
  assert.deepEqual({ x: text.x, y: text.y }, { x: 5, y: 6 });

  const rect = { id: 'r1', tool: 'rectangle', points: [pt(0, 0), pt(10, 10)] };
  const grown = resizeItem(rect, itemBounds(rect), { x: 0, y: 0, width: 20, height: 30 });
  assert.deepEqual(grown.points, [pt(0, 0), pt(20, 30)], 'the handle under the finger stays under it');

  const line = { id: 'l1', tool: 'line', points: [pt(0, 5), pt(10, 5)] };
  const flattened = resizeItem(line, itemBounds(line), { x: 0, y: 40, width: 30, height: 0 });
  assert.deepEqual(flattened.points, [pt(0, 40), pt(30, 40)], 'a zero-height box must not divide by zero');

  const label = { tool: 'text', x: 0, y: 0, text: 'abc', fontSize: 20 };
  const bigger = resizeItem(label, itemBounds(label), { x: 0, y: 0, width: itemBounds(label).width * 2, height: itemBounds(label).height * 2 });
  assert.equal(bigger.fontSize, 40, 'text scales its font instead of stretching glyphs');
  const squeezed = resizeItem(label, itemBounds(label), { x: 0, y: 0, width: 1, height: 1 });
  assert.ok(squeezed.fontSize >= 6, `a pinched label keeps a readable ${squeezed.fontSize}pt`);
});

check('appendPoint and clampToPage hold a stroke inside the page', () => {
  let points = [pt(0, 0)];
  points = appendPoint(points, pt(0.4, 0.4), 1);
  assert.equal(points.length, 1, 'a sub-pixel sample is discarded');
  points = appendPoint(points, pt(6, 6), 1);
  assert.equal(points.length, 2);
  const page = { width: 100, height: 50 };
  assert.deepEqual(clampToPage(pt(240, -80), page, 4), pt(104, -4), 'ink may bleed one padding beyond the sheet');
  assert.deepEqual(clampToPage(pt(20, 20), page, 0), pt(20, 20));
  assert.deepEqual(clampToPage(pt(5, 5), null, 0), pt(0, 0), 'a page with no geometry yet clamps to the origin');
});

check('createItem uses the tool defaults a teacher expects', () => {
  const pen = createItem({ tool: 'pen', points: [pt(1.234, 2.345), pt(9, 9)], pageNumber: 3 });
  assert.equal(pen.pageNumber, 3);
  assert.equal(pen.color, toolDefaults('pen').color);
  assert.equal(pen.width, toolDefaults('pen').width);
  assert.equal(pen.opacity, 1);
  assert.deepEqual(pen.points[0], pt(1.23, 2.35), 'user-space coordinates are stored to two decimals');
  assert.match(pen.id, /^ink_/);
  const label = createItem({ tool: 'text', x: 10, y: 20, text: 'ملاحظة', pageNumber: 1 });
  assert.equal(label.text, 'ملاحظة', 'Arabic ink is stored verbatim');
  assert.equal(label.fontSize, toolDefaults('text').fontSize);
  assert.equal(createItem({ tool: 'nonsense', points: [pt(0, 0)] }).pageNumber, null);
});

check('normalizeItem repairs bad rows instead of trusting them', () => {
  const good = normalizeItem({ tool: 'pen', points: [pt(1, 2), pt(3, 4)], pageNumber: 2 }, 2);
  assert.equal(good.points.length, 2);
  assert.equal(normalizeItem(null, 1), null);
  assert.equal(normalizeItem({ tool: 'laser' }, 1), null, 'an unknown tool is dropped, not defaulted');
  assert.equal(normalizeItem({ tool: 'pen', points: [pt(1, NaN)], pageNumber: 1 }, 1), null, 'a NaN coordinate is not ink');
  assert.equal(normalizeItem({ tool: 'line', points: [pt(1, 1)], pageNumber: 1 }, 1), null, 'a line needs two ends');
  assert.equal(normalizeItem({ tool: 'text', x: 5, y: 5, text: '   ', pageNumber: 1 }, 1), null, 'whitespace is not a note');
  assert.equal(normalizeItem({ tool: 'pen', points: [pt(1, 1), pt(2, 2)] }, 7).pageNumber, 7, 'a row without a page number inherits it');
  assert.equal(normalizeItem({ tool: 'pen', width: 5000, opacity: 99, color: 'red', points: [pt(1, 1)], pageNumber: 1 }, 1).width, 120, 'a runaway width is clamped');
  assert.equal(normalizeItem({ tool: 'pen', width: -4, points: [pt(1, 1)], pageNumber: 1 }, 1).width, 0.5, 'a negative width becomes the minimum');
  assert.equal(normalizeItem({ tool: 'pen', opacity: -1, points: [pt(1, 1)], pageNumber: 1 }, 1).opacity, 0.05);
  assert.equal(normalizeItem({ tool: 'pen', color: '#abc', points: [pt(1, 1)], pageNumber: 1 }, 1).color, toolDefaults('pen').color, 'a malformed colour falls back');
  assert.equal(normalizeItem({ tool: 'pen', color: '#AABBCC', points: [pt(1, 1)], pageNumber: 1 }, 1).color, '#AABBCC', 'upper case hex is valid');
});

check('a normalised item is returned unchanged so history can spot a no-op', () => {
  const once = normalizeItem({ tool: 'pen', points: [pt(1, 2), pt(3, 4)], pageNumber: 1 }, 1);
  const twice = normalizeItem(once, 1);
  assert.equal(twice, once, 'the same object comes back, not a copy');
  const roundTripped = normalizeItem(JSON.parse(JSON.stringify(once)), 1);
  assert.notEqual(roundTripped, once);
  assert.deepEqual(roundTripped.points, once.points);
  assert.equal(Object.keys(roundTripped).includes('__normalised'), false, 'the marker never reaches storage');
  assert.equal(JSON.parse(JSON.stringify(once)).__normalised, undefined, 'the marker is not enumerable');
});

check('normalizeLayer drops only the rows that are not ink', () => {
  const rows = [
    createItem({ tool: 'pen', points: [pt(0, 0), pt(4, 4)], pageNumber: 5 }),
    null,
    { tool: 'mystery', points: [pt(0, 0)] },
    createItem({ tool: 'arrow', points: [pt(0, 0), pt(9, 9)], pageNumber: 5 }),
  ];
  const layer = normalizeLayer(rows, 5);
  assert.equal(layer.length, 2, `${layer.length} items kept`);
  assert.equal(normalizeLayer(undefined, 1).length, 0);
  assert.equal(normalizeLayer('nope', 1).length, 0);
  assert.equal(findItem(layer, layer[1].id).tool, 'arrow');
  assert.equal(findItem(layer, 'ink_missing'), null);
  assert.equal(findItem(null, 'x'), null);
});

check('the tool surface matches the rail', () => {
  assert.deepEqual(INK_TOOLS, ['pen', 'highlighter', 'line', 'rectangle', 'ellipse', 'arrow', 'angle', 'polygon', 'text', 'plot']);
  // `plot` is an ink format the scientific calculator writes onto the page: IndexedDB keeps it and the
  // exporter paints it, but it is never picked from the rail, so it stays out of ANNOTATION_TOOLS.
  assert.equal(INK_TOOLS.includes('plot'), true, 'a plotted graph is stored ink');
  assert.equal(ANNOTATION_TOOLS.includes('plot'), false, 'a plotted graph is not a rail tool');
  assert.deepEqual(GEOMETRY_TOOLS, ['angle', 'polygon']);
  assert.deepEqual(CONSTRUCTION_TOOLS, ['parallel', 'perpendicular', 'bisector', 'midpoint']);
  // A construction is answered by the rail but stores an ordinary line, so it must sit in ANNOTATION_TOOLS
  // and stay out of INK_TOOLS — the list that decides what IndexedDB keeps and what the exporter paints.
  for (const tool of CONSTRUCTION_TOOLS) {
    assert.equal(ANNOTATION_TOOLS.includes(tool), true, `${tool} is pickable`);
    assert.equal(INK_TOOLS.includes(tool), false, `${tool} is not its own ink format`);
  }
  for (const tool of GEOMETRY_TOOLS) {
    assert.equal(ANNOTATION_TOOLS.includes(tool), true);
    assert.equal(INK_TOOLS.includes(tool), true);
  }
  assert.equal(PALETTE.length, 6);
  assert.equal(WIDTHS.length, 4);
  assert.ok(PALETTE.every((c) => /^#[0-9a-f]{6}$/.test(c)));
  assert.equal(isTwoPointTool('rectangle'), true);
  assert.equal(isTwoPointTool('arrow'), true);
  assert.equal(isTwoPointTool('pen'), false);
  assert.equal(isTwoPointTool('text'), false);
  assert.equal(isTwoPointTool('angle'), false, 'an angle needs three points, not two');
  assert.equal(isAngleTool('angle'), true);
  assert.equal(isPolygonTool('angle'), false);
  assert.equal(isConstructionTool('bisector'), true);
  assert.equal(toolDefaults('highlighter').opacity, 0.4);
  assert.equal(toolDefaults('nonsense').tool, undefined, 'an unknown tool still gets a usable default');
});

check('an angle and a polygon round-trip through the stored shape', () => {
  const angle = createItem({ tool: 'angle', points: [pt(0, 0), pt(60, 0), pt(42, 42), pt(99, 99)], pageNumber: 3 });
  assert.equal(angle.points.length, 3, 'the vertex and two arms are the whole item');
  assert.deepEqual(normalizeItem(angle, 3), { ...angle, pageNumber: 3 }, 'a stored angle is already canonical');
  assert.equal(normalizeItem({ tool: 'angle', points: [pt(0, 0), pt(10, 10)] }, 1), null, 'two points are not an angle');

  const polygon = createItem({ tool: 'polygon', points: [pt(100, 100), pt(140, 100)], sides: 5, pageNumber: 2 });
  assert.equal(polygon.sides, 5);
  const stored = normalizeItem(polygon, 2);
  assert.equal(stored.sides, 5, 'the side count survives a save and a reload');
  assert.equal(normalizeItem({ tool: 'polygon', points: [pt(5, 5), pt(5, 5)], sides: 6 }, 1), null, 'a drag of no size is no shape');
  assert.equal(normalizeItem({ tool: 'polygon', points: [pt(0, 0), pt(20, 20)], sides: 99 }, 1).sides, 12);
  assert.equal(normalizeItem({ tool: 'polygon', points: [pt(0, 0), pt(20, 20)] }, 1).sides, 6, 'ink written before the sides existed still opens');
});

check('ink bounds and the eraser know the shapes the geometry engine adds', () => {
  const polygon = { id: 'p', tool: 'polygon', pageNumber: 1, color: '#1a73e8', width: 3, opacity: 1, points: [pt(100, 100), pt(140, 100)], sides: 4 };
  const box = itemBounds(polygon);
  // A stored square dragged due east stands on its corner, so its bounds are the diamond, not the drag.
  assert.ok(box.width > 50 && box.width < 85, `the box follows the corners, got ${box.width}`);
  assert.equal(box.x, 100 - box.width / 2, 'and it is centred on the centre');
  assert.equal(hitTest(polygon, pt(140, 100), 8), true, 'the corner that was touched is grabbable');
  assert.equal(hitTest(polygon, pt(100, 138), 8), true, 'the opposite corner too');
  assert.equal(hitTest(polygon, pt(100, 100), 8), false, 'the centre is empty space in a hollow shape');
  assert.equal(itemBounds({ tool: 'polygon', points: [] }).width, 0);

  const angle = { id: 'a', tool: 'angle', pageNumber: 1, color: '#43a047', width: 3, opacity: 1, points: [pt(0, 0), pt(80, 0), pt(56, 56)] };
  assert.equal(hitTest(angle, pt(40, 0), 8), true, 'an arm is part of the angle');
  assert.equal(hitTest(angle, pt(0, 0), 8), true, 'and so is the vertex');
  const arcPoint = pt(18, 18);
  assert.equal(hitTest(angle, arcPoint, 6), true, 'the drawn curve answers to a finger on it');
  assert.equal(hitTest(angle, pt(60, 60), 4), false, 'the middle of the wedge belongs to the worksheet underneath');
});

check('history undoes and redoes in the right order', () => {
  const history = createAnnotationHistory({ limit: 10 });
  const empty = [];
  const one = [createItem({ tool: 'pen', points: [pt(0, 0), pt(1, 1)], pageNumber: 1 })];
  const two = [...one, createItem({ tool: 'pen', points: [pt(5, 5), pt(6, 6)], pageNumber: 1 })];
  assert.equal(history.canUndo(), false);
  history.push({ pageNumber: 1, kind: 'add', before: empty, after: one });
  history.push({ pageNumber: 1, kind: 'add', before: one, after: two });
  assert.equal(history.canUndo(), true);
  assert.equal(history.canRedo(), false);
  assert.deepEqual(history.undo().before, one, 'the newest stroke goes away first');
  assert.deepEqual(history.undo().before, empty);
  assert.equal(history.canUndo(), false);
  assert.deepEqual(history.redo().after, one, 'redo rebuilds in the same order');
  assert.deepEqual(history.redo().after, two);
  assert.equal(history.redo(), null);
  assert.equal(history.depth().redo, 0);
  history.push({ pageNumber: 1, kind: 'add', before: empty, after: one });
  assert.equal(history.depth().redo, 0, 'a new stroke throws away the redo branch');
});

check('history ignores a commit that changed nothing', () => {
  const history = createAnnotationHistory({ limit: 10 });
  const one = [createItem({ tool: 'pen', points: [pt(0, 0), pt(1, 1)], pageNumber: 1 })];
  history.push({ pageNumber: 1, kind: 'move', before: one, after: one.slice() });
  assert.equal(history.canUndo(), false, 'same items, same order');
  history.push({ pageNumber: 1, kind: 'move', before: one, after: [one[0]] });
  assert.equal(history.canUndo(), false, 'same identity in a new array is still no change');
  history.push({ pageNumber: 1, kind: 'move', before: one, after: [] });
  assert.equal(history.canUndo(), true, 'removing an item is a change');
  history.push(null);
  history.push({ kind: 'add', before: [], after: one });
  assert.equal(history.depth().undo, 1, 'an entry without a page number is not recorded');
});

check('amend folds one drag into one undo step', () => {
  const history = createAnnotationHistory({ limit: 10 });
  const start = [createItem({ tool: 'pen', points: [pt(0, 0), pt(9, 9)], pageNumber: 2 })];
  history.push({ pageNumber: 2, kind: 'move', before: start, after: start });
  assert.equal(history.canUndo(), false, 'the first frame of a gesture changes nothing');
  const moved = translateItem(start[0], 1, 0);
  assert.equal(history.amend(2, [moved], 'move'), false, 'there is no entry to amend yet, so the caller pushes');
  history.push({ pageNumber: 2, kind: 'move', before: start, after: [moved] });
  assert.equal(history.depth().undo, 1, 'the drag owns exactly one entry');
  const movedAgain = translateItem(start[0], 2, 0);
  assert.equal(history.amend(2, [movedAgain], 'move'), true);
  assert.equal(history.depth().undo, 1, 'a drag that commits every frame is still one step');
  const entry = history.undo();
  assert.deepEqual(entry.after, [movedAgain], 'redo would return the drag to where the finger left it');
  assert.deepEqual(entry.before, start, 'undo restores the pre-drag page in a single press');
  assert.equal(history.canRedo(), true);
});

check('amend refuses to merge a different page or a different kind', () => {
  const history = createAnnotationHistory({ limit: 10 });
  const item = createItem({ tool: 'pen', points: [pt(0, 0), pt(1, 1)], pageNumber: 1 });
  history.push({ pageNumber: 1, kind: 'add', before: [], after: [item] });
  assert.equal(history.amend(2, [], 'add'), false, 'the next page is its own step');
  assert.equal(history.amend(1, [], 'erase'), false, 'a different tool action is its own step');
  assert.equal(history.depth().undo, 1);
  assert.equal(createAnnotationHistory({ limit: 0 }).canUndo(), false, 'a zero limit is still a usable history');
});

check('history stops at its limit instead of growing forever', () => {
  const history = createAnnotationHistory({ limit: 4 });
  for (let page = 1; page <= 10; page += 1) {
    history.push({ pageNumber: page, kind: 'add', before: [], after: [createItem({ tool: 'pen', points: [pt(0, 0), pt(1, 1)], pageNumber: page })] });
  }
  assert.equal(history.depth().undo, 4, 'the oldest strokes fall off the stack');
  let steps = 0;
  while (history.undo()) steps += 1;
  assert.equal(steps, 4);
});

check('a presentation tool is never ink, so the store refuses it', () => {
  assert.deepEqual(PRESENTATION_TOOLS, ['laser', 'spotlight', 'curtain']);
  for (const tool of PRESENTATION_TOOLS) {
    assert.equal(isPresentationTool(tool), true, `${tool} has to answer as a presentation tool`);
    assert.equal(INK_TOOLS.includes(tool), false, `${tool} must never be an ink tool`);
    assert.equal(ANNOTATION_TOOLS.includes(tool), false, `${tool} owns no stored shape`);
    // The rail is the surface the teacher picks from, and every one of these is pressable there; what makes
    // the promise hold is that no row carrying one of these names survives normalisation into the document.
    assert.equal(normalizeItem({ tool, points: [pt(0, 0), pt(10, 10)] }, 1), null, `${tool} must be dropped by the store`);
  }
  assert.equal(isPresentationTool('pen'), false);
  const pen = { id: 'keep', tool: 'pen', points: [pt(0, 0), pt(4, 4)] };
  const layer = normalizeLayer([pen, { tool: 'laser', points: [pt(1, 1)] }, { tool: 'curtain', points: [pt(2, 2)] }, { tool: 'spotlight', points: [pt(3, 3)] }], 1);
  assert.equal(layer.length, 1, 'a layer of presentation pointers keeps nothing from them');
  assert.equal(layer[0].tool, 'pen', 'and the real ink beside them is untouched');
});

check('the eraser cuts a stroke where it passes and keeps both halves', () => {
  const stroke = { id: 's', tool: 'pen', width: 2, points: [pt(0, 0), pt(100, 0)] };
  let n = 0;
  const left = eraseFromItem(stroke, pt(50, 0), 5, () => `p${(n += 1)}`);
  assert.equal(left.length, 2, 'a wipe through the middle leaves two pieces');
  assert.ok(left.every((piece) => piece.tool === 'pen' && piece.color === stroke.color && piece.width === 2));
  const [a, b] = left;
  assert.ok(Math.max(...a.points.map((p) => p.x)) < 45, 'the left piece stops before the eraser');
  assert.ok(Math.min(...b.points.map((p) => p.x)) > 55, 'the right piece starts after it');
  assert.notEqual(a.id, b.id);
});

check('the eraser leaves untouched ink alone and removes shapes whole', () => {
  const stroke = { id: 's', tool: 'pen', width: 2, points: [pt(0, 0), pt(100, 0)] };
  assert.equal(eraseFromItem(stroke, pt(50, 40), 5), null, 'a wipe beside the stroke changes nothing');
  assert.deepEqual(eraseFromItem(stroke, pt(0, 0), 200), [], 'a wipe larger than the stroke removes it');
  const box = { id: 'r', tool: 'rectangle', width: 2, points: [pt(0, 0), pt(40, 40)] };
  assert.deepEqual(eraseFromItem(box, pt(0, 20), 4), [], 'a shape goes as one piece');
  assert.equal(eraseFromItem(box, pt(20, 20), 4), null, 'the inside of a rectangle is not its outline');
});

check('the eraser end of a stroke trims it instead of splitting it', () => {
  const stroke = { id: 's', tool: 'highlighter', width: 4, points: [pt(0, 0), pt(30, 0), pt(60, 0)] };
  const left = eraseFromItem(stroke, pt(60, 0), 8);
  assert.equal(left.length, 1);
  assert.ok(Math.max(...left[0].points.map((p) => p.x)) < 52);
});

check('shape assist turns rough shapes into neat ones and leaves writing alone', () => {
  let seed = 7;
  const noise = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280 - 0.5) * 3;
  const circle = Array.from({ length: 41 }, (_, i) => {
    const a = (i / 40) * Math.PI * 2;
    return pt(100 + 50 * Math.cos(a) + noise(), 100 + 51 * Math.sin(a) + noise());
  });
  assert.deepEqual(recognizeShape(circle).map((s) => s.tool), ['ellipse']);
  const box = [];
  const edge = (a, b) => {
    for (let i = 0; i < 10; i += 1) box.push(pt(a.x + ((b.x - a.x) * i) / 10 + noise(), a.y + ((b.y - a.y) * i) / 10 + noise()));
  };
  edge(pt(50, 0), pt(100, 0));
  edge(pt(100, 0), pt(100, 80));
  edge(pt(100, 80), pt(0, 80));
  edge(pt(0, 80), pt(0, 0));
  edge(pt(0, 0), pt(50, 0));
  box.push(pt(51, 1));
  assert.deepEqual(recognizeShape(box).map((s) => s.tool), ['rectangle']);
  const level = Array.from({ length: 30 }, (_, i) => pt(i * 5, 10 + noise() * 0.5 + i * 0.1));
  const [line] = recognizeShape(level);
  assert.equal(line.tool, 'line');
  assert.equal(line.points[0].y, line.points[1].y, 'a nearly level line is made exactly level');
  const wave = Array.from({ length: 60 }, (_, i) => pt(i * 3, 20 * Math.sin(i / 3)));
  assert.equal(recognizeShape(wave), null, 'handwriting is never turned into a shape');
  assert.equal(recognizeShape([pt(0, 0), pt(1, 1)]), null);
});

check('every board paper draws inside the board', () => {
  const metric = { width: 960, height: 600 };
  for (const kind of BOARD_PAPERS) {
    const { lines, dots } = paperMarks(kind, metric);
    if (kind === 'plain') assert.equal(lines.length + dots.length, 0);
    else assert.ok(lines.length + dots.length > 0, `${kind} has marks`);
    for (const l of lines) assert.ok(l.x1 >= 0 && l.x2 <= 960 && l.y1 >= 0 && l.y2 <= 600, `${kind} stays on the board`);
  }
});

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} drawing checks passed`);
process.exitCode = failed.length ? 1 : 0;
