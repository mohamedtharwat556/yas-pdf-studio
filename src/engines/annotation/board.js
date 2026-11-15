// The whiteboard is a surface of its own, not page zero of the file. It borrows the ink engine — the same
// layer, the same tools, the same store — but it is parked on a page number no real page can carry, so its
// strokes land under a key of their own and can never be mistaken for marks on the sheet the teacher was
// reading. That one number is what keeps the two surfaces apart everywhere: in IndexedDB, in the gesture
// machine, and in the exporter, which is asked to skip it outright.
export const BOARD_PAGE = 0;

// The surface is measured in points like any page, so a stroke keeps its thickness and its position however
// large the screen is. The 16:10 proportion is the one a board is used at, and a fixed size — rather than
// the size of the window — is what lets ink written on a projector land in the same place on a laptop.
export const BOARD_METRIC = { width: 960, height: 600 };

// The board shows the whole surface at once: it is letterboxed into the area the rail left free rather than
// scrolled, because a board that pans is a board a teacher loses their writing off the edge of. The scale
// is derived, never stored, so resizing the window only changes how large the surface is drawn.
export function boardViewport(containerWidth, containerHeight) {
  const width = Number(containerWidth);
  const height = Number(containerHeight);
  if (!(width > 0) || !(height > 0)) return null;
  const scale = Math.min(width / BOARD_METRIC.width, height / BOARD_METRIC.height);
  if (!(scale > 0)) return null;
  return { pageNumber: BOARD_PAGE, width: BOARD_METRIC.width, height: BOARD_METRIC.height, scale };
}

export function isBoardPage(pageNumber) {
  return Number(pageNumber) === BOARD_PAGE;
}

export default { BOARD_PAGE, BOARD_METRIC, boardViewport, isBoardPage };
