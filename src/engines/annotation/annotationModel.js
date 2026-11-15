import { round } from '../drawing/drawMath.js';
import { clampSides } from '../geometry/shapes.js';
import { createId } from '../../utils/id.js';

export const ANNOTATION_TOOLS = [
  'select',
  'pen',
  'highlighter',
  'line',
  'rectangle',
  'ellipse',
  'arrow',
  'angle',
  'polygon',
  'parallel',
  'perpendicular',
  'bisector',
  'midpoint',
  'text',
  'eraser',
];

// The two lists are not the same thing: an interaction tool can be picked from the rail without owning a
// stored shape. A construction answers to the rail and then commits an ordinary line, so a parallel keeps
// erasing, moving, undoing and exporting exactly like a line the teacher drew themselves — and a document
// saved in Phase 03 still opens with no migration at all.
export const INK_TOOLS = ['pen', 'highlighter', 'line', 'rectangle', 'ellipse', 'arrow', 'angle', 'polygon', 'text', 'plot'];
export const GEOMETRY_TOOLS = ['angle', 'polygon'];
export const CONSTRUCTION_TOOLS = ['parallel', 'perpendicular', 'bisector', 'midpoint'];

// Presentation tools are picked from the same rail as the pens but they are not ink: a laser light, a
// spotlight and a curtain are ways of pointing at the sheet, not marks on it. They are deliberately absent
// from INK_TOOLS, so an item carrying one of these names is refused by the store and can never reach a
// saved PDF — which is exactly the rule the product promises: temporary tools stay out of the file.
export const PRESENTATION_TOOLS = ['laser', 'spotlight', 'curtain'];

// Colours are chosen for a projector in a lit room, and white is kept for dark slides.
export const PALETTE = ['#111111', '#e53935', '#1a73e8', '#43a047', '#f9a825', '#ffffff'];

// Stroke widths are PDF points, so they keep their relative thickness at every zoom level.
export const WIDTHS = [1.5, 3, 6, 12];

const TOOL_DEFAULTS = {
  pen: { color: '#111111', width: 3, opacity: 1 },
  highlighter: { color: '#f9a825', width: 14, opacity: 0.4 },
  line: { color: '#1a73e8', width: 3, opacity: 1 },
  rectangle: { color: '#1a73e8', width: 3, opacity: 1 },
  ellipse: { color: '#1a73e8', width: 3, opacity: 1 },
  arrow: { color: '#e53935', width: 4, opacity: 1 },
  angle: { color: '#43a047', width: 3, opacity: 1 },
  polygon: { color: '#1a73e8', width: 3, opacity: 1, sides: 6 },
  parallel: { color: '#1a73e8', width: 3, opacity: 1 },
  perpendicular: { color: '#1a73e8', width: 3, opacity: 1 },
  bisector: { color: '#43a047', width: 3, opacity: 1 },
  midpoint: { color: '#e53935', width: 3, opacity: 1 },
  text: { color: '#111111', width: 3, opacity: 1, fontSize: 22 },
  plot: { color: '#1a73e8', width: 2, opacity: 1, fontSize: 14 },
  eraser: { color: '#111111', width: 3, opacity: 1 },
};

export function toolDefaults(tool) {
  return TOOL_DEFAULTS[tool] || TOOL_DEFAULTS.pen;
}

export function isTwoPointTool(tool) {
  return tool === 'line' || tool === 'rectangle' || tool === 'ellipse' || tool === 'arrow';
}

export function isAngleTool(tool) {
  return tool === 'angle';
}

export function isPolygonTool(tool) {
  return tool === 'polygon';
}

export function isConstructionTool(tool) {
  return CONSTRUCTION_TOOLS.includes(tool);
}

export function isPresentationTool(tool) {
  return PRESENTATION_TOOLS.includes(tool);
}

// An angle stores three points — the vertex first — and a polygon stores its centre, the corner that was
// under the finger and how many sides it has. Everything else about either shape is derived at paint time,
// so a resize or a move cannot leave a stale arc behind.
export function createItem({ tool, points = [], text = '', x, y, fontSize, color, width, opacity, sides, expr, domain, range, xStep, yStep, breaks, pageNumber }) {
  const defaults = toolDefaults(tool);
  const base = {
    id: createId('ink'),
    tool,
    pageNumber: Number.isFinite(pageNumber) ? pageNumber : null,
    color: color || defaults.color,
    width: Number.isFinite(width) ? width : defaults.width,
    opacity: Number.isFinite(opacity) ? opacity : defaults.opacity,
    createdAt: Date.now(),
  };
  if (tool === 'text') {
    return {
      ...base,
      x: round(Number(x) || 0),
      y: round(Number(y) || 0),
      text: String(text || ''),
      fontSize: round(Number(fontSize) || defaults.fontSize),
    };
  }
  const stored = { ...base, points: points.map((point) => ({ x: round(point.x), y: round(point.y) })) };
  // The primitives are trimmed where they are created, so the copy in memory and the copy read back from
  // IndexedDB are the same object graph; history compares arrays by identity and needs that to hold.
  if (tool === 'angle') stored.points = stored.points.slice(0, 3);
  if (tool === 'polygon') {
    stored.points = stored.points.slice(0, 2);
    stored.sides = clampSides(sides ?? defaults.sides);
  }
  if (tool === 'plot') {
    // The first two points are the frame's corners and the rest are the curve's samples in display space;
    // the maths window travels with them so the axes can be re-laid after a resize without re-evaluating.
    stored.expr = String(expr || '').trim();
    stored.domain = numberPair(domain, [-10, 10]);
    stored.range = numberPair(range, [-1, 1]);
    const xs = positiveStep(xStep);
    const ys = positiveStep(yStep);
    if (xs) stored.xStep = xs;
    if (ys) stored.yStep = ys;
    stored.breaks = (Array.isArray(breaks) ? breaks : []).filter((index) => Number.isInteger(index) && index >= 0 && index < stored.points.length - 2);
    stored.fontSize = round(Number(fontSize) || defaults.fontSize);
  }
  return stored;
}

function validPoint(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function numberPair(value, fallback) {
  const a = Number(Array.isArray(value) ? value[0] : NaN);
  const b = Number(Array.isArray(value) ? value[1] : NaN);
  if (Number.isFinite(a) && Number.isFinite(b) && b > a) return [round(a), round(b)];
  return [...fallback];
}

function positiveStep(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? round(number) : null;
}

function clamp(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

export function normalizeItem(raw, pageNumber) {
  if (!raw || typeof raw !== 'object') return null;
  if (!INK_TOOLS.includes(raw.tool)) return null;
  const tool = raw.tool;
  const defaults = toolDefaults(tool);
  const page = Number.isFinite(raw.pageNumber) ? raw.pageNumber : pageNumber;
  // An item that already left this function is stored in its canonical shape, so re-normalising it hands
  // back the same object. History compares arrays by identity and needs that to see an untouched page.
  if (raw.__normalised === true && raw.pageNumber === page) return raw;
  const color = /^#[0-9a-f]{6}$/i.test(String(raw.color || '')) ? String(raw.color) : defaults.color;
  const width = clamp(Number(raw.width), defaults.width, 0.5, 120);
  const opacity = clamp(Number(raw.opacity), defaults.opacity, 0.05, 1);
  const id = typeof raw.id === 'string' && raw.id ? raw.id : createId('ink');

  if (tool === 'text') {
    const x = Number(raw.x);
    const y = Number(raw.y);
    const text = String(raw.text || '');
    if (!Number.isFinite(x) || !Number.isFinite(y) || text.trim() === '') return null;
    return normalise({ id, tool, pageNumber: page, color, width, opacity, x, y, text, fontSize: clamp(raw.fontSize, defaults.fontSize, 6, 400), createdAt: Number(raw.createdAt) || Date.now() });
  }

  const points = (Array.isArray(raw.points) ? raw.points : []).filter(validPoint).map((point) => ({
    x: Number(point.x),
    y: Number(point.y),
  }));
  if (points.length === 0) return null;
  if (isTwoPointTool(tool) && points.length < 2) return null;
  let kept = points;
  if (tool === 'angle') {
    // The vertex is the first point and the two arms are the next two; anything past them is a gesture that
    // was recorded wrongly, and an angle cannot be drawn from fewer than three points.
    if (points.length < 3) return null;
    kept = points.slice(0, 3);
  }
  if (tool === 'polygon') {
    if (points.length < 2) return null;
    if (Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) < 0.5) return null;
  }
  if (tool === 'plot' && points.length < 2) return null;
  const item = { id, tool, pageNumber: page, color, width, opacity, points: kept, createdAt: Number(raw.createdAt) || Date.now() };
  if (tool === 'polygon') item.sides = clampSides(raw.sides);
  if (tool === 'plot') {
    item.expr = String(raw.expr || '').trim();
    item.domain = numberPair(raw.domain, [-10, 10]);
    item.range = numberPair(raw.range, [-1, 1]);
    const xs = positiveStep(raw.xStep);
    const ys = positiveStep(raw.yStep);
    if (xs) item.xStep = xs;
    if (ys) item.yStep = ys;
    item.breaks = (Array.isArray(raw.breaks) ? raw.breaks : []).filter((index) => Number.isInteger(index) && index >= 0 && index < kept.length - 2);
    item.fontSize = clamp(raw.fontSize, defaults.fontSize, 6, 400);
  }
  return normalise(item);
}

// The marker is deliberately non-enumerable: IndexedDB only clones own enumerable properties, so the flag
// never reaches storage and every item read back is re-normalised exactly once.
function normalise(item) {
  Object.defineProperty(item, '__normalised', { value: true, enumerable: false });
  return item;
}

export function normalizeLayer(items, pageNumber) {
  return (Array.isArray(items) ? items : []).map((item) => normalizeItem(item, pageNumber)).filter(Boolean);
}

export function findItem(items, id) {
  return (items || []).find((item) => item && item.id === id) || null;
}

export default {
  ANNOTATION_TOOLS,
  INK_TOOLS,
  GEOMETRY_TOOLS,
  CONSTRUCTION_TOOLS,
  PRESENTATION_TOOLS,
  PALETTE,
  WIDTHS,
  createItem,
  normalizeItem,
  normalizeLayer,
  findItem,
  toolDefaults,
  isTwoPointTool,
  isAngleTool,
  isPolygonTool,
  isConstructionTool,
  isPresentationTool,
};
