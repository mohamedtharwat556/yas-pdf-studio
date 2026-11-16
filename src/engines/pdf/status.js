// Kept separate from the engine barrel so the app shell can list engine states without pulling
// the ~340 KB PDF.js parser into the startup chunk.
export const pdfEngineStatus = {
  id: 'pdf',
  label: 'PDF engine',
  phase: 'Phase 02',
  available: true,
  note: 'Import, rendering, navigation, zoom, thumbnails and text search are implemented. Scanned pages are read by the OCR engine and their text is searched with the same loop.',
};

export async function loadPdfEngineStatus() {
  const { pdfEngineVersion, workerAvailable } = await import('./pdfEngine');
  return {
    ...pdfEngineStatus,
    version: pdfEngineVersion(),
    worker: workerAvailable(),
  };
}

export default pdfEngineStatus;
