export const ICONS = {
  share: { c: [{ cx: 18, cy: 5, r: 2.5 }, { cx: 6, cy: 12, r: 2.5 }, { cx: 18, cy: 19, r: 2.5 }], d: ['M8.2 10.8l7.6-4.4', 'M8.2 13.2l7.6 4.4'] },
  search: { c: [{ cx: 11, cy: 11, r: 7 }], d: ['M20 20l-4.4-4.4'] },
  more: { c: [{ cx: 12, cy: 5, r: 1.3 }, { cx: 12, cy: 12, r: 1.3 }, { cx: 12, cy: 19, r: 1.3 }], d: [] },
  shapes: { c: [{ cx: 16.5, cy: 7.5, r: 4 }], d: ['M3 21h9v-9H3z'] },
  pages: { d: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'] },
  home: { d: ['M3 11 12 4l9 7', 'M5 10v10h5v-6h4v6h5V10'] },
  filePlus: { d: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M12 12v6', 'M9 15h6'] },
  clock: { c: [{ cx: 12, cy: 12, r: 9 }], d: ['M12 7v5l3 2'] },
  library: { d: ['M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'] },
  pen: { d: ['M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z', 'M14 6l4 4'] },
  marker: { d: ['M5 19h5l9-9-5-5-9 9z', 'M10 19l3-3', 'M15 5l4 4'] },
  line: { d: ['M5 19 19 5'] },
  square: { d: ['M5 5h14v14H5z'] },
  ellipse: { c: [{ cx: 12, cy: 12, r: 8 }], d: [] },
  arrowTool: { d: ['M5 19 19 5', 'M12 5h7v7'] },
  textTool: { d: ['M5 6h14', 'M12 6v13', 'M9 19h6'] },
  eraser: { d: ['M9 19h10', 'M5 14l6-6 6 6-5 5H8z'] },
  // Three overlapping discs is the figure every design tool uses for "colours", and it reads at a glance on
  // a board where the teacher is looking for a swatch rather than a word.
  palette: { c: [{ cx: 8.8, cy: 9.2, r: 4.2 }, { cx: 15.2, cy: 9.2, r: 4.2 }, { cx: 12, cy: 14.6, r: 4.2 }], d: [] },
  cursor: { d: ['M5 4l13 6-5.5 1.8L10 18z'] },
  undo: { d: ['M9 15 4 10l5-5', 'M4 10h9a6 6 0 0 1 0 12H8'] },
  redo: { d: ['M15 15l5-5-5-5', 'M20 10h-9a6 6 0 0 0 0 12h5'] },
  zoomIn: { c: [{ cx: 11, cy: 11, r: 7 }], d: ['M20 20l-4.4-4.4', 'M11 8v6', 'M8 11h6'] },
  zoomOut: { c: [{ cx: 11, cy: 11, r: 7 }], d: ['M20 20l-4.4-4.4', 'M8 11h6'] },
  fit: { d: ['M4 12h16', 'M8 8l-4 4 4 4', 'M16 8l4 4-4 4'] },
  maximize: { d: ['M4 9V4h5', 'M15 4h5v5', 'M20 15v5h-5', 'M9 20H4v-5'] },
  minimize: { d: ['M9 4v5H4', 'M20 9h-5V4', 'M15 20v-5h5', 'M4 15h5v5'] },
  focus: { d: ['M4 9V5a1 1 0 0 1 1-1h4', 'M15 4h4a1 1 0 0 1 1 1v4', 'M20 15v4a1 1 0 0 1-1 1h-4', 'M9 20H5a1 1 0 0 1-1-1v-4'], c: [{ cx: 12, cy: 12, r: 2.4 }] },
  chevronLeft: { d: ['M15 5l-7 7 7 7'] },
  chevronRight: { d: ['M9 5l7 7-7 7'] },
  chevronUp: { d: ['M5 14l7-7 7 7'] },
  chevronDown: { d: ['M5 10l7 7 7-7'] },
  arrowLeft: { d: ['M20 12H4', 'M10 6l-6 6 6 6'] },
  arrowRight: { d: ['M4 12h16', 'M14 6l6 6-6 6'] },
  barFirst: { d: ['M6 5v14', 'M20 5 10 12l10 7z'] },
  barLast: { d: ['M18 5v14', 'M4 5l10 7L4 19z'] },
  trash: { d: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'] },
  check: { d: ['M5 13l4 4L19 7'] },
  close: { d: ['M6 6l12 12', 'M18 6 6 18'] },
  info: { c: [{ cx: 12, cy: 12, r: 9 }], d: ['M12 11v6', 'M12 7.5h.01'] },
  alert: { d: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17h.01'] },
  help: { c: [{ cx: 12, cy: 12, r: 9 }], d: ['M9.4 9.2A2.6 2.6 0 1 1 12.7 12c-.7.4-1.2 1-1.2 1.8v.4', 'M12 17h.01'] },
  download: { d: ['M12 4v10', 'M7 10l5 5 5-5', 'M4 19h16'] },
  refresh: { d: ['M20 12a8 8 0 1 1-2.6-5.9', 'M20 4v5h-5'] },
  settings: { d: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9'], c: [{ cx: 15, cy: 7, r: 2 }, { cx: 9, cy: 17, r: 2 }] },
  monitor: { d: ['M3 5h18v11H3z', 'M8 20h8', 'M12 16v4', 'M6 12l3-3 2 2 3-3'] },
  touch: { d: ['M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3'], c: [{ cx: 12, cy: 12, r: 5 }, { cx: 12, cy: 12, r: 1.6 }] },
  database: { d: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'] },
  layers: { d: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'] },
  panelLeft: { d: ['M4 5h16v14H4z', 'M9 5v14'] },
  globe: { c: [{ cx: 12, cy: 12, r: 9 }], d: ['M3 12h18', 'M12 3c3 3.4 3 14.6 0 18', 'M12 3c-3 3.4-3 14.6 0 18'] },
  contrast: { c: [{ cx: 12, cy: 12, r: 9 }], d: ['M12 3v18', 'M12 5a7 7 0 0 1 0 14z'] },
  typography: { d: ['M5 7V5h14v2', 'M12 5v14', 'M9 19h6'] },
  wifi: { d: ['M3 9a15 15 0 0 1 18 0', 'M6.5 12.5a10 10 0 0 1 11 0', 'M10 16a5 5 0 0 1 4 0'], c: [{ cx: 12, cy: 19, r: 1 }] },
  wifiOff: { d: ['M3 9a15 15 0 0 1 6-3.6', 'M15 5.6A15 15 0 0 1 21 9', 'M6.5 12.5a10 10 0 0 1 3-1.9', 'M14.5 11a10 10 0 0 1 3 1.5', 'M10 16a5 5 0 0 1 4 0', 'M4 4l16 16'], c: [{ cx: 12, cy: 19, r: 1 }] },
  grid: { d: ['M4 4h7v7H7z', 'M13 4h7v7h-7z', 'M4 13h7v7H7z', 'M13 13h7v7h-7z'] },
  // The geometry rail needs marks a teacher can pick out at arm's length on a board, so each glyph carries
  // the construction itself: two arms and a curve, a closed shape, two lines that never meet.
  angle: { d: ['M5 18h15', 'M5 18 17 6', 'M12 18a7 7 0 0 0-1.9-4.9'] },
  polygon: { d: ['M12 4l8 6-3 10H7L4 10z'] },
  parallel: { d: ['M4 18 14 6', 'M10 19 20 7'] },
  perpendicular: { d: ['M5 16h14', 'M9 4v12', 'M12 16v-3H9'] },
  bisector: { d: ['M5 18h14', 'M5 18 15 5', 'M5 18 19 11'] },
  midpoint: { d: ['M4 12h16', 'M12 8v8'] },
  ruler: { d: ['M3 8h18v8H3z', 'M7 8v3', 'M11 8v4', 'M15 8v3', 'M19 8v4'] },
  protractor: { d: ['M3 17a9 9 0 0 1 18 0', 'M3 17h18', 'M12 8v2', 'M6.6 11.6l1.4 1.4', 'M17.4 11.6 16 13'] },
  magnet: { d: ['M6 4v8a6 6 0 0 0 12 0V4', 'M6 4h4', 'M14 4h4', 'M6 10h4', 'M14 10h4'] },
  // The scientific panel's mark is the shape a learner already knows from the desk: a body, a display and a
  // field of keys, so it is not mistaken for the settings gear that sits beside it on the toolbar.
  timer: { c: [{ cx: 12, cy: 13, r: 8 }], d: ['M12 9v4l2.5 2', 'M9 2h6', 'M19 6l1.5-1.5'] },
  record: { c: [{ cx: 12, cy: 12, r: 9 }, { cx: 12, cy: 12, r: 4 }], d: [] },
  stop: { d: ['M7 7h10v10H7z'] },
  dice: { d: ['M5 5h14v14H5z'], c: [{ cx: 9, cy: 9, r: 0.9 }, { cx: 15, cy: 15, r: 0.9 }, { cx: 15, cy: 9, r: 0.9 }, { cx: 9, cy: 15, r: 0.9 }] },
  key: { c: [{ cx: 8, cy: 15, r: 4 }], d: ['M11 12l9-9', 'M17 6l3 3', 'M15 8l2 2'] },
  calculator: { d: ['M6 3h12v18H6z', 'M8.5 6h7v3.5h-7z', 'M9 13.5h.01', 'M12 13.5h.01', 'M15 13.5h.01', 'M9 17.5h.01', 'M12 17.5h.01', 'M15 17.5h.01'] },
  // The presentation marks are drawn from what the teacher sees on the board: a beam that lands in a point,
  // a shade that hides everything below the edge being pulled down, and a blank panel to write on.
  laser: { d: ['M4 20l8-8', 'M15 4l5 5', 'M13.5 9.5l3.5-3.5'], c: [{ cx: 17.5, cy: 6.5, r: 2.6 }] },
  spotlight: { c: [{ cx: 12, cy: 12, r: 9 }, { cx: 12, cy: 12, r: 3.4 }], d: [] },
  curtain: { d: ['M4 4h16', 'M6 4v16', 'M18 4v16', 'M6 4c2.4 6 2.4 10 0 16', 'M18 4c-2.4 6-2.4 10 0 16'] },
  board: { d: ['M4 5h16v11H4z', 'M12 16v4', 'M9 20h6', 'M8 9l4 4', 'M12 9l-4 4'] },
  // The rail's marks: a sheet turned a quarter, a sheet laid beside another, and the grip a tile is
  // picked up by. The turn is drawn as an open arc so it is never read as the reload arrow beside it.
  rotate: { d: ['M23 4v6h-6', 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10'] },
  copy: {
    d: [
      'M9 9h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z',
      'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
    ],
  },
  grip: {
    c: [
      { cx: 9, cy: 6, r: 1.1 },
      { cx: 15, cy: 6, r: 1.1 },
      { cx: 9, cy: 12, r: 1.1 },
      { cx: 15, cy: 12, r: 1.1 },
      { cx: 9, cy: 18, r: 1.1 },
      { cx: 15, cy: 18, r: 1.1 },
    ],
    d: [],
  },
  // A picture lifted in as a page: a frame with a horizon, a slope and the sun, so it is never read as the
  // document mark beside it.
  picture: { d: ['M4 5h16v14H4z', 'M4 16l4.5-4.5 3 3L15 11l5 5'], c: [{ cx: 9.5, cy: 9, r: 1.4 }] },
  // A printer reads as one at a glance: a sheet fed in at the top, the body that grips it, and the sheet it
  // hands back. The lower tray is drawn the way the picture frame is, so the two are never confused.
  printer: { d: ['M6 9V3h12v6', 'M6 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1', 'M6 14h12v8H6z'] },
  scissors: { c: [{ cx: 7.5, cy: 7, r: 2.5 }, { cx: 16.5, cy: 17, r: 2.5 }], d: ['M7.5 9.5l9 8', 'M20 4l-9 9', 'M4 20l9-9'] },
};

export const BRAND_MARK_PATHS = [
  'M6 6h4l4 7 4-7h4l-6 10v6h-4v-6z',
];

export default ICONS;
