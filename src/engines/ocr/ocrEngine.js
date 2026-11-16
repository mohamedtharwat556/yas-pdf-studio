import { createWorker, OEM } from 'tesseract.js';
import { OCR_DEFAULT_LANGUAGE, normalizeOcrLanguages, ocrWorkerOptions } from './ocrAssets';
import { ocrRecordFromResult } from './ocrLayout';

// One worker for the whole session.
//
// Building a worker means loading ~3.7 MB of WebAssembly and a language model, which costs seconds on
// a board. Doing that per page would make a 40-page scan unusable, so the worker is opened once, kept
// alive across pages, and only rebuilt when a different language set is asked for. Every entry point
// goes through one mutex: two callers racing to open a worker would otherwise each pay for a worker
// and one of them would be leaked.

export const OCR_STATUS = {
  IDLE: 'idle',
  LOADING: 'loading',
  READY: 'ready',
  RUNNING: 'running',
  FAILED: 'failed',
};

// The statuses tesseract reports while a page is being read. `recognizing text` is the only one that
// moves while the page itself is being processed; the rest are the one-off cost of starting up.
export const OCR_PHASE = {
  LOADING: 'loading',
  RECOGNIZING: 'recognizing',
};

const LOADING_STATUSES = new Set([
  'loading tesseract core',
  'initializing tesseract',
  'loading language traineddata',
  'initializing api',
]);

export function ocrPhaseForStatus(status) {
  return LOADING_STATUSES.has(status) ? OCR_PHASE.LOADING : OCR_PHASE.RECOGNIZING;
}

let session = null;
let mutex = Promise.resolve();

function withLock(task) {
  const run = mutex.then(task, task);
  // The chain must survive a rejected task, otherwise one failure would wedge every later call.
  mutex = run.then(() => undefined, () => undefined);
  return run;
}

function toProgress(message) {
  const progress = Number.isFinite(message?.progress) ? message.progress : 0;
  const status = typeof message?.status === 'string' ? message.status : '';
  return { status, phase: ocrPhaseForStatus(status), progress: Math.min(1, Math.max(0, progress)) };
}

async function closeSession() {
  const current = session;
  session = null;
  if (!current) return;
  try {
    await current.worker.terminate();
  } catch {
    // A worker that already crashed has nothing left to shut down.
  }
}

async function openSession(languages, onProgress) {
  const worker = await createWorker(languages, OEM.LSTM_ONLY, {
    ...ocrWorkerOptions(),
    logger: (message) => {
      if (onProgress) onProgress(toProgress(message));
    },
    // Recognition failures are reported per job as well; this only stops one bad page from throwing
    // out of the worker's message loop and taking the whole session with it.
    errorHandler: (error) => console.warn('[ocr]', error),
  });
  return { languages, worker };
}

export function ocrSessionLanguages() {
  return session?.languages || null;
}

export function ocrWorkerActive() {
  return Boolean(session);
}

// Returns a worker whose language model is loaded and ready to read a page.
export function acquireOcrWorker({ languages = OCR_DEFAULT_LANGUAGE, onProgress = null } = {}) {
  const wanted = normalizeOcrLanguages(languages);
  return withLock(async () => {
    if (session && session.languages === wanted) return session.worker;
    if (session) await closeSession();
    session = await openSession(wanted, onProgress);
    return session.worker;
  });
}

// Hands the WebAssembly heap back. Called when the studio is torn down rather than between pages.
export function releaseOcrWorker() {
  return withLock(() => closeSession());
}

// Reads one already-painted bitmap. The caller owns the canvas because it also owns the page render
// that filled it; this function only decides what the pixels say.
export async function recognizeCanvas(canvas, {
  pageNumber = null,
  pageId = null,
  documentId = null,
  languages = OCR_DEFAULT_LANGUAGE,
  onProgress = null,
  viewport = null,
} = {}) {
  if (!canvas || !(canvas.width > 0) || !(canvas.height > 0)) {
    throw new Error('recognizeCanvas needs a painted canvas.');
  }
  const language = normalizeOcrLanguages(languages);
  const worker = await acquireOcrWorker({ languages: language, onProgress });
  const { data } = await worker.recognize(canvas, {}, { text: true, tsv: true });
  return ocrRecordFromResult(data, {
    pageNumber,
    pageId,
    documentId,
    width: canvas.width,
    height: canvas.height,
    language,
    // The viewport the bitmap was painted with is what turns a box measured in pixels back into the
    // page's own points, which is the only form the highlighter can survive a zoom or a turn in.
    viewport,
  });
}

export default { acquireOcrWorker, releaseOcrWorker, recognizeCanvas };
