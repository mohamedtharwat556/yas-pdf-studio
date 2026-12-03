// The board's paper. Each kind is a set of plain lines and dots in board points, so the surface draws it as
// SVG at any size and nothing about it is stored with the ink: changing the paper never touches a stroke.
//
//  plain    — an empty board
//  lined    — ruled lines, like an exercise book
//  squared  — a maths grid, every fifth line darker
//  dotted   — a dot grid for sketching and geometry
//  copybook — an Arabic handwriting copybook: bands of four lines with the writing line (السطر) heavy
//  axes     — a squared grid with x and y axes through the middle, numbered for graphing
export const BOARD_PAPERS = ['plain', 'lined', 'squared', 'dotted', 'copybook', 'axes'];

const FAINT = '#c9d3de';
const MID = '#9fb0c2';
const STRONG = '#5b6f86';
const RED = '#e5a3a3';

function line(x1, y1, x2, y2, stroke = FAINT, width = 1) {
  return { x1, y1, x2, y2, stroke, width };
}

export function paperMarks(kind, metric) {
  const width = Number(metric?.width) || 0;
  const height = Number(metric?.height) || 0;
  const lines = [];
  const dots = [];
  const labels = [];
  if (!(width > 0) || !(height > 0)) return { lines, dots, labels };

  if (kind === 'lined') {
    for (let y = 60; y < height; y += 32) lines.push(line(0, y, width, y, MID));
    lines.push(line(72, 0, 72, height, RED, 1.5));
  } else if (kind === 'squared' || kind === 'axes') {
    const step = 20;
    for (let x = 0, i = 0; x <= width; x += step, i += 1) lines.push(line(x, 0, x, height, i % 5 === 0 ? MID : FAINT));
    for (let y = 0, i = 0; y <= height; y += step, i += 1) lines.push(line(0, y, width, y, i % 5 === 0 ? MID : FAINT));
    if (kind === 'axes') {
      const cx = Math.round(width / 2 / step) * step;
      const cy = Math.round(height / 2 / step) * step;
      lines.push(line(0, cy, width, cy, STRONG, 2));
      lines.push(line(cx, 0, cx, height, STRONG, 2));
      for (let x = cx + step * 2, n = 2; x < width - 4; x += step * 2, n += 2) {
        labels.push({ x, y: cy + 14, text: String(n / 2) });
        labels.push({ x: 2 * cx - x, y: cy + 14, text: String(-n / 2) });
      }
      for (let y = cy + step * 2, n = 2; y < height - 4; y += step * 2, n += 2) {
        labels.push({ x: cx - 10, y: y + 4, text: String(-n / 2) });
        labels.push({ x: cx - 10, y: 2 * cy - y + 4, text: String(n / 2) });
      }
      labels.push({ x: width - 10, y: cy - 6, text: 'x' });
      labels.push({ x: cx + 10, y: 14, text: 'y' });
    }
  } else if (kind === 'dotted') {
    for (let x = 20; x < width; x += 20) for (let y = 20; y < height; y += 20) dots.push({ x, y, r: 1.4 });
  } else if (kind === 'copybook') {
    // A band is the height of one written line: two faint guides above the writing line for the tall
    // letters, the heavy writing line itself, and one below it for the tails (ج، ع، ي).
    const band = 72;
    for (let top = 36; top + band <= height; top += band + 18) {
      lines.push(line(0, top, width, top, FAINT));
      lines.push(line(0, top + 22, width, top + 22, FAINT));
      lines.push(line(0, top + 44, width, top + 44, STRONG, 1.6));
      lines.push(line(0, top + band, width, top + band, FAINT));
    }
  }
  return { lines, dots, labels };
}

export default { BOARD_PAPERS, paperMarks };
