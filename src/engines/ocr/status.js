import { OCR_DEFAULT_LANGUAGE, OCR_SHIPPED_LANGUAGES, ocrSupported } from './ocrAssets';

// Kept out of the engine barrel on purpose: the app shell lists engine states on the settings screen,
// and reaching the engine module from there would pull tesseract.js and its worker into the startup
// chunk for a feature most sessions never touch.
export const ocrEngineStatus = {
  id: 'ocr',
  label: 'OCR engine',
  phase: 'Phase 06',
  available: true,
  note: 'Scanned pages are read on the device with a bundled Tesseract build, and the recognised text is stored with the page.',
};

export async function loadOcrEngineStatus() {
  return {
    ...ocrEngineStatus,
    worker: ocrSupported(),
    languages: OCR_SHIPPED_LANGUAGES.join('+'),
    defaultLanguage: OCR_DEFAULT_LANGUAGE,
  };
}

export default ocrEngineStatus;
