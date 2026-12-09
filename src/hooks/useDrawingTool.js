import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../app/providers/SettingsProvider';
import { PALETTE, PRESENTATION_TOOLS, WIDTHS, toolDefaults } from '../engines/annotation/annotationModel.js';
import { clampSides } from '../engines/geometry/shapes.js';
import { GRID_SPACINGS } from '../engines/geometry/overlays.js';
import { loadToolStyle, saveToolStyle } from '../services/db/annotations.js';
import { ERASER_SIZES, PALM_ERASE_LEVELS } from '../services/db/settings.js';

const DEFAULT_STYLE = { color: PALETTE[0], width: WIDTHS[1], altColor: PALETTE[3] };
const GRID_STEPS = GRID_SPACINGS.map((entry) => entry.pt);
const AID_KINDS = ['ruler', 'protractor'];
const NO_PRESENT = { point: null, pointPage: null, curtain: 1, curtainPage: null };

// The rail holds one interaction state for the whole viewer: which tool answers a pointer, the pen style it
// draws with, and which ink item is selected. Style is remembered between documents because a teacher who
// works in red does not want to pick red again every lesson.
//
// The geometry preferences sit on the same object for the same reason the colour does: the overlay, the
// construction maths and the ruler all have to agree on what snapping means right now, and a second copy of
// that decision is how a shape snaps on screen and lands off-grid in the file. The ruler and the protractor
// are deliberately not persisted — they are laid down for one explanation and swept away with the board.
export default function useDrawingTool() {
  const { settings, update } = useApp();
  // A teacher opens a lesson to write on it, so the pen is in hand from the start. Two fingers still move
  // and zoom the page, and Select is one tap away on the rail.
  const [tool, setToolState] = useState('pen');
  const [style, setStyle] = useState(DEFAULT_STYLE);
  const [selectedId, setSelectedId] = useState(null);
  const [aid, setAid] = useState(null);
  const [present, setPresent] = useState(NO_PRESENT);
  // The pen turned over by hand. Many classroom boards cannot tell the two ends of a passive pen apart, so
  // the teacher flips it on screen instead: while this is on, every stroke is written in the back colour.
  const [manualBack, setManualBack] = useState(false);
  const toggleManualBack = useCallback(() => setManualBack((on) => !on), []);
  const styleLoadedRef = useRef(false);

  useEffect(() => {
    if (styleLoadedRef.current) return undefined;
    let active = true;
    loadToolStyle()
      .then((stored) => {
        if (active && stored) setStyle((current) => ({ ...current, ...stored }));
      })
      .catch(() => null)
      .finally(() => {
        styleLoadedRef.current = true;
      });
    return () => {
      active = false;
    };
  }, []);

  const setTool = useCallback(
    (next) => {
      setToolState(next);
      // Selection belongs to the select tool; an ink tool must not inherit a stray bounding box.
      setSelectedId(null);
      // A ruler laid down stays on the sheet when the pen comes back: it is a straight edge, and the stroke
      // drawn beside it has to line up with the centimetres still on screen. Only the other piece of
      // apparatus displaces it, so one board never carries two overlapping aids, and reaching for the ruler
      // that is already lying there keeps it exactly where it was put.
      if (AID_KINDS.includes(next)) setAid((current) => (current && current.kind === next ? current : null));
      // A light beam has no meaning once the pen comes back: leaving the spotlight tool puts the light out,
      // while the curtain is kept — it is the point of the thing to write on the part it has uncovered.
      if (!PRESENTATION_TOOLS.includes(next) || next === 'curtain') setPresent((current) => ({ ...current, point: null, pointPage: null }));
    },
    []
  );

  const updateStyle = useCallback((patch) => {
    setStyle((current) => {
      const next = { ...current, ...patch };
      saveToolStyle(next).catch(() => null);
      return next;
    });
  }, []);

  const sides = clampSides(settings.polygonSides);
  const gridStep = GRID_STEPS.includes(Number(settings.geometryGridStep)) ? Number(settings.geometryGridStep) : GRID_STEPS[1];
  const snapOn = settings.geometrySnap !== false;
  const gridOn = settings.geometryGrid === true;
  // The wipe reads the same two preferences in the overlay and in the settings screen, so the threshold the
  // teacher chose is one number, not two that can drift apart.
  // Palm wipe is off for good: on infrared boards the writing hand set it off. The eraser tool wipes.
  const palmErase = false;
  const palmThreshold = PALM_ERASE_LEVELS[settings.palmSensitivity] || PALM_ERASE_LEVELS.balanced;
  // What the other end of the stylus does is a preference, so both the rail and the gesture machine read
  // it from here instead of keeping a copy that could fall out of step with the settings screen.
  // The back of the pen (or the swap button) always writes in the second colour.
  const penBackAction = 'color';
  // One eraser size for the rail, the back of the pen and the palm, kept as a preference so the circle a
  // teacher chose this morning is the one in their hand this afternoon.
  const eraserSize = ERASER_SIZES[settings.eraserSize] ? settings.eraserSize : 'medium';
  const eraserRadius = ERASER_SIZES[eraserSize];
  const setEraserSize = useCallback((next) => update('eraserSize', ERASER_SIZES[next] ? next : 'medium'), [update]);
  const shapeAssist = settings.shapeAssist === true;
  const toggleShapeAssist = useCallback(() => update('shapeAssist', !shapeAssist), [shapeAssist, update]);
  const togglePalm = useCallback(() => update('palmErase', !palmErase), [palmErase, update]);
  const penTipDetect = settings.penTipDetect === 'size' ? 'size' : 'button';
  const penTipSize = Number(settings.penTipSize) > 0 ? Number(settings.penTipSize) : 0;
  // What a bare finger does on the page: write like the pen, or move the page while only the pen writes.
  // On a board that reports both ends of the pen as a touch the finger cannot be told from the pen, so
  // there the finger always writes.
  const fingerMode = settings.fingerMode === 'pan' && penTipDetect !== 'size' ? 'pan' : 'write';

  const setSides = useCallback((next) => update('polygonSides', clampSides(next)), [update]);
  const toggleSnap = useCallback(() => update('geometrySnap', !snapOn), [snapOn, update]);
  const toggleGrid = useCallback(() => update('geometryGrid', !gridOn), [gridOn, update]);
  const cycleGridStep = useCallback(() => {
    const index = GRID_STEPS.indexOf(gridStep);
    update('geometryGridStep', GRID_STEPS[(index + 1) % GRID_STEPS.length]);
  }, [gridStep, update]);

  // `variant` is the tip the teacher is writing with: the nib by default, and the back of the pen when it
  // is flipped over. A pen with two colours is one pen, so the second colour rides on the same style
  // object and every ink tool — not just the pen — answers with it.
  const styleFor = useCallback(
    (wanted, variant = null) => {
      const defaults = toolDefaults(wanted);
      const color = (variant === 'back' ? style.altColor : style.color) || defaults.color;
      if (wanted === 'highlighter') {
        return { color, width: Math.max(10, style.width * 4), opacity: defaults.opacity };
      }
      if (wanted === 'text') return { color, width: defaults.width, opacity: 1, fontSize: defaults.fontSize };
      // A polygon carries its side count the way a pen carries its colour: the teacher sets it once and the
      // next ten shapes all match the last one.
      if (wanted === 'polygon') return { color, width: style.width, opacity: 1, sides };
      return { color, width: style.width, opacity: 1 };
    },
    [style, sides]
  );

  const placeAid = useCallback((kind, pageNumber, point) => {
    setAid({ kind, pageNumber, x: point.x, y: point.y, angle: 0 });
  }, []);

  const moveAid = useCallback((patch) => {
    setAid((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const clearAid = useCallback(() => setAid(null), []);

  // A presentation tool points at the sheet instead of marking it, so where the light is and how much of
  // the page the curtain has uncovered are kept here and nowhere else. Nothing in this block is written to
  // IndexedDB and nothing can reach an exported file.
  const setPresentPoint = useCallback((pageNumber, point) => {
    setPresent((current) =>
      current.pointPage === pageNumber && current.point && current.point.x === point.x && current.point.y === point.y
        ? current
        : { ...current, point, pointPage: pageNumber }
    );
  }, []);

  const clearPresentPoint = useCallback(() => {
    setPresent((current) => (current.point === null && current.pointPage === null ? current : { ...current, point: null, pointPage: null }));
  }, []);

  const setCurtain = useCallback((pageNumber, progress) => {
    const value = Number(progress);
    const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
    setPresent((current) =>
      current.curtainPage === pageNumber && current.curtain === clamped ? current : { ...current, curtainPage: pageNumber, curtain: clamped }
    );
  }, []);

  const clearCurtain = useCallback(() => {
    setPresent((current) => (current.curtainPage === null && current.curtain === 1 ? current : { ...current, curtain: 1, curtainPage: null }));
  }, []);

  return useMemo(
    () => ({
      tool,
      setTool,
      style,
      updateStyle,
      styleFor,
      selectedId,
      select: setSelectedId,
      clearSelection: () => setSelectedId(null),
      palette: PALETTE,
      widths: WIDTHS,
      sides,
      setSides,
      snapOn,
      toggleSnap,
      gridOn,
      gridStep,
      toggleGrid,
      cycleGridStep,
      palmErase,
      palmThreshold,
      penBackAction,
      eraserSize,
      eraserRadius,
      setEraserSize,
      togglePalm,
      manualBack,
      toggleManualBack,
      shapeAssist,
      toggleShapeAssist,
      penTipDetect,
      penTipSize,
      fingerMode,
      aid,
      placeAid,
      moveAid,
      clearAid,
      present,
      setPresentPoint,
      clearPresentPoint,
      setCurtain,
      clearCurtain,
    }),
    [
      tool,
      setTool,
      style,
      updateStyle,
      styleFor,
      selectedId,
      sides,
      setSides,
      snapOn,
      toggleSnap,
      gridOn,
      gridStep,
      toggleGrid,
      cycleGridStep,
      palmErase,
      palmThreshold,
      penBackAction,
      eraserSize,
      eraserRadius,
      setEraserSize,
      togglePalm,
      manualBack,
      toggleManualBack,
      shapeAssist,
      toggleShapeAssist,
      penTipDetect,
      penTipSize,
      fingerMode,
      aid,
      placeAid,
      moveAid,
      clearAid,
      present,
      setPresentPoint,
      clearPresentPoint,
      setCurtain,
      clearCurtain,
    ]
  );
}
