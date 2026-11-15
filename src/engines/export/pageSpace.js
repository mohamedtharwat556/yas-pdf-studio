import { INK_TOOLS } from '../annotation/annotationModel.js';

// Two coordinate systems meet here and getting them wrong is silent: a stroke drawn next to a student's
// name would print in the opposite corner.
//
// The ink layer is stored in *display* space — what pdf.js shows at scale 1: the origin is the top-left
// of the sheet as the reader sees it, x grows to the right, y grows downward, one unit is one PDF point.
// A PDF content stream is written in *user* space: the origin is the MediaBox lower-left corner, y grows
// upward, and a /Rotate entry turns the sheet clockwise for display. So the export has to undo the
// y-flip, the rotation and the MediaBox offset.

export function normalizeRotation(rotation) {
  const angle = Number(rotation && typeof rotation === 'object' ? rotation.angle : rotation);
  if (!Number.isFinite(angle)) return 0;
  const mod = Math.round(((angle % 360) + 360) % 360);
  return mod === 90 || mod === 180 || mod === 270 ? mod : 0;
}

// The frame describes one page as the reader sees it, which is what the ink coordinates are measured in.
export function pageFrame(pdfPage) {
  const media = pdfPage.getMediaBox();
  const rotation = normalizeRotation(pdfPage.getRotation());
  const swapped = rotation === 90 || rotation === 270;
  return {
    originX: media.x,
    originY: media.y,
    rotation,
    width: swapped ? media.height : media.width,
    height: swapped ? media.width : media.height,
  };
}

export function displayToUser(x, y, frame) {
  const width = frame.width;
  const height = frame.height;
  let userX;
  let userY;
  if (frame.rotation === 90) {
    userX = y;
    userY = x;
  } else if (frame.rotation === 180) {
    userX = width - x;
    userY = y;
  } else if (frame.rotation === 270) {
    userX = height - y;
    userY = width - x;
  } else {
    userX = x;
    userY = height - y;
  }
  return { x: frame.originX + userX, y: frame.originY + userY };
}

// pdf-lib's `drawSvgPath` places a path at (x, y) and then applies scale(1, -1), because SVG reads y as
// downward and PDF reads it as upward. Passing the mapped point with a negated y lands it exactly where
// the reader sees it, so every path builder can stay in one shape for the screen and the export.
export function pathMapper(frame) {
  return (x, y) => {
    const point = displayToUser(x, y, frame);
    return [point.x, -point.y];
  };
}

// A frame plus the mappers the painters need, so one page is described once.
export function createPageFrame(pdfPage) {
  const frame = pageFrame(pdfPage);
  return {
    ...frame,
    map: pathMapper(frame),
    toUser: (x, y) => displayToUser(x, y, frame),
  };
}

export function itemsByPage(items) {
  const pages = new Map();
  for (const item of items || []) {
    if (!item || !INK_TOOLS.includes(item.tool)) continue;
    if (!Number.isFinite(item.pageNumber) || item.pageNumber < 1) continue;
    const list = pages.get(item.pageNumber) || [];
    list.push(item);
    pages.set(item.pageNumber, list);
  }
  return pages;
}

export default { normalizeRotation, pageFrame, displayToUser, pathMapper, itemsByPage };
