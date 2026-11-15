import { distance } from '../drawing/drawMath.js';
import { segmentsOf, normalizeDirection, directionGap } from './snap.js';
import { angleInfo } from './angle.js';

// These are the four constructions a teacher actually performs on a board: a parallel, a perpendicular,
// an angle bisector and a midpoint. Each one reads its input from the ink that is already on the page and
// hands back plain endpoints, so the result is stored as an ordinary line: it erases, undoes, moves and
// exports like every other stroke, with no second ink format behind it.

const HALF = Math.PI / 2;

function finite(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function unit(source) {
  const dx = source.b.x - source.a.x;
  const dy = source.b.y - source.a.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return { x: 0, y: 0, length: 0, angle: 0 };
  return { x: dx / length, y: dy / length, length, angle: Math.atan2(dy, dx) };
}

// The new line is centred on the point the teacher touched and borrows the length of the one it follows,
// because a parallel that is a third of the original reads as a mistake rather than as a construction.
export function parallelThrough(source, point, length = null) {
  if (!source || !finite(point)) return null;
  const { x, y, angle, length: own } = unit(source);
  const reach = (Number(length) > 0 ? Number(length) : own) / 2;
  if (!(reach > 0)) return null;
  return {
    a: { x: point.x - x * reach, y: point.y - y * reach },
    b: { x: point.x + x * reach, y: point.y + y * reach },
    angle: normalizeDirection(angle),
  };
}

export function perpendicularThrough(source, point, length = null) {
  if (!source || !finite(point)) return null;
  const { x, y, angle, length: own } = unit(source);
  const reach = (Number(length) > 0 ? Number(length) : own) / 2;
  if (!(reach > 0)) return null;
  // Rotating the unit vector by a quarter turn is the whole construction; cos/sin of the angle would give
  // the same answer with two more chances to get the sign wrong.
  const nx = -y;
  const ny = x;
  return {
    a: { x: point.x - nx * reach, y: point.y - ny * reach },
    b: { x: point.x + nx * reach, y: point.y + ny * reach },
    angle: normalizeDirection(angle + HALF),
  };
}

export function footOfPerpendicular(source, point) {
  if (!source || !finite(point)) return null;
  const dx = source.b.x - source.a.x;
  const dy = source.b.y - source.a.y;
  const lengthSq = dx * dx + dy * dy;
  if (!(lengthSq > 0)) return null;
  const t = ((point.x - source.a.x) * dx + (point.y - source.a.y) * dy) / lengthSq;
  return { x: source.a.x + t * dx, y: source.a.y + t * dy };
}

// "Drop a perpendicular from this point" is the other thing a schoolbook does with a set square: the line
// is drawn from the point to the foot and carried a little past it so the right-angle mark is visible.
export function perpendicularFromPoint(source, point, overshoot = 0.18) {
  const foot = footOfPerpendicular(source, point);
  if (!foot) return null;
  const dx = foot.x - point.x;
  const dy = foot.y - point.y;
  const extra = Math.max(8, distance(point, foot) * overshoot);
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return null;
  return {
    a: point,
    b: { x: foot.x + (dx / length) * extra, y: foot.y + (dy / length) * extra },
    angle: normalizeDirection(Math.atan2(dy, dx)),
  };
}

export function angleBisector(item, reach = null) {
  const info = item && item.tool === 'angle' ? angleInfo(item) : null;
  if (!info) return null;
  const length = Number(reach) > 0 ? Number(reach) : Math.max(info.lengthA, info.lengthB) * 0.9;
  const end = {
    x: info.vertex.x + Math.cos(info.bisector) * length,
    y: info.vertex.y + Math.sin(info.bisector) * length,
  };
  return { a: info.vertex, b: end, angle: normalizeDirection(info.bisector), degrees: info.degrees };
}

// Two arms picked by hand are enough for a bisector, and the common case on a board is an angle that was
// never marked as one: vertex under the finger, then the two points that open it.
export function bisectorFromPoints(vertex, armA, armB, reach = null) {
  const info = angleInfo({ points: [vertex, armA, armB] });
  if (!info) return null;
  return angleBisector({ tool: 'angle', points: [vertex, armA, armB] }, reach);
}

export function perpendicularBisector(segment, ratio = 0.6) {
  if (!segment || !finite(segment.a) || !finite(segment.b)) return null;
  const length = distance(segment.a, segment.b);
  if (!(length > 0)) return null;
  const middle = { x: (segment.a.x + segment.b.x) / 2, y: (segment.a.y + segment.b.y) / 2 };
  const reach = (length * ratio) / 2;
  return perpendicularThrough(segment, middle, reach * 2);
}

// The tick a student draws to say "these two halves are equal" is a short mark across the segment, square
// to it, sitting on its middle.
export function midpointTick(segment, length = 14) {
  if (!segment || !finite(segment.a) || !finite(segment.b)) return null;
  if (!(distance(segment.a, segment.b) > 0)) return null;
  const middle = { x: (segment.a.x + segment.b.x) / 2, y: (segment.a.y + segment.b.y) / 2 };
  return perpendicularThrough(segment, middle, Math.max(6, Number(length) || 14));
}

// A rectangle is four references at once, so the picker works on edges rather than whole items and the
// teacher can build off any side they touch.
export function referenceSegments(items = [], exceptId = null) {
  const list = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.id === exceptId) continue;
    for (const segment of segmentsOf(item)) {
      if (!(distance(segment.a, segment.b) > 2)) continue;
      list.push({ ...segment, itemId: item.id ?? null, tool: item.tool ?? null });
    }
  }
  return list;
}

export function nearestSegment(point, segments = [], reach = 16) {
  if (!finite(point) || !(reach > 0)) return null;
  let best = null;
  for (const segment of segments) {
    const dx = segment.b.x - segment.a.x;
    const dy = segment.b.y - segment.a.y;
    const lengthSq = dx * dx + dy * dy;
    if (!(lengthSq > 0)) continue;
    const t = Math.max(0, Math.min(1, ((point.x - segment.a.x) * dx + (point.y - segment.a.y) * dy) / lengthSq));
    const gap = Math.hypot(point.x - (segment.a.x + t * dx), point.y - (segment.a.y + t * dy));
    if (gap > reach) continue;
    if (!best || gap < best.gap) best = { ...segment, gap, t };
  }
  return best;
}

export function isParallel(first, second, toleranceDeg = 1) {
  if (!first || !second) return false;
  return directionGap(unit(first).angle, unit(second).angle) <= (toleranceDeg * Math.PI) / 180;
}

export function isPerpendicular(first, second, toleranceDeg = 1) {
  if (!first || !second) return false;
  return directionGap(unit(first).angle + HALF, unit(second).angle) <= (toleranceDeg * Math.PI) / 180;
}

export default {
  unit,
  parallelThrough,
  perpendicularThrough,
  footOfPerpendicular,
  perpendicularFromPoint,
  angleBisector,
  bisectorFromPoints,
  perpendicularBisector,
  midpointTick,
  referenceSegments,
  nearestSegment,
  isParallel,
  isPerpendicular,
};
