#!/usr/bin/env node
// Deterministic checks for the DOM-free Phase 05 geometry engine: angles, polygons, snapping,
// constructions and the true-scale aids. Run with `npm run check:geometry`.
import assert from 'node:assert/strict';
import { angleBetween, angleInfo, angleLabel, angleLabelPoint, anglePath, arcPath, arcRadius, polar, normalizeTurn } from '../src/engines/geometry/angle.js';
import { clampSides, polygonInfo, polygonPath, polygonVertices, snapPolygonCorner } from '../src/engines/geometry/shapes.js';
import { DIRECTION_TOLERANCE, directionGap, intersectionsOfSegments, magnetPoint, nearestCandidate, referenceDirections, segmentsOf, snapCandidates, snapDirection, snapToGrid } from '../src/engines/geometry/snap.js';
import { angleBisector, footOfPerpendicular, isParallel, isPerpendicular, midpointTick, nearestSegment, parallelThrough, perpendicularBisector, perpendicularFromPoint, perpendicularThrough, referenceSegments, unit } from '../src/engines/geometry/construct.js';
import { GRID_SPACINGS, PT_PER_CM, RULER_CM, cmToPt, gridLines, protractorMarks, rulerTicks } from '../src/engines/geometry/overlays.js';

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
const near = (a, b, epsilon = 1e-6) => Math.abs(a - b) <= epsilon;
const identityMap = (x, y) => [x, y];
const numbers = (path) => (String(path).match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi) || []).map(Number);
let serial = 0;
// Two pieces of ink with the same id are one object to the snap engine, so every test item needs its own.
const item = (tool, points, extra) => ({ id: `${tool}-${(serial += 1)}`, tool, points, ...extra });

check('a square corner measures ninety degrees and a flat one a hundred and eighty', () => {
  const right = angleBetween(pt(0, 0), pt(10, 0), pt(0, 10));
  assert.ok(near(right.degrees, 90, 1e-9), `got ${right.degrees}`);
  const flat = angleBetween(pt(0, 0), pt(-10, 0), pt(10, 0));
  assert.ok(near(flat.degrees, 180, 1e-9), `a straight angle is the one a student is told is 180, got ${flat.degrees}`);
});

check('the 3-4-5 triangle carries the angles the mark scheme expects', () => {
  const at = angleBetween(pt(0, 0), pt(4, 0), pt(0, 3));
  assert.ok(near(at.degrees, 90, 1e-9));
  const oppositeShort = angleBetween(pt(4, 0), pt(0, 0), pt(0, 3));
  assert.equal(angleLabel(oppositeShort), '37°', '36.87° is said as 37 on the board');
});

check('an angle is always the inside of the wedge, never the reflex', () => {
  const wide = angleBetween(pt(0, 0), pt(10, 0), pt(0, -10));
  assert.ok(near(wide.degrees, 90, 1e-9), `the reflex side would read 270, got ${wide.degrees}`);
  assert.ok(near(normalizeTurn((3 * Math.PI) / 2), -Math.PI / 2), 'turns wrap into the half-open range');
});

check('the arc is the shorter sweep and its label sits on the bisector', () => {
  const angle = angleBetween(pt(100, 100), pt(160, 100), pt(100, 140));
  assert.ok(near(Math.abs(angle.sweep), Math.PI / 2, 1e-9));
  assert.ok(near(angle.bisector, Math.PI / 4, 1e-9), 'the wedge between east and south is at 45° down-right');
  const label = angleLabelPoint(angle, 20);
  assert.ok(label.x > 100 && label.y > 100, 'the number belongs inside the opening, not outside it');
});

check('the arc radius follows the shorter arm and never runs away', () => {
  const short = arcRadius(angleBetween(pt(0, 0), pt(30, 0), pt(0, 300)));
  const long = arcRadius(angleBetween(pt(0, 0), pt(600, 0), pt(0, 600)));
  assert.ok(short <= 30, `a curve wider than its arm is clipped, got ${short}`);
  assert.ok(long <= 44, `a giant angle does not get a giant arc, got ${long}`);
});

check('an arc is written as cubic segments that stay on the circle', () => {
  const center = pt(50, 50);
  const radius = 24;
  const path = arcPath(center, radius, 0, Math.PI * 0.9, identityMap);
  const values = numbers(path);
  assert.ok(!/NaN|Infinity/.test(path), 'a curve with a NaN in it is an invisible curve');
  assert.equal(values[0], 74, 'the arc starts on the circle at angle 0');
  assert.equal((path.match(/C/g) || []).length, 2, 'a sweep past a quarter turn needs another segment');
  for (let i = 0; i < values.length; i += 2) {
    const gap = Math.hypot(values[i] - 50, values[i + 1] - 50);
    // Only the endpoints of each cubic are guaranteed on the circle; control points are not, so the check
    // reads the pairs that follow an M or the last two numbers of every C.
    assert.ok(Number.isFinite(gap));
  }
  const onCircle = [values.slice(0, 2), ...path.split('C').slice(1).map((chunk) => numbers(chunk).slice(-2))];
  for (const pair of onCircle) {
    assert.ok(near(Math.hypot(pair[0] - 50, pair[1] - 50), radius, 0.01), `an arc endpoint drifted to ${Math.hypot(pair[0] - 50, pair[1] - 50)}`);
  }
});

check('a tiny or broken angle produces nothing instead of a bad path', () => {
  assert.equal(angleInfo(item('angle', [pt(0, 0), pt(10, 0)])), null, 'three points are the whole definition');
  assert.equal(angleInfo(item('angle', [pt(0, 0), pt(10, 0), pt(NaN, 4)])), null);
  assert.equal(angleInfo(item('angle', [pt(0, 0), pt(10, 0), pt(20, 0)])), null, 'a straight angle marks nothing');
  assert.equal(anglePath(item('angle', [pt(0, 0), pt(10, 0)]), identityMap), '');
});

check('an angle path draws both arms and the curve between them', () => {
  const path = anglePath(item('angle', [pt(40, 40), pt(120, 40), pt(40, 110)]), identityMap);
  assert.equal((path.match(/M/g) || []).length, 3, 'two arms and the head of the arc');
  assert.ok(path.includes('C'), 'the curve is real geometry, not a straight chord');
  assert.ok(!/NaN/.test(path));
});

check('polygon sides are clamped to what a schoolbook shape can be', () => {
  assert.equal(clampSides(2), 3);
  assert.equal(clampSides(20), 12);
  assert.equal(clampSides('five'), 6, 'a broken number falls back to the hexagon the tool starts on');
  assert.equal(clampSides(5), 5);
});

check('a hexagon keeps the corner under the finger and the radius of the drag', () => {
  const center = pt(100, 100);
  const corner = pt(140, 100);
  const vertices = polygonVertices(center, corner, 6);
  assert.equal(vertices.length, 6);
  assert.ok(near(vertices[0].x, 140, 1e-9) && near(vertices[0].y, 100, 1e-9), 'the shape starts where the teacher let go');
  for (const vertex of vertices) assert.ok(near(Math.hypot(vertex.x - 100, vertex.y - 100), 40, 1e-6));
  assert.ok(near(Math.hypot(vertices[1].x - vertices[0].x, vertices[1].y - vertices[0].y), 40, 1e-6), 'a hexagon side equals its radius');
});

check('a rotated polygon is still regular and shift lays a side flat', () => {
  const dragged = pt(100 + 30 * Math.cos(0.4), 100 + 30 * Math.sin(0.4));
  const free = polygonVertices(pt(100, 100), dragged, 5);
  const squared = snapPolygonCorner(pt(100, 100), dragged, 5, true);
  assert.notDeepEqual(squared, dragged, 'the constraint moved the corner');
  assert.equal(polygonVertices(pt(100, 100), squared, 5).length, 5);
  assert.equal(free.every((vertex) => near(Math.hypot(vertex.x - 100, vertex.y - 100), 30, 1e-6)), true);
  const flat = snapPolygonCorner(pt(100, 100), pt(131, 102), 4, true);
  assert.ok(near(flat.y, 100, 1e-9), 'a square dragged roughly east gets a horizontal side');
});

check('a polygon path closes and survives the export mapping', () => {
  const vertices = polygonVertices(pt(0, 0), pt(10, 0), 3);
  const path = polygonPath(vertices, identityMap);
  assert.ok(path.endsWith(' Z'), 'an unclosed triangle is an open one');
  assert.equal((path.match(/L/g) || []).length, 2);
  const flipped = polygonPath(vertices, (x, y) => [x, -y]);
  assert.notEqual(flipped, path, 'the exporter asks for the same triangle upside down and gets it');
  assert.deepEqual(
    numbers(flipped),
    numbers(path)
      .map((value, index) => (index % 2 === 1 ? -value : value))
      // The path prints minus zero as zero, so the expectation has to say the same thing the string does.
      .map((value) => (value === 0 ? 0 : value)),
    'every point is mapped and none is re-invented'
  );
  assert.equal(polygonPath(vertices.slice(0, 2), identityMap), '', 'a two-point shape is not a polygon');
  assert.equal(polygonInfo(item('polygon', [pt(0, 0), pt(0, 0)], { sides: 6 })), null, 'a zero drag is nothing');
});

check('real ink publishes the points a construction needs', () => {
  const rectangle = item('rectangle', [pt(10, 10), pt(110, 60)]);
  const candidates = snapCandidates([rectangle]);
  const kinds = candidates.map((candidate) => candidate.kind).sort();
  assert.equal(candidates.length, 9, 'four corners, four edges and a centre');
  assert.equal(kinds.filter((kind) => kind === 'vertex').length, 4);
  assert.equal(kinds.filter((kind) => kind === 'center').length, 1);
  assert.ok(candidates.some((candidate) => candidate.x === 60 && candidate.y === 35));
});

check('freehand ink and notes offer nothing to snap to', () => {
  const candidates = snapCandidates([
    item('pen', [pt(5, 5), pt(50, 50), pt(90, 20)]),
    item('highlighter', [pt(1, 1), pt(80, 80)]),
    { id: 't', tool: 'text', x: 20, y: 30, text: 'hello' },
  ]);
  assert.equal(candidates.length, 0, 'a squiggle is not a geometric object');
});

check('an ellipse offers its centre and a line offers its middle', () => {
  const candidates = snapCandidates([item('ellipse', [pt(0, 0), pt(60, 40)]), item('line', [pt(0, 100), pt(40, 100)])]);
  assert.ok(candidates.some((candidate) => candidate.kind === 'center' && candidate.x === 30 && candidate.y === 20));
  assert.ok(candidates.some((candidate) => candidate.kind === 'midpoint' && candidate.x === 20 && candidate.y === 100));
  assert.equal(candidates.filter((candidate) => candidate.kind === 'endpoint').length, 2);
});

check('two crossing segments produce their intersection once', () => {
  const cross = intersectionsOfSegments({ a: pt(0, 0), b: pt(10, 10) }, { a: pt(0, 10), b: pt(10, 0) });
  assert.deepEqual(cross, { x: 5, y: 5 });
  assert.equal(intersectionsOfSegments({ a: pt(0, 0), b: pt(10, 0) }, { a: pt(0, 5), b: pt(10, 5) }), null, 'parallel lines never meet');
  assert.equal(intersectionsOfSegments({ a: pt(0, 0), b: pt(1, 0) }, { a: pt(50, -1), b: pt(50, 1) }), null, 'the crossing is off the end of the drawn segment');
  const rectangle = snapCandidates([item('line', [pt(0, 0), pt(20, 20)]), item('line', [pt(0, 20), pt(20, 0)])]);
  assert.equal(rectangle.filter((candidate) => candidate.kind === 'intersection').length, 1);
});

check('a corner of one shape and an edge of another are both catchable', () => {
  const candidates = snapCandidates([item('rectangle', [pt(0, 0), pt(100, 60)]), item('line', [pt(50, -20), pt(50, 80)])]);
  assert.ok(candidates.some((candidate) => candidate.kind === 'intersection' && candidate.x === 50 && candidate.y === 0));
  assert.equal(segmentsOf(item('rectangle', [pt(0, 0), pt(100, 60)])).length, 4, 'every side of a rectangle is a reference');
});

check('the nearest point inside the radius wins and ties go to the stronger geometry', () => {
  const candidates = snapCandidates([item('rectangle', [pt(0, 0), pt(100, 100)]), item('ellipse', [pt(90, 90), pt(110, 110)])]);
  const caught = nearestCandidate(pt(98, 98), candidates, 14);
  assert.ok(caught, 'a corner 2 points away is caught');
  assert.equal(caught.kind, 'vertex', 'a real corner beats the centre of an ellipse that happens to sit on it');
  assert.equal(nearestCandidate(pt(300, 300), candidates, 14), null, 'nothing far away is snapped');
});

check('an object snap outranks the grid and the grid answers when nothing is near', () => {
  const candidates = snapCandidates([item('line', [pt(0, 0), pt(40, 40)])]);
  const onObject = magnetPoint(pt(21, 19), { candidates, radius: 14, grid: 20 });
  assert.deepEqual(onObject.point, { x: 20, y: 20 }, 'the midpoint is the truth, not the nearest grid node');
  assert.equal(onObject.snap.kind, 'midpoint');
  const onGrid = magnetPoint(pt(68, 72), { candidates, radius: 14, grid: 10 });
  assert.equal(onGrid.snap, null, 'nothing is close enough to be geometry');
  assert.deepEqual(onGrid.point, { x: 70, y: 70 });
  assert.equal(onGrid.grid, true);
  assert.deepEqual(magnetPoint(pt(68, 72), { candidates: [], radius: 14, grid: 0 }).point, { x: 68, y: 72 }, 'with both off the finger gets exactly what it said');
  assert.deepEqual(snapToGrid(pt(23, 31), 10), { x: 20, y: 30 });
  assert.deepEqual(snapToGrid(pt(23, 31), 0), { x: 23, y: 31 }, 'a grid of no size is no grid');
});

check('a drag that is roughly parallel becomes exactly parallel', () => {
  const source = item('line', [pt(0, 0), pt(100, 20)]);
  const directions = referenceDirections([source]);
  assert.equal(directions.length, 1);
  const anchor = pt(50, 50);
  // Twenty degrees away from a line that runs at eleven: under the ten-degree tolerance, so it is meant
  // to be caught, and a teacher who lets go has no idea how far off they were.
  const dragged = pt(anchor.x + 150 * Math.cos(0.35), anchor.y + 150 * Math.sin(0.35));
  const snapped = snapDirection(anchor, dragged, directions, (10 * Math.PI) / 180);
  assert.notDeepEqual(snapped, dragged);
  assert.ok(isParallel({ a: anchor, b: snapped }, { a: source.points[0], b: source.points[1] }, 1e-6), 'the committed line is the parallel, not a near miss');
  const untouched = snapDirection(pt(0, 0), pt(10, 100), directions, DIRECTION_TOLERANCE);
  assert.deepEqual(untouched, { x: 10, y: 100 }, 'outside the tolerance the teacher keeps their line');
});

check('the perpendicular magnet is the same rule turned a quarter', () => {
  const directions = referenceDirections([item('line', [pt(0, 0), pt(80, 0)])]);
  const dragged = pt(0, -40.5);
  const snapped = snapDirection(pt(0, 0), dragged, directions, (3 * Math.PI) / 180, Math.PI / 2);
  assert.ok(near(snapped.x, 0, 1e-9), 'north stays north after the snap');
  assert.ok(near(Math.hypot(snapped.x, snapped.y), Math.hypot(dragged.x, dragged.y), 1e-9), 'the snap rotates, it does not shrink');
  assert.equal(directionGap(0, Math.PI), 0, 'a direction is a half-turn, not a full one');
});

check('a parallel runs through the point touched and borrows the length', () => {
  const source = { a: pt(0, 0), b: pt(60, 0) };
  const built = parallelThrough(source, pt(20, 50));
  assert.ok(isParallel(built, source));
  assert.ok(near(Math.hypot(built.b.x - built.a.x, built.b.y - built.a.y), 60, 1e-9), 'a parallel a third as long reads as a mistake');
  assert.ok(near(built.a.y, 50) && near(built.b.y, 50), 'it passes through the finger');
  assert.ok(near((built.a.x + built.b.x) / 2, 20, 1e-9), 'and is centred where it was touched');
});

check('a perpendicular is square to its source in both senses', () => {
  const source = { a: pt(0, 0), b: pt(40, 20) };
  const built = perpendicularThrough(source, pt(10, 10));
  assert.ok(isPerpendicular(built, source, 1e-6));
  assert.equal(isParallel(built, source, 5), false);
  const own = unit(source);
  assert.ok(near(own.length, Math.hypot(40, 20), 1e-9));
});

check('dropping a perpendicular lands on the foot and carries past it', () => {
  const source = { a: pt(0, 0), b: pt(100, 0) };
  assert.deepEqual(footOfPerpendicular(source, pt(37, 25)), { x: 37, y: 0 });
  const dropped = perpendicularFromPoint(source, pt(37, 25));
  assert.ok(isPerpendicular(dropped, source, 1e-6));
  assert.ok(near(dropped.a.x, 37) && near(dropped.a.y, 25), 'it starts at the point, not at the line');
  // y grows downwards on the sheet, so a point below the line is dropped upwards and the tail ends past
  // the far side of it: that overshoot is what makes the right-angle mark visible.
  assert.ok(dropped.b.y < -0.5, `the tail should cross the line, it stopped at ${dropped.b.y}`);
  assert.equal(footOfPerpendicular({ a: pt(5, 5), b: pt(5, 5) }, pt(1, 1)), null, 'a dot has no perpendicular');
});

check('a bisector cuts the angle into two equal halves', () => {
  const angle = item('angle', [pt(0, 0), pt(60, 0), pt(42, 42)]);
  const built = angleBisector(angle);
  assert.ok(built);
  const vertex = pt(0, 0);
  const left = angleBetween(vertex, pt(60, 0), built.b).degrees;
  const right = angleBetween(vertex, built.b, pt(42, 42)).degrees;
  assert.ok(near(left, right, 1e-6), `${left} against ${right}`);
  assert.ok(near(left, 22.5, 1e-6), 'the 45° wedge is cut to two 22.5° halves');
  assert.equal(angleBisector(item('line', [pt(0, 0), pt(10, 10)])), null);
});

check('the perpendicular bisector squares the middle of a segment', () => {
  const segment = { a: pt(0, 0), b: pt(80, 0) };
  const built = perpendicularBisector(segment);
  assert.ok(isPerpendicular(built, segment, 1e-6));
  assert.ok(near((built.a.x + built.b.x) / 2, 40, 1e-9));
  assert.ok(near((built.a.y + built.b.y) / 2, 0, 1e-9), 'it crosses at the midpoint');
  const tick = midpointTick(segment);
  assert.ok(isPerpendicular(tick, segment, 1e-6));
  assert.ok(near(Math.hypot(tick.b.x - tick.a.x, tick.b.y - tick.a.y), 14, 1e-9), 'the equality mark is a short tick, not a full construction');
});

check('the construction picker finds the edge actually touched', () => {
  const rectangle = item('rectangle', [pt(0, 0), pt(100, 40)]);
  const lines = referenceSegments([rectangle, item('pen', [pt(5, 5), pt(90, 90)])]);
  assert.equal(lines.length, 4, 'the freehand stroke is not a reference');
  const bottom = nearestSegment(pt(50, 41), lines, 16);
  assert.ok(bottom);
  assert.ok(near(bottom.a.y, 40) && near(bottom.b.y, 40), 'the finger grabbed the bottom edge');
  assert.equal(nearestSegment(pt(50, 80), lines, 16), null, 'a line 40 points away is not under the finger');
  assert.equal(referenceSegments([item('line', [pt(1, 1), pt(2, 1)])]).length, 0, 'a two-point stub cannot define a direction');
});

check('centimetres are the points they have always been', () => {
  assert.ok(near(PT_PER_CM, 28.346456692913385, 1e-12));
  assert.ok(near(cmToPt(1), PT_PER_CM));
  assert.ok(near(cmToPt(0), 0));
  const grid = gridLines(595, 842, 20);
  assert.equal(grid.vertical.length, 29, 'a grid line is not drawn on the far edge');
  assert.equal(grid.horizontal.length, 41);
  assert.equal(gridLines(0, 842, 20).vertical.length, 0, 'a page with no width has no grid');
  for (const entry of GRID_SPACINGS) assert.ok(entry.pt > 0 && entry.labelKey.startsWith('ws.grid.'));
});

check('the ruler is a real fifteen centimetres and the protractor a real half turn', () => {
  const ticks = rulerTicks();
  assert.equal(ticks.length, RULER_CM * 10 + 1);
  assert.equal(ticks[0].at, 0);
  assert.equal(ticks[10].label, '1', 'the first centimetre is the one that says 1');
  assert.equal(ticks[150].at, cmToPt(15));
  assert.equal(ticks.filter((tick) => tick.major).length, 16);
  assert.equal(ticks.filter((tick) => tick.medium).length, 15, 'the half-centimetre marks sit between the numbered ones');
  const marks = protractorMarks(110);
  assert.equal(marks.marks.length, 37);
  assert.equal(marks.marks[0].degrees, 0);
  assert.equal(marks.marks[marks.marks.length - 1].degrees, 180);
  assert.ok(near(marks.marks[18].to.x, 0, 1e-9) && marks.marks[18].to.y < 0, 'ninety degrees is straight up, not straight down');
  assert.ok(near(Math.hypot(marks.marks[0].from.x, marks.marks[0].from.y), 110, 1e-9));
  assert.equal(marks.marks.filter((mark) => mark.label).length, 19);
  assert.deepEqual(protractorMarks(0), { marks: [], radius: 0, step: 0 });
});

check('no geometry path ever carries a NaN, whatever the ink holds', () => {
  const broken = [pt(NaN, 4), pt(Infinity, 0), pt(0, 0), pt(30, 40)];
  assert.equal(anglePath(item('angle', broken), identityMap), '');
  assert.equal(polygonPath(polygonVertices(pt(0, 0), pt(20, 20), 6), (x, y) => [x, -y]).includes('NaN'), false);
  for (const tool of ['rectangle', 'ellipse', 'polygon']) {
    const candidates = snapCandidates([item(tool, [broken[3], pt(50, 60)])]);
    assert.equal(candidates.some((candidate) => !Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)), false);
  }
});

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} geometry checks passed`);
process.exitCode = failed.length ? 1 : 0;
