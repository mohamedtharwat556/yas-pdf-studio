export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 6;
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6];
export const FIT_MODES = { exact: 'exact', width: 'width', page: 'page' };

const DEFAULT_PAGE_GAP = 14;

export function clampZoom(scale) {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
}

export function stepZoom(scale, direction) {
  const current = clampZoom(scale);
  if (direction === 0) return current;
  // Walked in the direction of travel: a plain find over the ascending list would jump straight to
  // the smallest step when zooming out, skipping every level between.
  const steps = direction > 0 ? ZOOM_STEPS : [...ZOOM_STEPS].reverse();
  const stepped = steps.find((step) => (direction > 0 ? step > current + 0.001 : step < current - 0.001));
  if (stepped !== undefined) return stepped;
  const nudged = current + direction * 0.1;
  return clampZoom(Math.round(nudged * 100) / 100);
}

export function fitScale({ mode, pageWidth, pageHeight, containerWidth, containerHeight, gap = DEFAULT_PAGE_GAP }) {
  if (!pageWidth || !pageHeight || !containerWidth || !containerHeight) return 1;
  // Fit modes size a single page inside the viewport; the scrollbar is subtracted by the caller
  // through the measured client width.
  const availableWidth = Math.max(40, containerWidth - gap * 2);
  if (mode === FIT_MODES.width) return clampZoom(availableWidth / pageWidth);
  if (mode === FIT_MODES.page) {
    const availableHeight = Math.max(40, containerHeight - gap * 2);
    return clampZoom(Math.min(availableWidth / pageWidth, availableHeight / pageHeight));
  }
  return clampZoom(1);
}

export function buildLayout({ metrics, scale, gap = DEFAULT_PAGE_GAP }) {
  const heights = [];
  const offsets = [];
  let offset = 0;
  for (const metric of metrics) {
    const height = Math.max(1, (metric?.height || 0) * scale);
    const width = Math.max(1, (metric?.width || 0) * scale);
    heights.push({ height, width });
    offsets.push(offset);
    offset += height + gap;
  }
  return { heights, offsets, gap, scale, total: Math.max(0, offset - (metrics.length ? gap : 0)) };
}

export function pageAtOffset(layout, scrollTop) {
  const { offsets } = layout;
  if (!offsets.length) return 1;
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (offsets[mid] <= scrollTop + 1) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

// The page holding the largest share of the viewport. A top-edge probe mis-reports the last page
// because the browser clamps its offset, and it flickers whenever a page is taller than the viewport.
export function dominantPage(layout, scrollTop, viewportHeight) {
  const { offsets, heights } = layout;
  if (!offsets.length) return 1;
  const top = Math.max(0, scrollTop);
  const bottom = top + Math.max(1, viewportHeight);
  let best = pageAtOffset(layout, top);
  let bestOverlap = -1;
  for (let index = best - 1; index < offsets.length; index += 1) {
    const offset = offsets[index];
    if (offset >= bottom) break;
    const overlap = Math.min(offset + (heights[index]?.height || 0), bottom) - Math.max(offset, top);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = index + 1;
    }
  }
  return best;
}

export function visibleRange(layout, scrollTop, viewportHeight, overscanPages = 2) {
  const { offsets } = layout;
  if (!offsets.length) return { start: 1, end: 0 };
  const top = Math.max(0, scrollTop);
  const bottom = top + Math.max(1, viewportHeight);
  const start = pageAtOffset(layout, top);
  // Offsets are ascending, so the walk stops once a page begins below the viewport.
  let end = start;
  for (let index = start - 1; index < offsets.length; index += 1) {
    if (offsets[index] > bottom) break;
    end = index + 1;
  }
  return {
    start: Math.max(1, start - overscanPages),
    end: Math.min(offsets.length, Math.max(start, end) + overscanPages),
  };
}

export function captureAnchor(layout, scrollTop, viewportHeight) {
  const page = pageAtOffset(layout, scrollTop);
  const pageTop = layout.offsets[page - 1] || 0;
  const pageHeight = layout.heights[page - 1]?.height || 1;
  const withinPage = (scrollTop - pageTop) / pageHeight;
  return {
    page,
    withinPage: Math.min(1, Math.max(0, withinPage)),
    visibleFraction: Math.min(1, viewportHeight / pageHeight),
  };
}

export function scrollForAnchor(layout, anchor) {
  if (!anchor) return 0;
  const pageTop = layout.offsets[anchor.page - 1];
  if (pageTop === undefined) return 0;
  const pageHeight = layout.heights[anchor.page - 1]?.height || 0;
  return Math.max(0, pageTop + anchor.withinPage * pageHeight);
}

export function scrollForPage(layout, pageNumber, { center = false, viewportHeight = 0 } = {}) {
  const index = Math.max(0, Math.min(layout.offsets.length - 1, pageNumber - 1));
  const top = layout.offsets[index] || 0;
  if (!center) return Math.max(0, top);
  const height = layout.heights[index]?.height || 0;
  return Math.max(0, top - (viewportHeight - height) / 2);
}

export function clampPage(page, numPages) {
  return Math.min(Math.max(1, Math.trunc(page || 1)), Math.max(1, numPages));
}

export function movePage(page, delta, numPages) {
  return clampPage(Math.trunc(page) + delta, numPages);
}

export function parsePageInput(value, numPages) {
  const text = String(value ?? '').trim().replace(/[^\d]/g, '');
  if (!text) return null;
  const parsed = Number.parseInt(text, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > numPages) return null;
  return parsed;
}

export function zoomPercent(scale) {
  return `${Math.round(clampZoom(scale) * 100)}%`;
}

export function layoutSignature(layout) {
  return `${layout.scale}:${layout.offsets.length}:${Math.round(layout.total)}`;
}
