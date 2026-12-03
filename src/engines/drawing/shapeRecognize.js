import { distance, distanceToSegment, simplify } from './drawMath.js';

// Turning a hand-drawn shape into the shape the teacher meant. A rough line becomes a straight one, a wobbly
// loop a circle or an ellipse, three corners a triangle and four a rectangle. Anything that is not clearly one
// of those stays exactly as it was drawn: a recogniser that guesses turns handwriting into boxes, and a
// teacher who loses one word to it switches it off for good.
//
// The answer is a list of item specs ({ tool, points }) so a triangle can be three straight sides — the
// pen paints curves through its samples and would round the corners off. Nothing here touches the DOM.

function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += distance(points[i - 1], points[i]);
  return total;
}

function box(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

const SNAP_DEGREES = 7;

// A line within a few degrees of level or plumb is straightened all the way: that is the line the teacher
// was trying to draw along the board.
function straighten(a, b) {
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const off = (value) => Math.abs(((angle - value + 540) % 360) - 180);
  if (off(0) <= SNAP_DEGREES || off(180) <= SNAP_DEGREES) return [a, { x: b.x, y: a.y }];
  if (off(90) <= SNAP_DEGREES || off(-90) <= SNAP_DEGREES) return [a, { x: a.x, y: b.y }];
  return [a, b];
}

function sides(corners) {
  return corners.map((corner, index) => ({ tool: 'line', points: [corner, corners[(index + 1) % corners.length]] }));
}

function isAxisAligned(corners) {
  return corners.every((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    const angle = Math.abs((Math.atan2(next.y - corner.y, next.x - corner.x) * 180) / Math.PI) % 90;
    return angle <= 12 || angle >= 78;
  });
}

// The loop is simplified starting wherever the pen landed, which is often half way along a side: that start
// shows up as a "corner" with no turn in it. Corners that do not turn are dropped until every one left does.
function trueCorners(corners) {
  const list = corners.slice();
  let changed = true;
  while (changed && list.length > 3) {
    changed = false;
    for (let i = 0; i < list.length; i += 1) {
      const prev = list[(i - 1 + list.length) % list.length];
      const here = list[i];
      const next = list[(i + 1) % list.length];
      const a = Math.atan2(here.y - prev.y, here.x - prev.x);
      const b = Math.atan2(next.y - here.y, next.x - here.x);
      const turn = Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180);
      if (turn < 28) {
        list.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return list;
}

export function recognizeShape(input) {
  const points = Array.isArray(input) ? input.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)) : [];
  if (points.length < 4) return null;
  const bounds = box(points);
  const diag = Math.hypot(bounds.width, bounds.height);
  const length = pathLength(points);
  if (diag < 12 || length < 16) return null;

  const first = points[0];
  const last = points[points.length - 1];
  const chord = distance(first, last);

  // Open: a line, if every sample sits close to the chord between the two ends.
  if (chord > length * 0.82) {
    let worst = 0;
    for (const p of points) worst = Math.max(worst, distanceToSegment(p, first, last));
    if (worst <= Math.max(2.5, chord * 0.045)) return [{ tool: 'line', points: straighten(first, last) }];
    return null;
  }

  // Closed: the pen came back near where it started.
  if (chord > Math.max(diag * 0.22, 10)) return null;
  const loop = [...points.slice(0, -1), first];

  // An ellipse first: every sample at about the same normalised distance from the middle of the box.
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const rx = Math.max(1, bounds.width / 2);
  const ry = Math.max(1, bounds.height / 2);
  let drift = 0;
  for (const p of loop) drift += Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1);
  drift /= loop.length;

  const corners = trueCorners(simplify(loop, diag * 0.075).slice(0, -1));

  if (drift < 0.09 && corners.length >= 4) {
    // Nearly round is round: the teacher drawing a circle never quite manages one.
    if (Math.abs(bounds.width - bounds.height) <= Math.max(bounds.width, bounds.height) * 0.16) {
      const r = (bounds.width + bounds.height) / 4;
      return [{ tool: 'ellipse', points: [{ x: cx - r, y: cy - r }, { x: cx + r, y: cy + r }] }];
    }
    return [{ tool: 'ellipse', points: [{ x: bounds.x, y: bounds.y }, { x: bounds.x + bounds.width, y: bounds.y + bounds.height }] }];
  }

  if (corners.length === 3) return sides(corners);
  if (corners.length === 4) {
    if (isAxisAligned(corners)) {
      return [{ tool: 'rectangle', points: [{ x: bounds.x, y: bounds.y }, { x: bounds.x + bounds.width, y: bounds.y + bounds.height }] }];
    }
    return sides(corners);
  }
  return null;
}

export default recognizeShape;
