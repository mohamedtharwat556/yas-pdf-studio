// Rasterize pages from an external PDF and turn them into image assets that can be inserted as sheets.
// The original file is not merged or rebuilt — that is Phase F — so the imported pages live as picture
// pages in the reading sequence, stored as PNG bitmaps at a chosen resolution.

import { loadDocument, closeDocument, acquirePage, releasePage, renderPage, planViewport, readDevicePixelRatio, sizeCanvas } from '../pdf';

const IMPORT_SCALE = 2; // 2× native size gives ~144 DPI quality (reasonable for rasterized pages)
const IMPORT_MAX_DEVICE_PIXELS = 4_000_000; // cap device canvas at 4MP to avoid memory blow-ups
const DEFAULT_MAX_PAGES = 50; // safety limit: refuse to import more than 50 pages at once

/**
 * Open an external PDF, rasterize a range of its pages as PNG bitmaps, and return the blobs plus their
 * natural page size in points. The caller can then save these as image assets and build sheets.
 * 
 * @param {Object} options
 * @param {Blob} options.file - the PDF file bytes
 * @param {number} [options.from=1] - first page to import (1-based, inclusive)
 * @param {number} [options.to] - last page to import (1-based, inclusive); defaults to all pages
 * @param {number} [options.scale=IMPORT_SCALE] - rendering scale (2 = double resolution)
 * @param {number} [options.maxPages=DEFAULT_MAX_PAGES] - refuse to import more than this many pages
 * @param {Function} [options.onProgress] - called with (current, total) as each page completes
 * @returns {Promise<Array<{blob, width, height, type}>>} - PNG blobs and their natural page size in points
 */
export async function rasterizePdfPages({ file, from = 1, to, scale = IMPORT_SCALE, maxPages = DEFAULT_MAX_PAGES, onProgress }) {
  if (!file || !(file instanceof Blob)) throw new Error('A PDF file is required');

  // Load the external document and validate the range
  const doc = await loadDocument({ source: file });
  if (!doc) throw new Error('The PDF file could not be opened');

  try {
    const numPages = doc.numPages || 0;
    if (numPages < 1) throw new Error('The PDF has no pages');

    const first = Math.max(1, Math.min(numPages, Math.trunc(Number(from)) || 1));
    const last = Math.max(first, Math.min(numPages, Number.isFinite(Number(to)) ? Math.trunc(Number(to)) : numPages));
    const count = last - first + 1;

    if (count > maxPages) {
      throw new Error(`Importing ${count} pages exceeds the limit of ${maxPages} pages at once`);
    }

    const pages = [];
    for (let i = first; i <= last; i += 1) {
      const page = await acquirePage(doc, i);
      if (!page) throw new Error(`Page ${i} could not be read`);

      try {
        // Render the page at the chosen scale into a temporary canvas, then extract a PNG blob
        const canvas = document.createElement('canvas');
        const dpr = readDevicePixelRatio();
        const plan = planViewport({ page, scale, rotation: 0, dpr, maxDevicePixels: IMPORT_MAX_DEVICE_PIXELS });
        sizeCanvas(canvas, plan);
        
        const renderResult = await renderPage({ 
          page, 
          canvas, 
          scale, 
          rotation: 0, 
          dpr,
          maxDevicePixels: IMPORT_MAX_DEVICE_PIXELS,
          background: '#ffffff'
        });

        if (renderResult.error || renderResult.cancelled) {
          throw renderResult.error || new Error('Render cancelled');
        }

        // Convert canvas to PNG blob
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas could not be converted to a blob'))), 'image/png', 1);
        });

        // The page's natural size in points (the upright viewport at scale 1)
        const base = page.getViewport({ scale: 1 });
        pages.push({ blob, width: base.width, height: base.height, type: 'image/png' });

        if (onProgress) onProgress(i - first + 1, count);
      } finally {
        releasePage(doc, i);
      }
    }

    return pages;
  } finally {
    closeDocument(doc);
  }
}
