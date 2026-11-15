// This module is deliberately importable from the drawing maths without creating a cycle: it carries no
// dependency of its own, not even on `drawMath`. Both the geometry engine and the ink bounds need the same
// corners of a regular polygon and the same arc on an angle, and two formulas for one shape is how a
// selection box stops fitting the stroke inside it.

export const ARC_MIN_RADIUS = 9;
export const ARC_MAX_RADIUS = 44;

export function polygonRadius(center, corner) {
  return Math.hypot(corner.x - center.x, corner.y - center.y);
}

export function polygonStartAngle(center, corner) {
  return Math.atan2(corner.y - center.y, corner.x - center.x);
}

export function sideCount(sides, fallback = 6, min = 3, max = 12) {
  const number = Math.round(Number(sides));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

// The first corner is the one the finger let go on, so the shape keeps the tilt it was drawn with.
export function regularPolygonVertices(center, corner, sides) {
  if (!center || !corner) return [];
  const radius = polygonRadius(center, corner);
  if (!(radius > 0)) return [];
  const start = polygonStartAngle(center, corner);
  const count = sideCount(sides);
  const step = (Math.PI * 2) / count;
  const points = [];
  for (let index = 0; index < count; index += 1) {
    const angle = start + index * step;
    points.push({ x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) });
  }
  return points;
}

// The curve of a marked angle has to be the same size whether it is being hit-tested with a finger or
// drawn into a PDF, and both only know the two arms.
export function arcRadiusFor(lengthA, lengthB) {
  const shorter = Math.min(Math.max(6, Number(lengthA) || 0), Math.max(6, Number(lengthB) || 0));
  return Math.max(ARC_MIN_RADIUS, Math.min(ARC_MAX_RADIUS, shorter * 0.3));
}

export default { polygonRadius, polygonStartAngle, sideCount, regularPolygonVertices, arcRadiusFor, ARC_MIN_RADIUS, ARC_MAX_RADIUS };
