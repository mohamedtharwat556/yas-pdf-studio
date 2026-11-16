import { acquirePage, releasePage, renderPage } from '../pdf';

// Painting a page for the recogniser rather than for the eye.
//
// Tesseract wants roughly 300 dots per inch to read small print, which is far more than the screen
// asks for, so the page is rendered from the file again at its own resolution instead of reusing the
// on-screen bitmap — that one is scaled to the board and may be a quarter of the pixels needed.
//
// The bitmap is not ours to keep: the caller passes in the canvas it also uses for nothing else, and
// it is sized by the render plan rather than by the layout.

export const OCR_TARGET_LONG_SIDE = 2200;
export const OCR_MIN_SCALE = 1.5;
export const OCR_MAX_SCALE = 3.5;
// A 2200-pixel-wide page is 6.6 million device pixels, comfortably inside a board's canvas budget;
// the cap only ever bites on a page whose own dimensions are already huge.
export const OCR_MAX_DEVICE_PIXELS = 9_000_000;

export function planOcrScale(page) {
  const base = page.getViewport({ scale: 1 });
  const longSide = Math.max(1, Math.max(base.width, base.height));
  const wanted = OCR_TARGET_LONG_SIDE / longSide;
  return Math.min(OCR_MAX_SCALE, Math.max(OCR_MIN_SCALE, wanted));
}

export function createOcrCanvas() {
  if (typeof document === 'undefined') return null;
  return document.createElement('canvas');
}

// Paints one file page into `canvas` at recognition resolution. The reader's ink is deliberately left
// out: a pen stroke through a line of text would be read as part of the letterforms.
export async function renderPageForOcr({ doc, pageNumber, canvas, rotation = 0, signal = null }) {
  if (!doc || !canvas || !Number.isFinite(pageNumber)) return { cancelled: false, error: new Error('renderPageForOcr needs a document, a page and a canvas.'), plan: null };
  let page = null;
  try {
    page = await acquirePage(doc, pageNumber);
    const result = await renderPage({
      page,
      canvas,
      scale: planOcrScale(page),
      rotation,
      dpr: 1,
      maxDevicePixels: OCR_MAX_DEVICE_PIXELS,
      background: '#ffffff',
      intent: 'print',
      signal,
    });
    return { cancelled: result.cancelled, error: result.error, plan: result.plan };
  } catch (error) {
    return { cancelled: false, error, plan: null };
  } finally {
    if (page) releasePage(doc, pageNumber);
  }
}

export default { planOcrScale, renderPageForOcr, createOcrCanvas };
