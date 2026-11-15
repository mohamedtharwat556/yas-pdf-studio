import { distance, rectFromPoints } from '../drawing/drawMath.js';
import { polygonVertices } from './shapes.js';

// Snapping is what turns a wobbly drag into "the diagonal of that rectangle" on a board touched with a
// finger: the geometry that already exists on the page publishes its own key points, and the pointer is
// pulled to the nearest one inside a small radius. Everything here is pure so the radius, the priority
// and the tie-breaks can be tested without a document.

export const SNAP_RADIUS_PX = 14;

// A freehand stroke is not a geometric object, so it never offers a snap point: a pen squiggle must not
// outrank the corner of a square the teacher drew next to it.
const REFERENCE_TOOLS = ['line', 'arrow', 'rectangle', 'ellipse', 'polygon', 'angle'];

const PRIORITY = { endpoint: 0, vertex: 0, intersection: 1, midpoint: 2, center: 3 };

function finite(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function push(candidates, point, kind, source) {
  if (!finite(point)) return;
  candidates.push({ x: point.x, y: point.y, kind, itemId: source?.id ?? null, tool: source?.tool ?? null });
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function segmentsOf(item) {
  if (!item || !REFERENCE_TOOLS.includes(item.tool)) return [];
  const points = Array.isArray(item.points) ? item.points.filter(finite) : [];
  if (points.length < 2) return [];
  if (item.tool === 'rectangle') {
    const box = rectFromPoints(points[0], points[points.length - 1]);
    const corners = [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
      { x: box.x, y: box.y + box.height },
    ];
    return corners.map((corner, index) => ({ a: corner, b: corners[(index + 1) % corners.length] }));
  }
  if (item.tool === 'polygon') {
    const info = polygonVertices(points[0], points[1], item.sides);
    return info.map((corner, index) => ({ a: corner, b: info[(index + 1) % info.length] }));
  }
  if (item.tool === 'angle') {
    const [vertex, armA, armB] = points;
    return [{ a: vertex, b: armA }, { a: vertex, b: armB }];
  }
  return [{ a: points[0], b: points[points.length - 1] }];
}

export function intersectionsOfSegments(first, second) {
  const [p, q] = [first.a, first.b];
  const [r, s] = [second.a, second.b];
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const ex = s.x - r.x;
  const ey = s.y - r.y;
  const denominator = dx * ey - dy * ex;
  // Parallel, and a segment of zero length, have no single crossing to offer.
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
  const t = ((r.x - p.x) * ey - (r.y - p.y) * ex) / denominator;
  const u = ((r.x - p.x) * dy - (r.y - p.y) * dx) / denominator;
  const onSegment = (value) => value >= -1e-6 && value <= 1 + 1e-6;
  if (!onSegment(t) || !onSegment(u)) return null;
  return { x: p.x + t * dx, y: p.y + t * dy };
}

export function snapCandidates(items = []) {
  const list = Array.isArray(items) ? items.filter((item) => item && REFERENCE_TOOLS.includes(item.tool)) : [];
  const candidates = [];
  const segments = [];

  for (const item of list) {
    const points = Array.isArray(item.points) ? item.points.filter(finite) : [];
    const own = segmentsOf(item);
    segments.push(...own.map((segment) => ({ ...segment, itemId: item.id ?? null })));

    if (item.tool === 'ellipse') {
      const box = rectFromPoints(points[0], points[points.length - 1]);
      push(candidates, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 'center', item);
      continue;
    }
    if (item.tool === 'polygon') {
      push(candidates, points[0], 'center', item);
      for (const corner of own.map((segment) => segment.a)) push(candidates, corner, 'vertex', item);
      continue;
    }
    if (item.tool === 'angle') {
      const [vertex, armA, armB] = points;
      push(candidates, vertex, 'endpoint', item);
      push(candidates, armA, 'endpoint', item);
      push(candidates, armB, 'endpoint', item);
      continue;
    }
    if (item.tool === 'rectangle') {
      const box = rectFromPoints(points[0], points[points.length - 1]);
      const corners = [
        { x: box.x, y: box.y },
        { x: box.x + box.width, y: box.y },
        { x: box.x + box.width, y: box.y + box.height },
        { x: box.x, y: box.y + box.height },
      ];
      for (const corner of corners) push(candidates, corner, 'vertex', item);
      for (let index = 0; index < corners.length; index += 1) {
        push(candidates, midpoint(corners[index], corners[(index + 1) % corners.length]), 'midpoint', item);
      }
      push(candidates, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 'center', item);
      continue;
    }
    const [a, b] = [points[0], points[points.length - 1]];
    push(candidates, a, 'endpoint', item);
    push(candidates, b, 'endpoint', item);
    push(candidates, midpoint(a, b), 'midpoint', item);
  }

  // Intersections are O(n²) over the segments already on the page. A worksheet carries dozens, not
  // thousands, and the result is cached per gesture by the caller, so the cost stays invisible.
  for (let i = 0; i < segments.length; i += 1) {
    for (let j = i + 1; j < segments.length; j += 1) {
      if (segments[i].itemId && segments[i].itemId === segments[j].itemId) continue;
      const cross = intersectionsOfSegments(segments[i], segments[j]);
      if (cross) push(candidates, cross, 'intersection', null);
    }
  }

  return candidates;
}

export function nearestCandidate(point, candidates = [], radius = SNAP_RADIUS_PX) {
  if (!finite(point) || !(radius > 0)) return null;
  let best = null;
  for (const candidate of candidates) {
    if (!finite(candidate)) continue;
    const gap = distance(point, candidate);
    if (gap > radius) continue;
    if (!best || gap < best.gap - 0.01 || (Math.abs(gap - best.gap) <= 0.01 && PRIORITY[candidate.kind] < PRIORITY[best.kind])) {
      best = { ...candidate, gap };
    }
  }
  return best;
}

export function snapToGrid(point, size) {
  const step = Number(size);
  if (!finite(point) || !(step > 0)) return point;
  return { x: Math.round(point.x / step) * step, y: Math.round(point.y / step) * step };
}

// Object snaps are geometry; a grid is only a habit. When both are available the real point wins, and the
// grid answers only where there is nothing to catch.
export function magnetPoint(point, { candidates = [], radius = SNAP_RADIUS_PX, grid = 0 } = {}) {
  const caught = nearestCandidate(point, candidates, radius);
  if (caught) return { point: { x: caught.x, y: caught.y }, snap: caught, grid: false };
  if (grid > 0) return { point: snapToGrid(point, grid), snap: null, grid: true };
  return { point, snap: null, grid: false };
}

// Directions are half-turns: a line pointing east and one pointing west are the same direction, so the
// magnet for a parallel line never depends on which end the teacher dragged first.
export function normalizeDirection(radians) {
  let angle = Number(radians) || 0;
  while (angle < 0) angle += Math.PI;
  while (angle >= Math.PI) angle -= Math.PI;
  return angle;
}

export function referenceDirections(items = [], exceptId = null) {
  const seen = new Set();
  const directions = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.id === exceptId) continue;
    for (const segment of segmentsOf(item)) {
      const angle = normalizeDirection(Math.atan2(segment.b.y - segment.a.y, segment.b.x - segment.a.x));
      const key = angle.toFixed(3);
      if (seen.has(key)) continue;
      seen.add(key);
      directions.push(angle);
    }
  }
  return directions;
}

export const DIRECTION_TOLERANCE = (5 * Math.PI) / 180;

// Two lines are the same direction a half-turn apart, so the gap between them is measured modulo π and
// never exceeds a quarter turn.
export function directionGap(a, b) {
  let diff = (a - b) % Math.PI;
  if (diff < 0) diff += Math.PI;
  const gap = Math.min(diff, Math.PI - diff);
  // Modulo hands back -0 for an exact half-turn, and a caller that compares the answer with a tolerance
  // strictly would read it as a different number from 0.
  return gap > 0 ? gap : 0;
}

// While a construction is dragged near an existing line it goes magnetic: the pointer is rotated onto the
// parallel (or the perpendicular, which is the same rule a quarter turn on) before the shape is committed.
// The result keeps the side the finger is on, or the line would flip through its own anchor.
export function snapDirection(anchor, point, directions = [], tolerance = DIRECTION_TOLERANCE, offset = 0) {
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return point;
  const dragged = Math.atan2(dy, dx);
  let best = null;
  for (const direction of directions) {
    const wanted = direction + offset;
    const gap = directionGap(dragged, wanted);
    if (!(gap <= tolerance)) continue;
    if (!best || gap < best.gap) best = { wanted, gap };
  }
  if (!best) return point;
  // The gap above is modulo π, so it cannot say which way along the line the finger is: the cosine does,
  // and without it a line dragged leftwards would be committed pointing rightwards.
  const flip = Math.cos(dragged - best.wanted) < 0 ? Math.PI : 0;
  return {
    x: anchor.x + Math.cos(best.wanted + flip) * length,
    y: anchor.y + Math.sin(best.wanted + flip) * length,
  };
}

export default {
  SNAP_RADIUS_PX,
  DIRECTION_TOLERANCE,
  segmentsOf,
  intersectionsOfSegments,
  snapCandidates,
  nearestCandidate,
  snapToGrid,
  magnetPoint,
  normalizeDirection,
  directionGap,
  referenceDirections,
  snapDirection,
};
