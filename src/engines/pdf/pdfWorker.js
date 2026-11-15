import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerSrc from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

const FONT_DATA_URL = '/pdfjs/standard_fonts/';

let configured = false;

export function configurePdfWorker() {
  if (configured) return pdfjs;
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  configured = true;
  return pdfjs;
}

export function pdfWorkerSource() {
  return workerSrc;
}

export function standardFontDataUrl() {
  return FONT_DATA_URL;
}

export function workerThreadSupported() {
  return typeof Worker !== 'undefined';
}

export function pdfJsVersion() {
  return pdfjs.version;
}

export default pdfjs;
