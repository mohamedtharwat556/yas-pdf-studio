import { distance, pointWriter } from '../drawing/drawMath.js';
import { polar } from './angle.js';
import { regularPolygonVertices, sideCount } from './primitives.js';

// A regular polygon on a whiteboard is not a template the teacher carries: it is a centre, one corner
// under the finger, and a number of sides. Everything else — the radius, the rotation, the remaining
// corners — follows, so a hexagon drawn at 40 % zoom and one drawn at 250 % are the same object.

export const POLYGON_MIN_SIDES = 3;
export const POLYGON_MAX_SIDES = 12;
export const POLYGON_DEFAULT_SIDES = 6;

export function clampSides(sides) {
  return sideCount(sides, POLYGON_DEFAULT_SIDES, POLYGON_MIN_SIDES, POLYGON_MAX_SIDES);
}

export function isSquareableSides(sides) {
  return clampSides(sides) === 4;
}

export function polygonVertices(center, corner, sides) {
  return regularPolygonVertices(center, corner, clampSides(sides));
}

export function polygonPath(points, map) {
  if (!Array.isArray(points) || points.length < POLYGON_MIN_SIDES) return '';
  const at = pointWriter(map);
  const [first] = points;
  let d = `M ${at(first.x, first.y)}`;
  for (let index = 1; index < points.length; index += 1) {
    d += ` L ${at(points[index].x, points[index].y)}`;
  }
  return `${d} Z`;
}

// Shift is the constraint a teacher can hold with the free hand while drawing: it pulls the polygon to a
// flat side, which is how a "standing" square or hexagon is drawn without a mouse.
export function snapPolygonCorner(center, corner, sides, shift) {
  if (!shift) return corner;
  const radius = Math.max(0.5, distance(center, corner));
  const count = clampSides(sides);
  const step = (Math.PI * 2) / count;
  // A vertex that sits on a multiple of the step gives a shape with a horizontal or vertical side, which
  // is the orientation a board user means by "straight".
  const start = Math.round(Math.atan2(corner.y - center.y, corner.x - center.x) / step) * step;
  return polar(center, radius, start);
}

export function polygonInfo(item) {
  const points = Array.isArray(item?.points) ? item.points : [];
  if (points.length < 2) return null;
  const [center, corner] = points;
  if (![center, corner].every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  if (distance(center, corner) < 0.5) return null;
  const sides = clampSides(item.sides);
  return { center, corner, sides, radius: Math.max(0.5, distance(center, corner)), vertices: polygonVertices(center, corner, sides) };
}

export default { POLYGON_MIN_SIDES, POLYGON_MAX_SIDES, POLYGON_DEFAULT_SIDES, clampSides, polygonVertices, polygonPath, snapPolygonCorner, polygonInfo };
