// The status lives apart from the engine barrel on purpose: `engines/index.js` is reached from the app
// shell, and pulling pdf-lib's few hundred kilobytes into it would make every screen download the export
// engine whether or not anyone presses Export.
export const exportEngineStatus = {
  id: 'export',
  label: 'Export engine',
  phase: 'Phase 04',
  available: true,
  note: 'Flattened PDF with the ink written in, clean PDF without it, the pages as PNG or JPG, and a lesson package that carries the document, the ink as data and a manifest.',
};

export default exportEngineStatus;
