import { rgb, BlendMode, LineCapStyle } from 'pdf-lib';
import { rectFromPoints, strokePath, arrowHeadPath, rectPath, ellipsePath } from '../drawing/drawMath.js';
import { anglePath, polygonInfo, polygonPath } from '../geometry/index.js';
import { plotFramePath, plotAxesPath, plotCurvePath } from '../scientific/plot.js';

export function toRgb(hex) {
  const value = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!value) return rgb(0, 0, 0);
  const int = parseInt(value[1], 16);
  return rgb(((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255);
}

function strokeOptions(item) {
  const opacity = Number.isFinite(item.opacity) ? item.opacity : 1;
  return {
    x: 0,
    y: 0,
    borderColor: toRgb(item.color),
    borderWidth: Number(item.width) || 2,
    borderOpacity: opacity,
    borderLineCap: item.tool === 'highlighter' ? LineCapStyle.Butt : LineCapStyle.Round,
    ...(item.tool === 'highlighter' ? { blendMode: BlendMode.Multiply } : {}),
  };
}

// The screen layer and the exported file must not carry two drawings of the same gesture, so every path
// here is produced by the very function the SVG uses, only mapped through the page's frame first.
export function paintShape(page, item, frame) {
  const points = Array.isArray(item.points) ? item.points : [];
  if (points.length === 0) return false;

  let path = '';
  if (item.tool === 'rectangle' || item.tool === 'ellipse') {
    const box = rectFromPoints(points[0], points[points.length - 1]);
    if (box.width <= 0 && box.height <= 0) return false;
    path = item.tool === 'rectangle' ? rectPath(box, frame.map) : ellipsePath(box, frame.map);
  } else if (item.tool === 'arrow') {
    const a = points[0];
    const b = points[points.length - 1];
    path = `${strokePath([a, b], frame.map)} ${arrowHeadPath(a, b, item.width, frame.map)}`;
  } else if (item.tool === 'line') {
    path = strokePath([points[0], points[points.length - 1]], frame.map);
  } else if (item.tool === 'polygon') {
    // polygonInfo is the same reader the hit-test and the screen use: a shape whose corner fell on its own
    // centre has no size to print and is dropped rather than drawn as a dot.
    const info = polygonInfo(item);
    if (!info) return false;
    path = polygonPath(info.vertices, frame.map);
  } else if (item.tool === 'angle') {
    // The arc is a chain of cubic Béziers because a PDF content stream has no arc operator, and the same
    // function the SVG uses writes it, so the curve on the sheet is the curve on the screen.
    path = anglePath(item, frame.map);
  } else if (item.tool === 'plot') {
    // A graph is three strokes — frame, axes, curve — each at its own weight, so it prints as three paths
    // from the same engine the screen reads rather than one polyline of mixed thickness.
    const width = Number(item.width) || 2;
    const opacity = Number.isFinite(item.opacity) ? item.opacity : 1;
    const outline = plotFramePath(item, frame.map);
    const axes = plotAxesPath(item, frame.map);
    const curve = plotCurvePath(item, frame.map);
    if (!axes && !curve) return false;
    const base = { x: 0, y: 0, borderColor: toRgb(item.color), borderLineCap: LineCapStyle.Round };
    if (outline) page.drawSvgPath(outline, { ...base, borderWidth: Math.max(0.6, width * 0.5), borderOpacity: opacity * 0.55 });
    if (axes) page.drawSvgPath(axes, { ...base, borderWidth: Math.max(0.8, width * 0.6), borderOpacity: opacity });
    if (curve) page.drawSvgPath(curve, { ...base, borderWidth: width, borderOpacity: opacity });
    return true;
  } else {
    path = strokePath(points, frame.map);
  }

  if (!path) return false;
  page.drawSvgPath(path, strokeOptions(item));
  return true;
}

export default { toRgb, paintShape };
