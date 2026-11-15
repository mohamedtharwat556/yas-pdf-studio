import { TEXT_LINE_HEIGHT } from './textPaint.js';

// The stack the workspace uses for notes; every family is a fallback chain, so the browser picks the font
// that actually carries the script of the text — which is exactly why shaping is left to it.
const TEXT_FONT_STACK = '"Segoe UI Arabic", "Noto Sans Arabic", "Geeza Pro", Tahoma, "Segoe UI", system-ui, sans-serif';

const MIN_SCALE = 2;
const MAX_SCALE = 4;
const MAX_EDGE_PX = 2600;

function measureWidth(lines, fontSize) {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return 0;
  // A base direction of ltr with the anchor at x is how the SVG <text> places the run, so the raster has
  // to read the string the same way or an Arabic note would print mirrored relative to the screen.
  context.direction = 'ltr';
  context.textBaseline = 'alphabetic';
  context.font = `${fontSize}px ${TEXT_FONT_STACK}`;
  return lines.reduce((widest, line) => Math.max(widest, context.measureText(line || ' ').width), 0);
}

// Returns a PNG of the note at print resolution plus the box it occupies in PDF units, so the placement
// stays exact no matter how sharp the raster is.
export function rasterizeText({ lines, fontSize, color, opacity, pad, baselineOffset }) {
  const heightUnits = lines.length * fontSize * TEXT_LINE_HEIGHT + pad * 2;
  const widthUnits = measureWidth(lines, fontSize) + pad * 2;
  if (!(widthUnits > 0) || !(heightUnits > 0)) return null;

  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, MAX_EDGE_PX / Math.max(widthUnits, heightUnits)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(widthUnits * scale));
  canvas.height = Math.max(1, Math.round(heightUnits * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;

  context.direction = 'ltr';
  context.textBaseline = 'alphabetic';
  context.fillStyle = color || '#111111';
  context.globalAlpha = Number.isFinite(opacity) ? opacity : 1;
  context.font = `${fontSize * scale}px ${TEXT_FONT_STACK}`;
  lines.forEach((line, index) => {
    if (line.trim() === '') return;
    context.fillText(line, pad * scale, (pad + baselineOffset + index * fontSize * TEXT_LINE_HEIGHT) * scale);
  });

  return {
    dataUrl: canvas.toDataURL('image/png'),
    widthUnits,
    heightUnits,
    scale,
  };
}

export default rasterizeText;
