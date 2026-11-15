import { itemBounds } from '../drawing/index.js';

// The overlay is a box in PDF user space: one unit is one point of the page as it is printed. Screen
// constants therefore have to be divided by the zoom before they can be compared with a coordinate, and
// `unit()` — supplied by the caller — is the only place that does it.
//
// This module holds the geometry of the overlay and nothing else: no React, no state, no document. It is
// the shared vocabulary between the pointer state machine and the painters, so a handle means the same
// thing to the finger and to the ink that gets drawn under it.
export const HANDLE_PX = 13;
export const MIN_SHAPE_PX = 5;
export const MOVE_PX = 3;
export const TEXT_LINE_HEIGHT = 1.25;

export const SHAPE_TOOLS = ['line', 'rectangle', 'ellipse', 'arrow', 'polygon'];
export const AID_TOOLS = ['ruler', 'protractor'];

const CORNER_OPPOSITE = {
  nw: (b) => ({ x: b.x + b.width, y: b.y + b.height }),
  ne: (b) => ({ x: b.x, y: b.y + b.height }),
  sw: (b) => ({ x: b.x + b.width, y: b.y }),
  se: (b) => ({ x: b.x, y: b.y }),
};

// Resizing keeps the corner the finger is not holding pinned, so the box grows away from the hand.
export function oppositeCorner(handle, box) {
  return CORNER_OPPOSITE[handle](box);
}

export function handleAt(box, point, size) {
  const corners = [
    ['nw', box.x, box.y],
    ['ne', box.x + box.width, box.y],
    ['sw', box.x, box.y + box.height],
    ['se', box.x + box.width, box.y + box.height],
  ];
  for (const [name, x, y] of corners) {
    if (Math.abs(point.x - x) <= size && Math.abs(point.y - y) <= size) return name;
  }
  return null;
}

// The selection box is the ink's own bounds plus the reach a finger needs to grab a handle, so a
// hairline stroke still has a box the reader can see and a dot still has one to drag.
export function selectionBox(item, pad) {
  const bounds = itemBounds(item);
  return { x: bounds.x - pad, y: bounds.y - pad, width: bounds.width + pad * 2, height: bounds.height + pad * 2 };
}

export function padFor(item, unit) {
  return unit(5) + (item.tool === 'text' ? 0 : (Number(item.width) || 0) / 2);
}

export function toolDefaultsColor(tool) {
  if (tool === 'angle' || tool === 'bisector') return '#43a047';
  return '#1a73e8';
}
