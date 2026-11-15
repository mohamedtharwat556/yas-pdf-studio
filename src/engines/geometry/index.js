export const geometryEngineStatus = {
  id: 'geometry',
  label: 'Geometry engine',
  phase: 'Phase 05',
  available: true,
  note: 'Object snapping, angle measurement, regular polygons, parallel and perpendicular constructions, and true-scale grid, ruler and protractor aids.',
};

export * from './angle.js';
export * from './shapes.js';
export * from './snap.js';
export * from './construct.js';
export * from './overlays.js';

export default geometryEngineStatus;
