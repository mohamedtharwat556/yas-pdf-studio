// The grid, the ruler and the protractor are the only parts of this engine that are never exported: they
// are aids the teacher lays over the page, not marks on it. Because the ink lives in PDF points, a ruler
// drawn here is true scale at 100 % zoom — one centimetre is exactly 72/2.54 points of the sheet — and the
// viewer only has to multiply by the zoom to keep that honesty at 250 %.

export const PT_PER_CM = 72 / 2.54;

export const GRID_SPACINGS = [
  { pt: 10, labelKey: 'ws.grid.fine' },
  { pt: 20, labelKey: 'ws.grid.normal' },
  { pt: 40, labelKey: 'ws.grid.coarse' },
];

export const RULER_CM = 15;
export const PROTRACTOR_RADIUS_PT = 110;

export function cmToPt(cm) {
  const value = Number(cm);
  return Number.isFinite(value) ? value * PT_PER_CM : 0;
}

export function ptToCm(pt) {
  const value = Number(pt);
  return Number.isFinite(value) ? value / PT_PER_CM : 0;
}

// The grid is written in page coordinates and starts at the sheet's own corner, so a square the teacher
// counted off the corner is the square that lands there.
export function gridLines(width, height, spacing) {
  const step = Number(spacing);
  if (!(width > 0) || !(height > 0) || !(step > 0)) return { vertical: [], horizontal: [], step: 0 };
  const vertical = [];
  const horizontal = [];
  for (let x = step; x < width - step / 2; x += step) vertical.push(Math.round(x * 100) / 100);
  for (let y = step; y < height - step / 2; y += step) horizontal.push(Math.round(y * 100) / 100);
  return { vertical, horizontal, step };
}

export function rulerTicks(cm = RULER_CM) {
  const total = Math.max(1, Math.round(cm));
  const ticks = [];
  for (let mm = 0; mm <= total * 10; mm += 1) {
    const major = mm % 10 === 0;
    ticks.push({
      at: cmToPt(mm / 10),
      mm,
      major,
      // Every fifth millimetre gets a mid-length mark: a board user reads a ruler by its rhythm, and a
      // 5 mm line is the half-centimetre they are looking for between two numbered ones.
      medium: !major && mm % 5 === 0,
      label: major ? String(mm / 10) : '',
    });
  }
  return ticks;
}

// A protractor is a semicircle: 0° on the left of the baseline through 180° on the right, counted the way
// the scale on a physical one runs, so a teacher who owns a plastic protractor reads the same numbers.
export function protractorMarks(radius = PROTRACTOR_RADIUS_PT, stepDeg = 5) {
  const reach = Number(radius);
  if (!(reach > 0)) return { marks: [], radius: 0, step: 0 };
  const marks = [];
  const step = Math.max(1, Number(stepDeg) || 5);
  for (let degrees = 0; degrees <= 180; degrees += step) {
    const radians = (degrees * Math.PI) / 180;
    const up = { x: Math.cos(radians), y: -Math.sin(radians) };
    const major = degrees % 10 === 0;
    const tail = major ? 0.86 : degrees % 15 === 0 ? 0.92 : 0.95;
    marks.push({
      degrees,
      major,
      from: { x: reach * up.x, y: reach * up.y },
      to: { x: reach * tail * up.x, y: reach * tail * up.y },
      label: major ? { text: String(degrees), at: { x: reach * 0.76 * up.x, y: reach * 0.76 * up.y } } : null,
    });
  }
  return { marks, radius: reach, step };
}

export default {
  PT_PER_CM,
  GRID_SPACINGS,
  RULER_CM,
  PROTRACTOR_RADIUS_PT,
  cmToPt,
  ptToCm,
  gridLines,
  rulerTicks,
  protractorMarks,
};
