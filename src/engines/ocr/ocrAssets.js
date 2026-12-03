// tesseract.js reaches for a CDN three times when it is left to its defaults: the worker script, the
// WebAssembly core and the language traineddata. A school board with no network cannot fetch any of
// them, so every path is pointed at the copies `scripts/copy-ocr-assets.mjs` writes into `public/ocr`
// and the service worker precaches. The values here are the single place that mapping is written down.

export const OCR_ROOT = '/ocr/';
export const OCR_WORKER_PATH = `${OCR_ROOT}worker.min.js`;
export const OCR_CORE_PATH = `${OCR_ROOT}core`;
export const OCR_LANG_PATH = `${OCR_ROOT}lang`;

// The models the vendor script ships. Arabic comes first because the lesson material is Arabic-first
// and the first language in a `ara+eng` set is the one whose shape model leads the line.
export const OCR_SHIPPED_LANGUAGES = ['ara', 'eng'];
export const OCR_DEFAULT_LANGUAGE = 'ara+eng';

// `cacheMethod: 'none'` keeps tesseract's own copy of the traineddata out of IndexedDB. The default
// writes the *ungzipped* model — tens of megabytes — into a second database next to the studio's own,
// which is a lot of storage to spend avoiding one local read per session.
//
// The Android packager unzips every `.gz` asset it is given and drops the extension, so inside the APK the
// models are `ara.traineddata`, already inflated. Asking for the `.gz` name there is a 404 and OCR never
// starts; the Android build is told to read the plain files instead.
export function isAndroidShell() {
  try {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && cap.getPlatform?.() === 'android');
  } catch {
    return false;
  }
}

export function ocrWorkerOptions() {
  return {
    workerPath: OCR_WORKER_PATH,
    corePath: OCR_CORE_PATH,
    langPath: OCR_LANG_PATH,
    cacheMethod: 'none',
    gzip: !isAndroidShell(),
  };
}

// Whether this browser can run the engine at all. Kept here rather than in the engine module so the
// status screen can ask the question without pulling tesseract.js and its worker into the bundle.
export function ocrSupported() {
  return typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';
}

export function normalizeOcrLanguages(languages) {
  const list = Array.isArray(languages)
    ? languages
    : String(languages || '').split('+');
  const cleaned = list.map((code) => String(code || '').trim().toLowerCase()).filter(Boolean);
  return cleaned.length ? cleaned.join('+') : OCR_DEFAULT_LANGUAGE;
}
