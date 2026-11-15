import { pointWriter, round } from '../drawing/drawMath.js';
import { formatTick } from './format.js';
import { parse } from './expression.js';
import { evaluateNode } from './evaluate.js';

// A graph on a worksheet is two things at once: a curve a teacher asked for and a piece of ink the file has to
// carry. Everything below therefore works in maths coordinates and hands the display mapping to one function,
// so the screen, the exported PDF and the hit test all read the same geometry rather than three drawings of it.

export const PLOT_SAMPLES = 240;
export const PLOT_DEFAULT_DOMAIN = [-10, 10];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// The name is compiled once and replayed hundreds of times a second, so the tree is walked with a reused
// context instead of being parsed again for every sample. Anything the function refuses at an x — a division
// by zero, a negative root, a domain the learner has not reached yet — reads as a gap in the curve, which is
// exactly what a hole or a pole looks like on a board.
export function compileFunction(source, { angleMode = 'deg' } = {}) {
  const tree = typeof source === 'string' ? parse(source) : source;
  const context = { angle: angleMode === 'rad' ? 'rad' : 'deg', vars: { x: 0 } };
  return function f(x) {
    context.vars.x = Number(x);
    try {
      const value = evaluateNode(tree, context);
      return Number.isFinite(value) ? value : Number.NaN;
    } catch {
      return Number.NaN;
    }
  };
}

// Tick spacing a human can read: one, two or five of some power of ten, which is what every ruled axis uses
// and what keeps a decade from arriving as 3.7, 7.4, 11.1.
export function niceStep(span, target = 10) {
  const size = Math.abs(Number(span)) || 1;
  const wanted = size / Math.max(2, Number(target) || 10);
  const power = 10 ** Math.floor(Math.log10(wanted));
  for (const multiple of [1, 2, 5, 10]) {
    if (wanted <= multiple * power) return multiple * power;
  }
  return 10 * power;
}

function sampleValues(fn, domain, samples) {
  const count = Math.max(2, Math.round(Number(samples) || PLOT_SAMPLES));
  const values = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const x = lerp(domain[0], domain[1], i / (count - 1));
    values[i] = { x, y: fn(x) };
  }
  return values;
}

export function equalAspectRange(domain, box) {
  const width = Math.abs(Number(box?.width)) || 1;
  const height = Math.abs(Number(box?.height)) || 1;
  const half = (((domain[1] - domain[0]) / 2) * height) / width;
  return [-half, half];
}

// "Fit y" cannot take the plain maximum: at a pole tan() reaches 1e15 and the useful part of the curve would
// be a flat line at the bottom. The middle four fifths of the samples decide the window instead, and the two
// tails are dropped as the poles they are.
export function robustRange(fn, domain, { samples = PLOT_SAMPLES, pad = 0.12 } = {}) {
  const ys = sampleValues(fn, domain, samples)
    .map((point) => point.y)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  if (ys.length === 0) return [-1, 1];
  const cut = Math.floor(ys.length * 0.1);
  const kept = ys.slice(cut, Math.max(cut + 1, ys.length - cut));
  let low = kept[0];
  let high = kept[kept.length - 1];
  if (high - low < 1e-9) {
    const centre = (high + low) / 2;
    low = centre - 1;
    high = centre + 1;
  }
  const margin = (high - low) * pad;
  const bottom = low - margin;
  const top = high + margin;
  return [Math.min(bottom, -0.5), Math.max(top, 0.5)];
}

// The crossing is found by bisection rather than drawn through, so a curve that leaves the window is cut at the
// edge and never painted over the worksheet text outside the axes.
function boundaryAt(fn, inside, outside, bound) {
  let left = inside.x;
  let right = outside.x;
  let leftAbove = fn(left) > bound;
  for (let step = 0; step < 24; step += 1) {
    const middle = (left + right) / 2;
    const value = fn(middle);
    if (!Number.isFinite(value)) break;
    if ((value > bound) === leftAbove) left = middle;
    else right = middle;
  }
  return { x: (left + right) / 2, y: bound };
}

function within(value, low, high) {
  return Number.isFinite(value) && value >= low && value <= high;
}

export function sampleSegments(fn, { domain, range, samples = PLOT_SAMPLES } = {}) {
  const [low, high] = range;
  const values = sampleValues(fn, domain, samples);
  const segments = [];
  let current = null;
  let previous = null;

  for (const point of values) {
    const inside = within(point.y, low, high);
    if (inside) {
      if (!current) {
        current = [];
        // Entering the window from outside: the run starts on the edge, not on the first sample past it.
        if (previous && Number.isFinite(previous.y)) {
          current.push(boundaryAt(fn, previous, point, previous.y > high ? high : low));
        }
      }
      current.push({ x: point.x, y: point.y });
    } else if (current) {
      // A run ends on the edge it left through, and the sample that missed the window is never kept.
      if (previous && Number.isFinite(previous.y)) {
        current.push(boundaryAt(fn, previous, point, point.y > high ? high : low));
      }
      segments.push(current);
      current = null;
    }
    previous = point;
  }
  if (current) segments.push(current);

  return segments
    .map((segment) => segment.filter((point) => within(point.y, low - 1e-6, high + 1e-6)))
    .filter((segment) => segment.length >= 2);
}

export function plotFrame({ box, domain, range }) {
  const [x0, x1] = domain;
  const [y0, y1] = range;
  const scaleX = box.width / (x1 - x0 || 1);
  // The display axis runs downward while a graph runs upward, and that flip is the whole reason a curve can
  // be drawn upside down, so it happens here and nowhere else.
  const scaleY = box.height / (y1 - y0 || 1);
  return {
    toDisplay: (x, y) => ({ x: box.x + (x - x0) * scaleX, y: box.y + (y1 - y) * scaleY }),
    toMath: (x, y) => ({ x: x0 + (x - box.x) / scaleX, y: y1 - (y - box.y) / scaleY }),
  };
}

export function plotBox(item) {
  const points = Array.isArray(item?.points) ? item.points : [];
  if (points.length < 2) return null;
  const [a, b] = points;
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

function series(from, to, step) {
  const values = [];
  if (!(Number(step) > 0)) return values;
  const start = Math.ceil(from / step - 1e-9) * step;
  for (let value = start; value <= to + 1e-9 && values.length < 200; value += step) {
    values.push(Math.abs(value) < Math.abs(step) / 1e6 ? 0 : round(value));
  }
  return values;
}

// One layout for the axes, the ticks and their numbers, read by the screen and by the exporter alike.
export function plotLayout(item) {
  const box = plotBox(item);
  if (!box || box.width < 1 || box.height < 1) return null;
  const domain = item.domain || PLOT_DEFAULT_DOMAIN;
  const range = item.range || [-1, 1];
  const frame = plotFrame({ box, domain, range });
  const xStep = Number(item.xStep) || niceStep(domain[1] - domain[0]);
  const yStep = Number(item.yStep) || niceStep(range[1] - range[0]);
  const axisY = clamp(0, range[0], range[1]);
  const axisX = clamp(0, domain[0], domain[1]);
  const origin = frame.toDisplay(axisX, axisY);

  return {
    box,
    domain,
    range,
    frame,
    xStep,
    yStep,
    origin,
    xAxis: { from: { x: box.x, y: origin.y }, to: { x: box.x + box.width, y: origin.y } },
    yAxis: { from: { x: origin.x, y: box.y }, to: { x: origin.x, y: box.y + box.height } },
    xTicks: series(domain[0], domain[1], xStep)
      .filter((value) => value !== 0)
      .map((value) => ({ value, at: frame.toDisplay(value, axisY), label: formatTick(value) })),
    yTicks: series(range[0], range[1], yStep)
      .filter((value) => value !== 0)
      .map((value) => ({ value, at: frame.toDisplay(axisX, value), label: formatTick(value) })),
  };
}

export function plotAxesPath(item, map) {
  const layout = plotLayout(item);
  if (!layout) return '';
  const at = pointWriter(map);
  const tick = 5;
  const parts = [
    `M ${at(layout.xAxis.from.x, layout.xAxis.from.y)} L ${at(layout.xAxis.to.x, layout.xAxis.to.y)}`,
    `M ${at(layout.yAxis.from.x, layout.yAxis.from.y)} L ${at(layout.yAxis.to.x, layout.yAxis.to.y)}`,
  ];
  for (const mark of layout.xTicks) {
    parts.push(`M ${at(mark.at.x, mark.at.y - tick)} L ${at(mark.at.x, mark.at.y + tick)}`);
  }
  for (const mark of layout.yTicks) {
    parts.push(`M ${at(mark.at.x - tick, mark.at.y)} L ${at(mark.at.x + tick, mark.at.y)}`);
  }
  return parts.join(' ');
}

export function plotFramePath(item, map) {
  const layout = plotLayout(item);
  if (!layout) return '';
  const at = pointWriter(map);
  const { x, y, width, height } = layout.box;
  return `M ${at(x, y)} L ${at(x + width, y)} L ${at(x + width, y + height)} L ${at(x, y + height)} Z`;
}

// The stored curve is one flat array with the index each segment starts at, because a single polyline cannot
// hold a hyperbola: its two branches are not joined and drawing them joined throws a stroke across the pole.
export function plotCurveSegments(item) {
  const points = Array.isArray(item?.points) ? item.points.slice(2) : [];
  if (points.length === 0) return [];
  const breaks = (Array.isArray(item?.breaks) ? item.breaks : []).filter(
    (index) => Number.isInteger(index) && index >= 0 && index < points.length
  );
  const starts = breaks.length ? Array.from(new Set([0, ...breaks])).sort((a, b) => a - b) : [0];
  const segments = [];
  for (let i = 0; i < starts.length; i += 1) {
    const from = starts[i];
    const to = i + 1 < starts.length ? starts[i + 1] : points.length;
    if (to - from >= 2) segments.push(points.slice(from, to));
  }
  return segments;
}

export function plotCurvePath(item, map) {
  const at = pointWriter(map);
  return plotCurveSegments(item)
    .map((segment) => {
      const [first] = segment;
      let path = `M ${at(first.x, first.y)}`;
      for (let i = 1; i < segment.length; i += 1) path += ` L ${at(segment[i].x, segment[i].y)}`;
      return path;
    })
    .join(' ');
}

export function plotLabel(item) {
  const expression = String(item?.expr || '').trim();
  if (!expression) return '';
  return /^y\s*=/.test(expression) ? expression : `y = ${expression}`;
}

// The page and the file ask for the same numbers, so the label anchors are derived here rather than twice.
export function plotLabelPoint(item) {
  const box = plotBox(item);
  if (!box) return null;
  const size = Number(item?.fontSize) || 14;
  return { x: box.x + size * 0.4, y: box.y + size * 1.1, size };
}

// The tick numbers print as real text, so the screen and the exporter share one set of anchors: a number
// under the axis on the board must sit under the axis in the file, not a second layout's guess of it.
export function plotTickText(item) {
  const layout = plotLayout(item);
  if (!layout) return [];
  const size = Math.max(8, (Number(item?.fontSize) || 14) * 0.72);
  return [
    ...layout.xTicks.map((tick) => ({ text: tick.label, x: tick.at.x, y: tick.at.y + 5 + size, anchor: 'middle', size })),
    ...layout.yTicks.map((tick) => ({ text: tick.label, x: tick.at.x - 8, y: tick.at.y + size * 0.32, anchor: 'end', size })),
  ];
}

export function computePlot({
  source,
  box,
  domain = PLOT_DEFAULT_DOMAIN,
  angleMode = 'deg',
  fitRange = false,
  samples = PLOT_SAMPLES,
}) {
  const fn = compileFunction(source, { angleMode });
  const window = [Number(domain[0]), Number(domain[1])];
  if (!Number.isFinite(window[0]) || !Number.isFinite(window[1]) || window[1] <= window[0]) {
    window[0] = PLOT_DEFAULT_DOMAIN[0];
    window[1] = PLOT_DEFAULT_DOMAIN[1];
  }
  const range = fitRange ? robustRange(fn, window, { samples }) : equalAspectRange(window, box);
  const segments = sampleSegments(fn, { domain: window, range, samples });
  const frame = plotFrame({ box, domain: window, range });

  const points = [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }];
  const breaks = [];
  for (const segment of segments) {
    breaks.push(points.length - 2);
    for (const point of segment) {
      const at = frame.toDisplay(point.x, point.y);
      points.push({ x: at.x, y: at.y });
    }
  }

  const span = window[1] - window[0];
  const ySpan = range[1] - range[0];
  return {
    expr: String(source || '').trim(),
    domain: [round(window[0]), round(window[1])],
    range: [round(range[0]), round(range[1])],
    xStep: niceStep(span, clamp(Math.round(span / 2), 4, 12)),
    yStep: niceStep(ySpan, clamp(Math.round(ySpan / 2), 4, 12)),
    points: points.map((point) => ({ x: round(point.x), y: round(point.y) })),
    breaks,
  };
}

export default {
  PLOT_SAMPLES,
  PLOT_DEFAULT_DOMAIN,
  compileFunction,
  niceStep,
  equalAspectRange,
  robustRange,
  sampleSegments,
  plotFrame,
  plotBox,
  plotLayout,
  plotAxesPath,
  plotFramePath,
  plotCurveSegments,
  plotCurvePath,
  plotLabel,
  plotLabelPoint,
  plotTickText,
  computePlot,
};
