export const drawingEngineStatus = {
  id: 'drawing',
  label: 'Drawing engine',
  phase: 'Phase 03',
  available: true,
  note: 'Pointer capture, stroke smoothing, shape geometry, hit testing and undo/redo.',
};

export * from './drawMath.js';
export * from './drawHistory.js';

export default drawingEngineStatus;
export * from './shapeRecognize.js';
