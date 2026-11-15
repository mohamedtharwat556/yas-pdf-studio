import { degrees } from 'pdf-lib';
import { angleInfo } from '../geometry/index.js';
import { plotLabel, plotLabelPoint, plotTickText } from '../scientific/plot.js';
import { toAscii } from '../scientific/expression.js';
import { textNeedsRaster } from './language.js';
import { toRgb } from './inkPaint.js';

// These two numbers are the layout the on-screen note uses — AnnotationLayer places each tspan at
// y + size * 0.8 + index * size * 1.25 — and the printed page has to land on the same pixels.
export const TEXT_BASELINE = 0.8;
export const TEXT_LINE_HEIGHT = 1.25;

export function textLines(item) {
  return String(item?.text || '').split('\n');
}

export function textFontSize(item) {
  return Number(item?.fontSize) || 22;
}

// Vector text when the standard fonts can encode every line, because a Latin note stays crisp at any
// print size and remains selectable and searchable. Rasterised text otherwise, because a standard PDF
// font has no Arabic glyph at all: encoding "مرحبا" as WinAnsi gives boxes and question marks, which is
// the opposite of showing a real language.
export function exportMode(item) {
  return textNeedsRaster(item) ? 'raster' : 'vector';
}

export function textLayout(item) {
  const size = textFontSize(item);
  const lines = textLines(item);
  return {
    size,
    lines,
    baselineOffset: size * TEXT_BASELINE,
    lineHeight: size * TEXT_LINE_HEIGHT,
    height: lines.length * size * TEXT_LINE_HEIGHT,
    pad: size * 0.25,
  };
}

export function vectorText(page, item, frame, font) {
  const size = textFontSize(item);
  const layout = textLayout(item);
  const color = toRgb(item.color);
  const opacity = Number.isFinite(item.opacity) ? item.opacity : 1;
  let drawn = 0;
  layout.lines.forEach((line, index) => {
    if (line.trim() === '') return;
    const point = frame.toUser(item.x, item.y + layout.baselineOffset + index * layout.lineHeight);
    page.drawText(line, {
      x: point.x,
      y: point.y,
      size,
      font,
      color,
      opacity,
      rotate: degrees(frame.rotation),
    });
    drawn += 1;
  });
  return drawn;
}

// The degree a teacher measured is written as real text, not as a stroke: digits and the degree sign are
// inside the WinAnsi repertoire, so the number stays selectable in the file and scales without blurring.
// The screen anchors it middle; a PDF anchors text at its left, so the width is measured and pulled back
// along the direction the page's own rotation makes the glyphs run.
export function angleLabelVector(page, item, frame, font) {
  const info = angleInfo(item);
  if (!info) return 0;
  const width = font.widthOfTextAtSize(info.label, info.fontSize);
  const radians = (frame.rotation * Math.PI) / 180;
  const base = frame.toUser(info.baseline.x, info.baseline.y);
  page.drawText(info.label, {
    x: base.x - (width / 2) * Math.cos(radians),
    y: base.y - (width / 2) * Math.sin(radians),
    size: info.fontSize,
    font,
    color: toRgb(item.color),
    opacity: Number.isFinite(item.opacity) ? item.opacity : 1,
    rotate: degrees(frame.rotation),
  });
  return 1;
}

// A graph's numbers — the tick values and the equation — print as real text for the same reason an angle's
// degree does: they stay selectable and crisp. The anchors come from the plot engine the screen reads, and
// the middle/end anchors are pulled back along the page's rotation exactly as the angle label is.
export function plotTextVector(page, item, frame, font) {
  const labels = [];
  const equation = toAscii(plotLabel(item));
  const anchor = plotLabelPoint(item);
  if (equation && anchor) labels.push({ text: equation, x: anchor.x, y: anchor.y, size: anchor.size, anchor: 'start' });
  for (const tick of plotTickText(item)) {
    const text = toAscii(tick.text);
    if (text) labels.push({ text, x: tick.x, y: tick.y, size: tick.size, anchor: tick.anchor });
  }
  if (labels.length === 0) return 0;
  const radians = (frame.rotation * Math.PI) / 180;
  const color = toRgb(item.color);
  const opacity = Number.isFinite(item.opacity) ? item.opacity : 1;
  let drawn = 0;
  for (const label of labels) {
    const width = font.widthOfTextAtSize(label.text, label.size);
    const shift = label.anchor === 'middle' ? width / 2 : label.anchor === 'end' ? width : 0;
    const base = frame.toUser(label.x, label.y);
    page.drawText(label.text, {
      x: base.x - shift * Math.cos(radians),
      y: base.y - shift * Math.sin(radians),
      size: label.size,
      font,
      color,
      opacity,
      rotate: degrees(frame.rotation),
    });
    drawn += 1;
  }
  return drawn;
}

// The caller supplies the rasteriser so this module stays testable without a document: in the browser it
// is a canvas that lets the platform text engine do the bidi and glyph shaping, which is the only shaping
// correct enough to trust for a classroom worksheet.
export async function rasterText(page, item, frame, { pdfDoc, rasterize }) {
  const layout = textLayout(item);
  const measured = await rasterize({
    lines: layout.lines,
    fontSize: layout.size,
    color: item.color,
    opacity: Number.isFinite(item.opacity) ? item.opacity : 1,
    pad: layout.pad,
    lineHeight: layout.lineHeight,
    baselineOffset: layout.baselineOffset,
  });
  if (!measured || !measured.dataUrl) return 0;

  // The image is placed with its visual box, not its pixel box: pixels only decide how sharp it prints.
  const width = measured.widthUnits;
  const height = measured.heightUnits;
  const anchor = frame.toUser(item.x - layout.pad, item.y - layout.pad + height);
  const image = await pdfDoc.embedPng(measured.dataUrl);
  page.drawImage(image, {
    x: anchor.x,
    y: anchor.y,
    width,
    height,
    rotate: degrees(frame.rotation),
  });
  return layout.lines.filter((line) => line.trim() !== '').length;
}

export async function paintText(page, item, frame, deps) {
  if (exportMode(item) === 'vector' && deps.font) return { mode: 'vector', lines: vectorText(page, item, frame, deps.font) };
  const lines = await rasterText(page, item, frame, deps);
  return { mode: 'raster', lines };
}

export default { TEXT_BASELINE, TEXT_LINE_HEIGHT, textLines, textFontSize, exportMode, textLayout, vectorText, angleLabelVector, plotTextVector, rasterText, paintText };
