import { createItem } from './annotationModel.js';
import { itemBounds, textWidth, TEXT_LINE_HEIGHT } from '../drawing/drawMath.js';
import { computePlot } from '../scientific/plot.js';

// A calculator answer is written where a teacher would write it: under the last thing on the page, inside
// the margins, and never on top of something. Everything about the position is measured with the same bounds
// the overlay draws and the exporter paints with, so the spot chosen here is the spot the file gets.

const MIN_MARGIN = 24;
const MAX_MARGIN = 72;
const COLUMNS = 3;
const DEFAULT_FONT_SIZE = 22;

function marginFor(width) {
  return Math.min(MAX_MARGIN, Math.max(MIN_MARGIN, width * 0.06));
}

// The only thing that makes a line break on a page is a line break: the note overlay puts one tspan per
// "\n" and the exporter prints the same way, so a long answer has to be split before it is stored. Splitting
// here, with the same width estimate the overlay measures with, is what keeps a wrapped block from running
// off the right edge of the sheet.
export function wrapText({ text, fontSize = DEFAULT_FONT_SIZE, maxWidth = Infinity }) {
  const size = Number(fontSize) || DEFAULT_FONT_SIZE;
  const limit = Number(maxWidth);
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = '';
  for (const word of words) {
    const trial = current ? `${current} ${word}` : word;
    if (!current || textWidth({ text: trial, fontSize: size }) <= limit) {
      current = trial;
      continue;
    }
    // A single word wider than the column is kept whole and gets its own row: breaking "1.4285714286" down
    // the middle would put a number on the sheet that no learner can read back.
    lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  return lines;
}

// One description of the block, used for the height it occupies and the width it must not exceed.
function blockOf({ metric, text, fontSize }) {
  const width = Number(metric?.width) || 0;
  const height = Number(metric?.height) || 0;
  const size = Number(fontSize) || DEFAULT_FONT_SIZE;
  const margin = width ? marginFor(width) : MIN_MARGIN;
  const maxWidth = Math.max(24, width - margin * 2);
  const lines = wrapText({ text, fontSize: size, maxWidth });
  const span = lines.reduce((widest, line) => Math.max(widest, textWidth({ text: line, fontSize: size })), 0);
  const lineHeight = size * TEXT_LINE_HEIGHT;
  return {
    width,
    height,
    margin,
    maxWidth,
    size,
    lineHeight,
    lines,
    span: Math.min(span, maxWidth),
    band: Math.max(1, lines.length) * lineHeight,
    gap: Math.max(4, lineHeight * 0.35),
  };
}

// The lowest point a line may start at, given how tall that line is and how much room the page keeps bare.
function fits(bottom, band, height, margin) {
  return bottom + band <= height - margin;
}

function columnBase(existing, left, span, margin, gap) {
  let bottom = margin;
  for (const item of existing) {
    const bounds = itemBounds(item);
    // Ink that does not reach across this column has no say in where the column's next line starts, which is
    // what lets a page that is full down the left still take an answer down the right.
    if (bounds.x + bounds.width < left || bounds.x > left + span) continue;
    const candidate = bounds.y + bounds.height + gap;
    if (candidate > bottom) bottom = candidate;
  }
  return bottom;
}

const MAX_DETOURS = 24;

// Of two spots that both work, the one higher up the page wins, and a tie goes to the column further left:
// a sheet is read top to bottom and left to right, so that is the order its answers should arrive in.
function nearer(current, candidate) {
  if (!current) return candidate;
  if (candidate.y < current.y) return candidate;
  if (candidate.y === current.y && candidate.x < current.x) return candidate;
  return current;
}

// A worksheet is not blank paper: the question text is already where a teacher would not want an answer. The
// printed boxes are stepped over one line at a time, the same way a hand moves past the lines of a question
// to find the white space under it. Returns null when the column has no clear band left, which is the signal
// to try the next column rather than to print through the text.
function clearY({ x, band, span, from, printed, height, margin, gap }) {
  let y = from;
  for (let attempt = 0; attempt < MAX_DETOURS; attempt += 1) {
    if (!fits(y, band, height, margin)) return null;
    const clash = printed.find(
      (rect) => rect.x < x + span && rect.x + rect.width > x && rect.y < y + band && rect.y + rect.height > y,
    );
    if (!clash) return y;
    y = clash.y + clash.height + gap;
  }
  return null;
}

export function nextTextSpot({ metric, text, fontSize = DEFAULT_FONT_SIZE, existing = [], printed = [] }) {
  const block = blockOf({ metric, text, fontSize });
  if (!block.width || !block.height) return { x: MIN_MARGIN + 12, y: MIN_MARGIN + 12, lines: block.lines };
  const step = (block.width - block.margin * 2) / COLUMNS;
  const boxes = Array.isArray(printed) ? printed : [];

  // Answers read as one running column of work, so the column the last answer started is offered the next
  // line before any other: only a column with no clear band left sends the search across the sheet.
  const last = existing.reduce(
    (acc, item) => (item.tool === 'text' && (!acc || (item.createdAt || 0) >= (acc.createdAt || 0)) ? item : acc),
    null,
  );
  if (last) {
    const x = Math.min(Math.max(last.x, block.margin), Math.max(block.margin, block.width - block.margin - block.span));
    const from = columnBase(existing, x, block.span, block.margin, block.gap);
    const clear = clearY({
      x,
      band: block.band,
      span: block.span,
      from,
      printed: boxes,
      height: block.height,
      margin: block.margin,
      gap: block.gap,
    });
    if (clear !== null) return { x, y: clear, lines: block.lines };
  }

  let chosen = null;
  let fallback = null;
  let lowest = null;
  for (let column = 0; column < COLUMNS; column += 1) {
    // A line is never allowed to start so far right that it runs off the page: the wrap above already put
    // the extra rows below, and a clipped answer is worse than a crowded one.
    const x = Math.min(block.margin + column * step, Math.max(block.margin, block.width - block.margin - block.span));
    const from = columnBase(existing, x, block.span, block.margin, block.gap);
    const clear = clearY({
      x,
      band: block.band,
      span: block.span,
      from,
      printed: boxes,
      height: block.height,
      margin: block.margin,
      gap: block.gap,
    });
    if (clear !== null) chosen = nearer(chosen, { x, y: clear });
    // A column with no clear band left is still usable — but only after every column has been looked at,
    // because a sheet printed solid down the left nearly always has paper on the right.
    if (fits(from, block.band, block.height, block.margin)) fallback = nearer(fallback, { x, y: from });
    lowest = nearer(lowest, { x, y: from });
  }
  if (chosen) return { x: chosen.x, y: chosen.y, lines: block.lines };
  // The page has text everywhere, so the answer goes where only ink is in the way.
  if (fallback) return { x: fallback.x, y: fallback.y, lines: block.lines };
  // Nothing fits any more, so the lowest-free column is used and the line is pulled up until it is at least
  // wholly on the page. Overlapping a crowded page is recoverable by dragging; an off-page answer is not.
  const y = Math.min(lowest.y, Math.max(block.margin, block.height - block.margin - block.band));
  return { x: lowest.x, y, lines: block.lines };
}

// One funnel from "the panel has an answer" to "the page has ink": the item is made with the same defaults
// the note tool uses, placed by the rule above, and handed back for the caller to commit.
export function createTextLine({ pageNumber, metric, text, style = {}, existing = [], printed = [] }) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const fontSize = Number(style.fontSize) || DEFAULT_FONT_SIZE;
  const spot = nextTextSpot({ metric, text: clean, fontSize, existing, printed });
  return createItem({
    tool: 'text',
    text: (spot.lines || [clean]).join('\n'),
    x: spot.x,
    y: spot.y,
    fontSize,
    color: style.color,
    pageNumber,
  });
}

const PLOT_GAP = 10;

// A graph takes the same search a written answer takes — under the last ink, past the printed boxes, inside
// the margins — but its band is a whole frame rather than a line, so the box is measured before the search
// and clamped to whatever paper is left.
export function nextPlotSpot({ metric, plotWidth, plotHeight, existing = [], printed = [] }) {
  const width = Number(metric?.width) || 0;
  const height = Number(metric?.height) || 0;
  if (!width || !height) return { x: MIN_MARGIN + 12, y: MIN_MARGIN + 12, width: plotWidth, height: plotHeight };
  const margin = marginFor(width);
  const span = Math.max(24, Math.min(plotWidth, width - margin * 2));
  const band = Math.max(24, Math.min(plotHeight, height - margin * 2));
  const step = (width - margin * 2) / COLUMNS;
  const boxes = Array.isArray(printed) ? printed : [];

  let chosen = null;
  let fallback = null;
  let lowest = null;
  for (let column = 0; column < COLUMNS; column += 1) {
    const x = Math.min(margin + column * step, Math.max(margin, width - margin - span));
    const from = columnBase(existing, x, span, margin, PLOT_GAP);
    const clear = clearY({ x, band, span, from, printed: boxes, height, margin, gap: PLOT_GAP });
    if (clear !== null) chosen = nearer(chosen, { x, y: clear });
    if (fits(from, band, height, margin)) fallback = nearer(fallback, { x, y: from });
    lowest = nearer(lowest, { x, y: from });
  }
  if (chosen) return { x: chosen.x, y: chosen.y, width: span, height: band };
  if (fallback) return { x: fallback.x, y: fallback.y, width: span, height: band };
  const y = Math.min(lowest.y, Math.max(margin, height - margin - band));
  return { x: lowest.x, y, width: span, height: band };
}

// The panel hands over a function and a window; the page gets a finished plot item. Sampling happens once,
// here, so the stored curve is the curve the teacher previewed — a resize stretches those samples instead
// of re-evaluating the expression at a different resolution.
export function createPlotItem({ pageNumber, metric, source, domain, angleMode = 'deg', fitRange = false, style = {}, existing = [], printed = [] }) {
  const width = Number(metric?.width) || 0;
  const plotWidth = Math.max(180, Math.min(420, (width || 595) * 0.72));
  const plotHeight = Math.max(140, Math.min(320, plotWidth * 0.7));
  const spot = nextPlotSpot({ metric, plotWidth, plotHeight, existing, printed });
  const plot = computePlot({
    source,
    box: { x: spot.x, y: spot.y, width: spot.width, height: spot.height },
    domain,
    angleMode,
    fitRange,
  });
  return createItem({
    tool: 'plot',
    ...plot,
    color: style.color,
    width: style.width,
    opacity: style.opacity,
    fontSize: style.fontSize,
    pageNumber,
  });
}
