import { distance, pointWriter } from '../drawing/drawMath.js';
import { arcRadiusFor } from './primitives.js';

// Angles are measured in the same display space as the ink: x grows right, y grows down, one unit is one
// PDF point of the page as the reader sees it. That makes atan2 positive clockwise, which is exactly what
// a teacher watching the board calls the inside of an angle, so no sign is ever flipped on the way to the
// screen or the file.

const MIN_ARM = 6;

// A cubic Bézier reproduces a circular arc closely only for a quarter turn or less, so longer arcs are
// chopped before the control points are computed.
const MAX_ARC_STEP = Math.PI / 2;

export function normalizeTurn(radians) {
  let angle = Number(radians) || 0;
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle <= -Math.PI) angle += Math.PI * 2;
  return angle;
}

export function directionOfArm(vertex, arm) {
  return Math.atan2(arm.y - vertex.y, arm.x - vertex.x);
}

function armLength(vertex, arm) {
  return Math.max(MIN_ARM, distance(vertex, arm));
}

// The arc is drawn the short way round, because the reflex angle is not what a schoolbook marks with a
// single curve. `sweep` keeps its sign so the arc passes through the wedge the two arms enclose.
export function angleBetween(vertex, armA, armB) {
  const from = directionOfArm(vertex, armA);
  const to = directionOfArm(vertex, armB);
  const sweep = normalizeTurn(to - from);
  const turning = Math.abs(sweep) > Math.PI ? Math.PI - Math.abs(sweep) : Math.abs(sweep);
  return {
    vertex,
    armA,
    armB,
    from,
    to,
    sweep: turning,
    bisector: from + sweep / 2,
    degrees: (turning * 180) / Math.PI,
    lengthA: armLength(vertex, armA),
    lengthB: armLength(vertex, armB),
  };
}

// The curve has to sit inside the shorter arm: an arc wider than the arm is clipped by the page and the
// label lands off the sheet. The formula itself lives in `primitives.js`, because the finger that grabs
// the angle has to hit the very same circle the exporter paints.
export function arcRadius(angle) {
  return arcRadiusFor(angle.lengthA, angle.lengthB);
}

export function polar(center, radius, radians) {
  return { x: center.x + radius * Math.cos(radians), y: center.y + radius * Math.sin(radians) };
}

// One arc as a run of cubic segments, written through the same `map` the exporter uses so the printed
// curve cannot drift from the drawn one. SVG's own elliptical arc is deliberately not used: pdf-lib has
// no arc operator, and two implementations of the same curve is how the screen and the file diverge.
export function arcPath(center, radius, from, sweep, map) {
  if (!(radius > 0) || !Number.isFinite(sweep) || sweep === 0) return '';
  const at = pointWriter(map);
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / MAX_ARC_STEP));
  const step = sweep / steps;
  // 4/3 · tan(θ/4) is the constant that makes a cubic hit the circle at its midpoint.
  const control = (4 / 3) * Math.tan(step / 4);
  let d = `M ${at(center.x + radius * Math.cos(from), center.y + radius * Math.sin(from))}`;
  for (let index = 0; index < steps; index += 1) {
    const a0 = from + index * step;
    const a1 = a0 + step;
    const p0 = polar(center, radius, a0);
    const p1 = polar(center, radius, a1);
    const c0 = { x: p0.x - radius * Math.sin(a0) * control, y: p0.y + radius * Math.cos(a0) * control };
    const c1 = { x: p1.x + radius * Math.sin(a1) * control, y: p1.y - radius * Math.cos(a1) * control };
    d += ` C ${at(c0.x, c0.y)} ${at(c1.x, c1.y)} ${at(p1.x, p1.y)}`;
  }
  return d;
}

// A degree read off a board is written with a plain "53°": the digits and the sign live inside the WinAnsi
// repertoire, so the number that reaches the PDF stays real text a student can select.
export function angleLabel(angle) {
  return `${Math.round(angle.degrees)}°`;
}

// The number is sized from its own arc rather than stored on the item: that way a note can never be
// written into the PDF at a size the screen did not show, and the digits stay readable at any zoom because
// they are points of the sheet, not pixels of the display.
export function angleLabelSize(radius) {
  return Math.max(9, Math.min(18, radius * 0.62));
}

// A PDF has no "middle anchor, centred on the glyph box" the way SVG does, so the number is placed by its
// baseline: the point below is already the baseline both painters draw on, lift included.
export const ANGLE_LABEL_LIFT = 0.34;

export function angleLabelPoint(angle, radius) {
  const reach = radius + Math.max(8, radius * 0.55);
  const point = polar(angle.vertex, reach, angle.bisector);
  return { x: point.x, y: point.y };
}

// The whole stored item: three points — vertex, first arm, second arm — resolved into everything both
// painters need. Bad ink produces null instead of a NaN path, which is how a half-deleted item stays
// harmless on screen and in the file.
export function angleInfo(item) {
  const points = Array.isArray(item?.points) ? item.points : [];
  if (points.length < 3) return null;
  const [vertex, armA, armB] = points;
  if (![vertex, armA, armB].every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  const angle = angleBetween(vertex, armA, armB);
  if (!(angle.degrees > 0.5)) return null;
  const radius = arcRadius(angle);
  const fontSize = angleLabelSize(radius);
  const labelPoint = angleLabelPoint(angle, radius);
  return {
    ...angle,
    radius,
    label: angleLabel(angle),
    fontSize,
    labelPoint,
    baseline: { x: labelPoint.x, y: labelPoint.y + fontSize * ANGLE_LABEL_LIFT },
  };
}

// The rays are extended to the arc only when they are shorter than it, so a wide angle never loses its
// curve behind a truncated arm.
export function anglePath(item, map) {
  const info = angleInfo(item);
  if (!info) return '';
  const at = pointWriter(map);
  const reach = (arm, length) => polar(info.vertex, length, directionOfArm(info.vertex, arm));
  const armOf = (arm, length) => {
    const end = reach(arm, length);
    return `M ${at(info.vertex.x, info.vertex.y)} L ${at(end.x, end.y)}`;
  };
  const length = Math.max(info.radius, Math.min(info.lengthA, info.lengthB));
  const arms = `${armOf(info.armA, length)} ${armOf(info.armB, length)}`;
  const arc = arcPath(info.vertex, info.radius, info.from, info.sweep, map);
  return arc ? `${arms} ${arc}` : arms;
}

export default { normalizeTurn, directionOfArm, angleBetween, arcRadius, polar, arcPath, angleLabel, angleLabelSize, angleLabelPoint, angleInfo, anglePath };
