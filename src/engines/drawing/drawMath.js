import { arcRadiusFor, regularPolygonVertices } from '../geometry/primitives.js';

// All ink lives in PDF user space: one unit is one PDF point of the page as it is displayed, so a
// stroke drawn at 40 % zoom lands in exactly the same place at 250 % and survives a device-pixel
// change. Nothing in this file touches the DOM.
//
// The one thing ink cannot say for itself is where a polygon's corners are: only its centre, the corner
// that was touched and a side count are stored, so the bounds and the hit test derive the rest from the
// same formula the painter uses.

export function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return distance(point, a);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

// Ramer-Douglas-Peucker, unwound with an explicit stack: a slow stroke on a board can carry thousands
// of coalesced points and a recursive version would grow the call stack with it.
export function simplify(points, tolerance = 1.2) {
  if (!Array.isArray(points) || points.length < 3) return (points || []).slice();
  const epsilon = Math.max(0, Number(tolerance) || 0);
  if (epsilon === 0) return points.slice();

  const keep = new Array(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack = [[0, points.length - 1]];

  while (stack.length) {
    const [first, last] = stack.pop();
    let worst = -1;
    let worstDistance = -1;
    for (let i = first + 1; i < last; i += 1) {
      const d = distanceToSegment(points[i], points[first], points[last]);
      if (d > worstDistance) {
        worst = i;
        worstDistance = d;
      }
    }
    if (worst > 0 && worstDistance > epsilon) {
      keep[worst] = true;
      stack.push([first, worst], [worst, last]);
    }
  }

  return points.filter((_, index) => keep[index]);
}

// A freehand stroke is drawn as quadratic curves through the midpoints of its samples: that removes the
// polygonal look without needing a spline solver, and it stays exact for a two-point stroke.
// `map` lets the same geometry be emitted in another coordinate system — PDF export flips and rotates
// every point — so the screen and the printed page can never drift apart by two implementations.
function writePoint(map) {
  if (!map) return (x, y) => `${round(x)} ${round(y)}`;
  return (x, y) => {
    const [mappedX, mappedY] = map(x, y);
    return `${round(mappedX)} ${round(mappedY)}`;
  };
}

// The geometry engine builds arcs and polygons that the exporter also has to draw, so it is handed the
// same point writer instead of a second implementation of "number, space, number".
export function pointWriter(map) {
  return writePoint(map);
}

export function strokePath(points, map) {
  if (!Array.isArray(points) || points.length === 0) return '';
  const at = writePoint(map);
  const [first] = points;
  if (points.length === 1) {
    const only = at(first.x, first.y);
    return `M ${only} L ${only}`;
  }
  if (points.length === 2) return `M ${at(first.x, first.y)} L ${at(points[1].x, points[1].y)}`;

  let d = `M ${at(first.x, first.y)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const current = points[i];
    const next = points[i + 1];
    d += ` Q ${at(current.x, current.y)} ${at((current.x + next.x) / 2, (current.y + next.y) / 2)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${at(last.x, last.y)}`;
  return d;
}

export function rectFromPoints(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

const HEAD_ANGLE = Math.PI / 7;

// Shift is the only modifier a teacher can find with one hand: it squares a rectangle or an ellipse and
// snaps a line or an arrow to the nearest half-quarter turn. The square takes the longer edge, because
// the shorter one is what a horizontal or vertical drag does not have: squaring on `min` would collapse
// a straight-across drag to nothing and the shape would silently never appear.
export function constrainShape(tool, anchor, point, shift) {
  if (!shift) return point;
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  if (tool === 'line' || tool === 'arrow') {
    const step = Math.PI / 4;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    return { x: anchor.x + Math.cos(angle) * length, y: anchor.y + Math.sin(angle) * length };
  }
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: anchor.x + Math.sign(dx || 1) * size, y: anchor.y + Math.sign(dy || 1) * size };
}

// The arrow head is part of the item's own geometry, so it scales with the stroke and needs no SVG
// marker definition, which would have to be duplicated per colour and width.
export function arrowHeadPath(a, b, width, map) {
  const at = writePoint(map);
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const length = Math.max(6, (Number(width) || 2) * 3.4);
  const left = { x: b.x - length * Math.cos(angle - HEAD_ANGLE), y: b.y - length * Math.sin(angle - HEAD_ANGLE) };
  const right = { x: b.x - length * Math.cos(angle + HEAD_ANGLE), y: b.y - length * Math.sin(angle + HEAD_ANGLE) };
  return `M ${at(left.x, left.y)} L ${at(b.x, b.y)} L ${at(right.x, right.y)}`;
}

export function rectPath(box, map) {
  const at = writePoint(map);
  const { x, y, width, height } = box;
  return `M ${at(x, y)} L ${at(x + width, y)} L ${at(x + width, y + height)} L ${at(x, y + height)} Z`;
}

// An ellipse is four cubic segments; KAPPA is the constant that makes the curve touch the box exactly at
// the midpoints of its sides, which is what a browser's <ellipse> draws.
const KAPPA = 0.5523;

export function ellipsePath(box, map) {
  const at = writePoint(map);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rx = (box.width / 2) * KAPPA;
  const ry = (box.height / 2) * KAPPA;
  const right = cx + box.width / 2;
  const left = cx - box.width / 2;
  const bottom = cy + box.height / 2;
  const top = cy - box.height / 2;
  return [
    `M ${at(right, cy)}`,
    `C ${at(right, cy - ry)} ${at(cx + rx, top)} ${at(cx, top)}`,
    `C ${at(cx - rx, top)} ${at(left, cy - ry)} ${at(left, cy)}`,
    `C ${at(left, cy + ry)} ${at(cx - rx, bottom)} ${at(cx, bottom)}`,
    `C ${at(cx + rx, bottom)} ${at(right, cy + ry)} ${at(right, cy)}`,
    'Z',
  ].join(' ');
}

export const TEXT_LINE_HEIGHT = 1.25;

export function textLines(item) {
  return String(item?.text || '').split('\n');
}

function textHeight(item) {
  return textLines(item).length * (Number(item?.fontSize) || 18) * TEXT_LINE_HEIGHT;
}

// The estimate is deliberately rough and shared by the overlay, the exporter and anything that has to find
// room on a page: one width for one string, so a line placed beside a written answer really is beside it.
export function textWidth(item) {
  const size = Number(item?.fontSize) || 18;
  const longest = textLines(item).reduce((max, line) => Math.max(max, line.length), 0);
  return Math.max(size, longest * size * 0.56);
}

export function boundsOf(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function itemBounds(item) {
  if (item?.tool === 'text') {
    const x = Number(item.x) || 0;
    const y = Number(item.y) || 0;
    return { x, y, width: textWidth(item), height: textHeight(item) };
  }
  if (!item || !Array.isArray(item.points) || item.points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  if (item.tool === 'rectangle' || item.tool === 'ellipse' || item.tool === 'plot') {
    return rectFromPoints(item.points[0], item.points[1] || item.points[0]);
  }
  if (item.tool === 'polygon') {
    const vertices = regularPolygonVertices(item.points[0], item.points[1] || item.points[0], item.sides);
    if (vertices.length >= 3) return boundsOf(vertices);
  }
  return boundsOf(item.points);
}

export function hitTest(item, point, tolerance = 8) {
  if (!item || !point) return false;
  const reach = Math.max(0.5, Number(tolerance) || 0);
  if (item.tool === 'text' || item.tool === 'plot') {
    // A graph is grabbed anywhere inside its frame — the curve alone would be a hairline target on a board.
    const box = itemBounds(item);
    return point.x >= box.x - reach && point.x <= box.x + box.width + reach && point.y >= box.y - reach && point.y <= box.y + box.height + reach;
  }
  const points = item.points || [];
  if (points.length === 0) return false;
  if (points.length === 1) return distance(point, points[0]) <= reach + (Number(item.width) || 2) / 2;

  if (item.tool === 'rectangle' || item.tool === 'ellipse') {
    const a = points[0];
    const b = points[1] || points[0];
    if (item.tool === 'ellipse') {
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const rx = Math.max(0.001, Math.abs(b.x - a.x) / 2);
      const ry = Math.max(0.001, Math.abs(b.y - a.y) / 2);
      const normalised = ((point.x - cx) / (rx + reach)) ** 2 + ((point.y - cy) / (ry + reach)) ** 2;
      return normalised <= 1.05;
    }
    const corners = [
      { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
      { x: Math.max(a.x, b.x), y: Math.min(a.y, b.y) },
      { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
      { x: Math.min(a.x, b.x), y: Math.max(a.y, b.y) },
    ];
    for (let i = 0; i < corners.length; i += 1) {
      if (distanceToSegment(point, corners[i], corners[(i + 1) % corners.length]) <= reach) return true;
    }
    return false;
  }

  if (item.tool === 'polygon') {
    const vertices = regularPolygonVertices(points[0], points[1] || points[0], item.sides);
    if (vertices.length >= 3) {
      for (let i = 0; i < vertices.length; i += 1) {
        if (distanceToSegment(point, vertices[i], vertices[(i + 1) % vertices.length]) <= reach) return true;
      }
      return false;
    }
  }

  if (item.tool === 'angle') {
    // The vertex is the handle a teacher grabs and the arc is the part they can see, so either answers;
    // the wedge between them is deliberately not a hit area because it is where the worksheet text lives.
    const [vertex, armA, armB] = points;
    if (distanceToSegment(point, vertex, armA) <= reach || distanceToSegment(point, vertex, armB) <= reach) return true;
    const radius = arcRadiusFor(distance(vertex, armA), distance(vertex, armB));
    return Math.abs(distance(point, vertex) - radius) <= reach;
  }

  const stroke = reach + (Number(item.width) || 2) / 2;
  if (item.tool === 'pen' || item.tool === 'highlighter') {
    for (let i = 1; i < points.length; i += 1) {
      if (distanceToSegment(point, points[i - 1], points[i]) <= stroke) return true;
    }
    return false;
  }
  return distanceToSegment(point, points[0], points[points.length - 1]) <= stroke;
}

// The eraser on a real board takes out what is under it and nothing else: a wipe through the middle of a
// word leaves the two halves standing. Freehand ink is cut where the circle crosses it — the samples are
// first laid at a spacing finer than the circle, so even a long straight run between two samples is cut
// rather than missed — and every piece that is still long enough to see becomes an item of its own.
// Shapes, text and graphs are one object each and go as a whole, which is what a teacher expects of them.
//
// Answers `null` when the item is untouched, `[]` when it is gone, and the surviving pieces otherwise.
export const PARTIAL_ERASE_TOOLS = ['pen', 'highlighter'];

export function eraseFromItem(item, point, radius, makeId) {
  if (!item || !point) return null;
  const reach = Math.max(0.5, Number(radius) || 0);
  if (!PARTIAL_ERASE_TOOLS.includes(item.tool)) return hitTest(item, point, reach) ? [] : null;
  const points = item.points || [];
  const cut = reach + (Number(item.width) || 2) / 2;
  if (points.length === 0) return null;
  if (points.length === 1) return distance(point, points[0]) <= cut ? [] : null;

  const box = boundsOf(points);
  if (point.x < box.x - cut || point.x > box.x + box.width + cut || point.y < box.y - cut || point.y > box.y + box.height + cut) return null;

  const step = Math.max(0.5, reach / 3);
  const dense = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const length = distance(a, b);
    const parts = Math.min(400, Math.ceil(length / step));
    for (let k = 1; k < parts; k += 1) {
      const t = k / parts;
      dense.push({ x: round(a.x + (b.x - a.x) * t), y: round(a.y + (b.y - a.y) * t) });
    }
    dense.push(b);
  }

  let touched = false;
  const runs = [];
  let run = [];
  for (const sample of dense) {
    if (distance(sample, point) <= cut) {
      touched = true;
      if (run.length) runs.push(run);
      run = [];
    } else {
      run.push(sample);
    }
  }
  if (run.length) runs.push(run);
  if (!touched) return null;

  const minimum = Math.max(1, (Number(item.width) || 2) * 0.75);
  const id = typeof makeId === 'function' ? makeId : () => `${item.id}-${Math.random().toString(36).slice(2, 8)}`;
  return runs
    .filter((piece) => piece.length >= 2 && distance(piece[0], piece[piece.length - 1]) + piece.length * 0.01 >= minimum)
    .map((piece) => ({ ...item, id: id(), points: simplify(piece, 0.35) }));
}

export function translateItem(item, dx, dy) {
  if (!item) return item;
  const shift = (point) => ({ ...point, x: point.x + dx, y: point.y + dy });
  if (item.tool === 'text') return { ...item, x: (Number(item.x) || 0) + dx, y: (Number(item.y) || 0) + dy };
  return { ...item, points: (item.points || []).map(shift) };
}

// Resizing stretches the item's own bounds onto the new box, which keeps a rectangle's corner where
// the handle was dragged and scales a freehand stroke proportionally instead of re-sampling it.
export function resizeItem(item, fromBox, toBox) {
  if (!item || !fromBox || !toBox) return item;
  const scaleX = fromBox.width === 0 ? 1 : toBox.width / fromBox.width;
  const scaleY = fromBox.height === 0 ? scaleX : toBox.height / fromBox.height;
  const map = (point) => ({
    x: toBox.x + (point.x - fromBox.x) * scaleX,
    y: toBox.y + (point.y - fromBox.y) * scaleY,
  });
  if (item.tool === 'text') {
    const size = Math.max(6, (Number(item.fontSize) || 18) * Math.max(0.2, Math.min(scaleX, scaleY)));
    return { ...item, x: toBox.x + (item.x - fromBox.x) * scaleX, y: toBox.y + (item.y - fromBox.y) * scaleY, fontSize: round(size) };
  }
  return { ...item, points: (item.points || []).map(map) };
}

// A stroke kept at full sample density is wasted memory and slow to paint, so points that sit within
// half a pixel of each other never make it into the item in the first place.
export function appendPoint(points, point, minDistance = 1) {
  const last = points[points.length - 1];
  if (!last) return [...points, point];
  if (distance(last, point) < minDistance) return points;
  return [...points, point];
}

export function clampToPage(point, metric, padding = 0) {
  const width = Number(metric?.width) || 0;
  const height = Number(metric?.height) || 0;
  return {
    x: Math.max(-padding, Math.min(width + padding, point.x)),
    y: Math.max(-padding, Math.min(height + padding, point.y)),
  };
}

export function round(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export default {
  distance,
  distanceToSegment,
  simplify,
  strokePath,
  rectFromPoints,
  arrowHeadPath,
  constrainShape,
  itemBounds,
  hitTest,
  translateItem,
  resizeItem,
  appendPoint,
  clampToPage,
};
