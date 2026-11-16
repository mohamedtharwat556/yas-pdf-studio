import { pdfEngineStatus } from './pdf/status';
import { ocrEngineStatus } from './ocr/status';
import { drawingEngineStatus } from './drawing';
import { annotationEngineStatus } from './annotation';
import { geometryEngineStatus } from './geometry';
import { exportEngineStatus } from './export/status';

export const ENGINES = [
  pdfEngineStatus,
  ocrEngineStatus,
  drawingEngineStatus,
  annotationEngineStatus,
  geometryEngineStatus,
  exportEngineStatus,
];

export const PHASE_SCOPE = {
  shell: 'implemented',
  localLibrary: 'implemented',
  settings: 'implemented',
  diagnostics: 'implemented',
  presentation: 'implemented',
  pdfRendering: 'implemented',
  pdfNavigation: 'implemented',
  pdfZoom: 'implemented',
  pdfSearch: 'implemented',
  pdfOcr: 'implemented',
  drawing: 'implemented',
  annotations: 'implemented',
  geometry: 'implemented',
  export: 'implemented',
};

export {
  pdfEngineStatus,
  ocrEngineStatus,
  drawingEngineStatus,
  annotationEngineStatus,
  geometryEngineStatus,
  exportEngineStatus,
};
