import { classifyRenderFailure } from './pdfEngine';
import { acquirePage, releasePage } from './pdfPageLease.js';
import { normalizeRotation } from '../pages/sheetModel';

export const RENDER_ERROR = {
  CANCELLED: 'cancelled',
  FAILED: 'failed',
};

// A 4K board at 250% zoom can otherwise ask for a canvas larger than a mobile GPU backing store
// tolerates, so the device-pixel budget is capped and the ratio is reduced instead.
const DEFAULT_MAX_DEVICE_PIXELS = 12_000_000;
export { DEFAULT_MAX_DEVICE_PIXELS };

export function readDevicePixelRatio(max = 3) {
  const value = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(value, max);
}

// A sheet can be turned by the reader on top of whatever turn the page already carries in the file, so the
// two are added together and handed to PDF.js: it is the viewport, not the canvas, that decides which way
// up a page paints, and a turned viewport swaps the width and the height for free.
export function planViewport({ page, scale, rotation = 0, dpr = readDevicePixelRatio(), maxDevicePixels = DEFAULT_MAX_DEVICE_PIXELS }) {
  const extra = normalizeRotation(rotation);
  const pageRotation = Number.isFinite(page?.rotate) ? page.rotate : 0;
  const viewportFor = (factor) =>
    extra === 0
      ? page.getViewport({ scale: factor })
      : page.getViewport({ scale: factor, rotation: pageRotation + extra });
  const base = viewportFor(1);
  const cssWidth = Math.max(1, base.width * scale);
  const cssHeight = Math.max(1, base.height * scale);
  let ratio = Math.max(1, dpr);
  const devicePixels = () => cssWidth * ratio * cssHeight * ratio;
  if (devicePixels() > maxDevicePixels) {
    ratio = Math.max(1, Math.sqrt(maxDevicePixels / (cssWidth * cssHeight)));
  }
  const viewport = viewportFor(scale * ratio);
  return {
    viewport,
    cssWidth,
    cssHeight,
    deviceWidth: Math.max(1, Math.floor(viewport.width)),
    deviceHeight: Math.max(1, Math.floor(viewport.height)),
    ratio,
    scale,
    rotation: extra,
    capped: ratio < Math.max(1, dpr),
  };
}

export function sizeCanvas(canvas, plan) {
  if (!canvas) return;
  canvas.width = plan.deviceWidth;
  canvas.height = plan.deviceHeight;
  canvas.style.width = `${plan.cssWidth}px`;
  canvas.style.height = `${plan.cssHeight}px`;
}

// Handing the backing store back to the browser is the only reliable way to drop it on low-spec boards.
export function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
  const context = canvas.getContext('2d');
  context?.clearRect(0, 0, 0, 0);
}

export async function renderPage({
  page,
  canvas,
  scale,
  rotation = 0,
  dpr = readDevicePixelRatio(),
  maxDevicePixels = DEFAULT_MAX_DEVICE_PIXELS,
  background = '#ffffff',
  intent = 'display',
  signal = null,
  onFrameBudget = null,
}) {
  if (!page || !canvas) throw new Error('renderPage needs a page and a canvas.');
  if (signal?.aborted) {
    return { cancelled: true, error: null, plan: null, durationMs: 0 };
  }

  const plan = planViewport({ page, scale, rotation, dpr, maxDevicePixels });
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas 2D context unavailable on this device.');

  sizeCanvas(canvas, plan);
  const started = performance.now();
  let task = null;

  try {
    task = page.render({
      canvasContext: context,
      viewport: plan.viewport,
      background,
      intent,
      // Yielding between chunks keeps scroll and touch response alive while a page paints.
      onContinue: onFrameBudget
        ? (continueRender) => onFrameBudget(continueRender)
        : (continueRender) => continueRender(),
    });
    if (signal) signal.addEventListener('abort', () => task.cancel(), { once: true });
    await task.promise;
    return {
      cancelled: false,
      error: null,
      plan,
      durationMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    const failure = classifyRenderFailure(error);
    return {
      cancelled: failure.code === RENDER_ERROR.CANCELLED,
      error: failure,
      plan,
      durationMs: Math.round(performance.now() - started),
    };
  }
}

export async function renderThumbnail({ doc, pageNumber, canvas, targetWidth = 132, rotation = 0, dpr = readDevicePixelRatio(), signal = null }) {
  try {
    const page = await acquirePage(doc, pageNumber);
    if (signal?.aborted) return { cancelled: true, error: null, plan: null, durationMs: 0 };
    // A tile in the rail has one width whatever shape the page is, so a page lying on its side is scaled
    // against the side that is actually across the tile rather than against the page's own width.
    const extra = normalizeRotation(rotation);
    const pageRotation = Number.isFinite(page?.rotate) ? page.rotate : 0;
    const across = extra === 90 || extra === 270 ? page.getViewport({ scale: 1, rotation: pageRotation + extra }) : page.getViewport({ scale: 1 });
    const scale = Math.max(0.02, targetWidth / across.width);
    return await renderPage({ page, canvas, scale, rotation, dpr, signal, maxDevicePixels: 4_000_000 });
  } finally {
    releasePage(doc, pageNumber);
  }
}

export function scheduleFrame(callback) {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => callback());
    return;
  }
  setTimeout(callback, 16);
}

// Boards with a weak GPU stall badly when several pages paint at once, so paints are serialised
// through a small pool and the newest request always wins its slot.
export function createRenderLimiter(limit = 2) {
  const max = Math.max(1, Math.trunc(limit));
  const queue = [];
  let running = 0;

  const release = (job) => {
    if (job.released) return;
    job.released = true;
    running -= 1;
    pump();
  };

  const pump = () => {
    while (running < max && queue.length) {
      const job = queue.shift();
      if (job.cancelled) continue;
      job.released = false;
      running += 1;
      Promise.resolve()
        .then(job.task)
        .then(job.resolve, job.reject)
        .finally(() => release(job));
    }
  };

  return {
    get pending() {
      return queue.length;
    },
    get active() {
      return running;
    },
    run(task) {
      let job = null;
      const promise = new Promise((resolve, reject) => {
        job = { task, resolve, reject, cancelled: false, released: true };
      });
      // Callers cancel jobs without awaiting them, so a rejected task must not surface as unhandled.
      promise.catch(() => null);
      queue.push(job);
      pump();
      return {
        promise,
        cancel() {
          if (!job) return;
          job.cancelled = true;
          const at = queue.indexOf(job);
          if (at >= 0) queue.splice(at, 1);
          // A page render abandoned mid-flight can be waiting on a document that is already closed,
          // in which case its promise never settles; the slot is handed back immediately instead.
          release(job);
        },
      };
    },
    drain() {
      queue.splice(0, queue.length).forEach((job) => {
        job.cancelled = true;
      });
    },
  };
}

export default { renderPage, renderThumbnail, releaseCanvas, planViewport, readDevicePixelRatio };
