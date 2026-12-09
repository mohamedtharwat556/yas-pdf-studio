import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendPoint,
  clampToPage,
  constrainShape,
  distance,
  distanceToSegment,
  eraseFromItem,
  hitTest,
  recognizeShape,
  rectFromPoints,
  resizeItem,
  simplify,
  translateItem,
} from '../engines/drawing';
import { PRESENTATION_TOOLS, createItem, findItem, isTwoPointTool } from '../engines/annotation';
import {
  SNAP_RADIUS_PX,
  angleBisector,
  bisectorFromPoints,
  magnetPoint,
  midpointTick,
  nearestSegment,
  parallelThrough,
  perpendicularFromPoint,
  perpendicularThrough,
  snapDirection,
  snapPolygonCorner,
} from '../engines/geometry';
import { AID_TOOLS, HANDLE_PX, MIN_SHAPE_PX, MOVE_PX, handleAt, oppositeCorner, padFor, selectionBox } from '../engines/annotation/inkLayout';
import { toSourcePoint, toVisualPoint } from '../engines/pages';
import { createId } from '../utils/id';
import { INK_CANCEL_EVENT, pinchState } from './pinchState';

const NOTICE_MS = 2000;

// The tools that the on-screen flip recolours: everything that leaves a stroke of the pen's colour.
const MANUAL_BACK_TOOLS = ['pen', 'highlighter', 'line', 'rectangle', 'ellipse', 'arrow', 'angle', 'polygon', 'parallel', 'perpendicular', 'bisector', 'midpoint'];

// A fingertip contact is narrow in at least one dimension; the back of the hand or the palm lays down a
// broad patch in both. Since boards disagree about how large they report a finger, the preference stays off
// until the teacher opts in.
const PALM_CONTACT_PX = 26;

// Infrared boards cannot measure a contact: a palm arrives as several touch points at once, a hand's width
// apart at most. Two touches that land this close together, this close in time, are one hand on the glass —
// never a pinch and never two writers — and they wipe the board.
const PALM_CLUSTER_PX = 150;
const PALM_CLUSTER_MS = 450;
const PALM_STILL_PX = 24;

function isPalmContact(event, threshold) {
  if (event.pointerType !== 'touch') return false;
  return (event.width || 0) >= threshold && (event.height || 0) >= threshold;
}

// The back of a stylus is the pointer model's "eraser" button: while that end is in contact the event
// carries button 5 and the fifth button bit, value 32. Pen drivers disagree about which of the two they
// fill in, so either one is enough — and a mouse never reports either, so a right click stays a right click.
function isPenBack(event) {
  return event.button === 5 || (event.buttons & 32) === 32;
}

// The size of a contact in screen pixels. A driver that cannot measure reports 1 (or nothing), which reads
// as the thinnest possible tip — so a board without contact sizes simply never sees the back of the pen.
function contactSize(event) {
  return Math.max(Number(event.width) || 0, Number(event.height) || 0);
}

// The element that actually scrolls the page stack: the nearest ancestor whose content overflows it.
function scrollerOf(node) {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    const scrolls = /(auto|scroll)/.test(style.overflowY + style.overflowX);
    if (scrolls && (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)) return el;
  }
  return document.scrollingElement || document.documentElement;
}

// The pointer state machine. It owns the whole life of a gesture — what the finger started, what the page
// answers with, and what gets written when it ends — and nothing about how any of it looks. Painters read
// the items; this reads the pointer.
//
// Two rules hold the whole thing together, and both are about ownership:
//   • one sheet, one pointer — a second finger may not take a stroke away from the hand that began it;
//   • one teardown — a gesture ends the same way whether it landed, was cancelled, or had its capture
//     stolen, so a half-drawn stroke can never be left standing.
//
// Everything that needs the document (the page geometry, the snap candidates, the tool style) is handed in
// already computed: the machine decides *when* to consult them, the caller decides *what* they are.
export default function useInkGestures({
  svgRef,
  pageNumber,
  metric,
  rotation = 0,
  scale,
  viewWidth,
  viewHeight,
  unit,
  items,
  tool,
  styleFor,
  sides,
  snapOn,
  activeGrid,
  candidates,
  referenceLines,
  referenceAngles,
  palmErase = false,
  palmThreshold = PALM_CONTACT_PX,
  penBackAction = 'color',
  ink,
  draw,
  labels,
  openEditor,
  editing,
  acceptEditor,
}) {
  const gestureRef = useRef(null);
  const gesturePointerRef = useRef(null);
  const fallbackPointerRef = useRef(null);
  const draftRef = useRef(null);
  const frameRef = useRef(0);
  const partialRef = useRef(null);
  const noticeTimerRef = useRef(0);
  const [draft, setDraft] = useState(null);
  const [partial, setPartial] = useState(null);
  const [notice, setNotice] = useState(null);
  // Where the wipe is right now, in the page's own frame. The overlay paints it as a ring the width of the
  // reach that is actually erasing, so a hand writing with a stylus can see what it is about to take out.
  const [eraseHint, setEraseHint] = useState(null);
  // The nib dot rides under a hovering pen so its owner can see where the stroke will start. It is a
  // decoration of the pointer, not a gesture, so it lives beside the draft rather than inside it.
  const [hover, setHover] = useState(null);
  // Strokes of the other hands on the board. The first pointer owns the full gesture machine; every pointer
  // that lands while it is busy gets a pen or an eraser of its own here, so two students can solve side by
  // side and the teacher can wipe while a pupil writes.
  const sideRef = useRef(new Map());
  const sideFrameRef = useRef(0);
  const [sideDrafts, setSideDrafts] = useState([]);
  const hoverRef = useRef(null);
  const hoverFrameRef = useRef(0);

  useEffect(
    () => () => {
      const fallback = fallbackPointerRef.current;
      if (!fallback) return;
      window.removeEventListener('pointerup', fallback);
      window.removeEventListener('pointercancel', fallback);
      fallbackPointerRef.current = null;
    },
    [],
  );

  const selected = tool === 'select' && draw.selectedId ? findItem(items, draw.selectedId) : null;

  // What the tool in hand would do to the sheet: everything except the two that only read it, the note that
  // places text, and the aids and presentation tools that lay their own furniture over the page. The nib dot
  // is offered for exactly these, because these are the tools that leave a mark where the pen comes down.
  const marksInk =
    tool !== 'select' && tool !== 'eraser' && tool !== 'text' && !AID_TOOLS.includes(tool) && !PRESENTATION_TOOLS.includes(tool);

  const publish = useCallback((next) => {
    draftRef.current = next;
    // Pointer events arrive faster than the screen refreshes, especially from a pen, so the preview is
    // painted once per frame instead of once per sample.
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      setDraft(draftRef.current);
    });
  }, []);

  const dropDraft = useCallback(() => {
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    draftRef.current = null;
    setDraft(null);
  }, []);

  useEffect(() => () => dropDraft(), [dropDraft]);

  // A pen reports where it is far faster than the screen refreshes, so the dot moves once per frame like the
  // draft does — and a value that has not changed is dropped by React, so a still pen costs nothing.
  const publishHover = useCallback((next) => {
    hoverRef.current = next;
    if (hoverFrameRef.current) return;
    hoverFrameRef.current = requestAnimationFrame(() => {
      hoverFrameRef.current = 0;
      setHover(hoverRef.current);
    });
  }, []);

  useEffect(() => () => cancelAnimationFrame(hoverFrameRef.current), []);

  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);

  const clearPartial = useCallback(() => {
    partialRef.current = null;
    setPartial(null);
  }, []);

  // An angle or a bisector is built from taps that outlive one gesture, so changing the tool — or
  // pressing Escape mid-construction — has to throw the half-built shape away.
  useEffect(() => {
    clearPartial();
    // A dot left hovering after the tool or the page changed would be pointing at something the pen is no
    // longer about to do, so it goes with the half-built shape.
    publishHover(null);
  }, [tool, pageNumber, clearPartial, publishHover]);

  useEffect(() => {
    if (!partial) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      clearPartial();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [partial, clearPartial]);

  const showNotice = useCallback(
    (text, point) => {
      // The bubble is an HTML element sitting over the sheet, so the point it is pinned to has to be
      // carried out of the page frame and into the frame the reader is looking at.
      const at = toVisualPoint(point, { width: metric?.width, height: metric?.height, rotation });
      setNotice({ text, left: at.x * scale, top: at.y * scale });
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
    },
    [metric, rotation, scale]
  );

  // The pointer arrives in the frame on screen — turned by the sheet — and every stroke is written in the
  // page's own frame, so each sample is carried back through the same turn before the machine sees it.
  const toUser = useCallback(
    (event) => {
      const svg = svgRef.current;
      if (!svg || !(viewWidth > 0) || !(viewHeight > 0)) return null;
      const rect = svg.getBoundingClientRect();
      if (!(rect.width > 1) || !(rect.height > 1)) return null;
      const visual = {
        x: ((event.clientX - rect.left) / rect.width) * viewWidth,
        y: ((event.clientY - rect.top) / rect.height) * viewHeight,
      };
      return toSourcePoint(visual, { width: metric?.width, height: metric?.height, rotation });
    },
    [svgRef, viewWidth, viewHeight, metric, rotation]
  );

  const clampPoint = useCallback((point) => clampToPage(point, metric, unit(24)), [metric, unit]);

  // One decision for every geometry gesture: what the finger said, and what the page will answer with.
  const catchPoint = useCallback(
    (point, touch) => {
      const clamped = clampPoint(point);
      if (!snapOn) return { point: clamped, snap: null };
      const caught = magnetPoint(clamped, {
        candidates,
        radius: unit(SNAP_RADIUS_PX * (touch ? 1.7 : 1)),
        grid: activeGrid,
      });
      return { ...caught, point: clampPoint(caught.point) };
    },
    [activeGrid, candidates, clampPoint, snapOn, unit]
  );

  const pickTop = useCallback(
    (point, reach) => {
      // Ink drawn later lies on top, so the search runs backwards and the first hit is the one the
      // reader sees under the finger.
      for (let index = items.length - 1; index >= 0; index -= 1) {
        if (hitTest(items[index], point, reach)) return items[index];
      }
      return null;
    },
    [items]
  );

  const addInk = useCallback(
    (item) => {
      if (!item) return;
      ink.updatePage(pageNumber, (list) => [...list, item], { kind: 'add' });
    },
    [ink, pageNumber]
  );

  const eraseAt = useCallback(
    (point, reach, gesture) => {
      // Only the ink under the circle goes: a pen stroke is cut where the eraser crosses it and the pieces on
      // either side stay, the way a board eraser takes out one letter of a word. A quick look at the visible
      // items first keeps an empty wipe from opening an undo step at all.
      if (!items.some((item) => eraseFromItem(item, point, reach) !== null)) return;
      if (draw.selectedId) draw.clearSelection();
      // The ink disappears under the hand as it passes, but the whole drag is one undo step: `amend` keeps
      // rewriting the entry this gesture opened instead of stacking one per sample.
      ink.updatePage(
        pageNumber,
        (list) => {
          let changed = false;
          const next = [];
          for (const item of list) {
            const left = eraseFromItem(item, point, reach, () => createId('ink'));
            if (left === null) {
              next.push(item);
              continue;
            }
            changed = true;
            next.push(...left);
          }
          return changed ? next : list;
        },
        { kind: 'erase', before: gesture.before, amend: true }
      );
    },
    [draw, ink, items, pageNumber]
  );

  // Every wipe answers to the one size the teacher picked; a finger gets a slightly larger floor because a
  // fingertip covers more glass than a nib. A palm is never smaller than the hand that is laid down.
  const eraserReach = useCallback(
    (event, palm) => {
      const chosen = Number(draw.eraserRadius) || 16;
      if (palm) return unit(Math.max(chosen * 1.25, contactSize(event) / 2, 20));
      return unit(Math.max(chosen, event.pointerType === 'touch' ? 12 : 6));
    },
    [draw.eraserRadius, unit]
  );

  // Which end of which thing touched the glass: the palm, the back of the pen, or the writing tip. The first
  // pointer and every extra one read it the same way.
  const classify = useCallback(
    (event) => {
      const touch = event.pointerType === 'touch';
      // Boards that send both ends of a passive pen as a touch are told apart by contact size, against the
      // width the teacher measured in Settings. A palm still outranks it: the wipe threshold is lifted above
      // the measured back end so a flat hand is never mistaken for it.
      const size = contactSize(event);
      const tipBySize = draw.penTipDetect === 'size' && draw.penTipSize > 0 && touch;
      const palmLimit = tipBySize ? Math.max(palmThreshold, draw.penTipSize * 2.4) : palmThreshold;
      const palmTouch = touch && palmErase && isPalmContact(event, palmLimit);
      const back = isPenBack(event) || (tipBySize && !palmTouch && size >= draw.penTipSize);
      if (!back && !palmTouch && draw.manualBack && MANUAL_BACK_TOOLS.includes(tool)) {
        // Flipped on screen: the same pen, the other colour.
        return { touch, palmTouch, backAction: 'color', drawingBack: true };
      }
      const backAction = back ? penBackAction : null;
      const drawingBack = backAction === 'color' || backAction === 'highlighter';
      return { touch, palmTouch, backAction, drawingBack };
    },
    [draw.manualBack, draw.penTipDetect, draw.penTipSize, palmErase, palmThreshold, penBackAction, tool]
  );

  const publishSides = useCallback(() => {
    if (sideFrameRef.current) return;
    sideFrameRef.current = requestAnimationFrame(() => {
      sideFrameRef.current = 0;
      const list = [];
      for (const [id, side] of sideRef.current) {
        if (side.kind === 'stroke') list.push({ id, item: { tool: side.tool, points: side.points, ...side.style } });
      }
      setSideDrafts(list);
    });
  }, []);

  const dropSides = useCallback(() => {
    sideRef.current.clear();
    setSideDrafts([]);
  }, []);

  const resizeTarget = useCallback(
    (gesture, point) => {
      const fixed = oppositeCorner(gesture.handle, gesture.from);
      const box = rectFromPoints(fixed, clampPoint(point));
      const min = unit(MIN_SHAPE_PX * 2);
      if (box.width < min) {
        if (gesture.handle === 'nw' || gesture.handle === 'sw') box.x = fixed.x - min;
        box.width = min;
      }
      if (box.height < min) {
        if (gesture.handle === 'nw' || gesture.handle === 'ne') box.y = fixed.y - min;
        box.height = min;
      }
      return box;
    },
    [clampPoint, unit]
  );

  const boxFor = useCallback((item) => selectionBox(item, padFor(item, unit)), [unit]);

  // A construction is only ever built on something that already exists, so the reference is found under
  // the finger before the gesture starts and the result is committed as an ordinary line.
  const buildConstruction = useCallback(
    (mode, source, point) => {
      if (!source) return null;
      if (mode === 'parallel') return parallelThrough(source, point);
      // Set-square across the line when the finger is on it, dropped onto it when the finger is anywhere
      // else: the two perpendiculars a teacher performs are one tool apart.
      if (distanceToSegment(point, source.a, source.b) <= unit(6)) return perpendicularThrough(source, point);
      return perpendicularFromPoint(source, point);
    },
    [unit]
  );

  // A second hand on the board: it writes or wipes on its own, with the pen, the highlighter or the eraser.
  // Tools that need the whole gesture machine (shapes, selection, the aids) stay with the first hand.
  const startSide = (event) => {
    if (sideRef.current.has(event.pointerId) || event.pointerId === gesturePointerRef.current) return;
    if (event.pointerType === 'mouse') return;
    const point = toUser(event);
    if (!point) return;
    const { palmTouch, backAction, drawingBack } = classify(event);
    let side = null;
    if (palmTouch || backAction === 'eraser' || (!drawingBack && tool === 'eraser')) {
      side = { kind: 'erase', palm: palmTouch, before: items };
      eraseAt(point, eraserReach(event, palmTouch), side);
    } else if (drawingBack || tool === 'pen' || tool === 'highlighter') {
      const freehand = backAction === 'highlighter' || (!drawingBack && tool === 'highlighter') ? 'highlighter' : 'pen';
      const style = styleFor(freehand, backAction === 'color' ? 'back' : null);
      side = { kind: 'stroke', tool: freehand, points: [clampPoint(point)], style };
    }
    if (!side) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Without capture the pointer still reports to this layer while it stays over the page.
    }
    sideRef.current.set(event.pointerId, side);
    publishSides();
  };

  const moveSide = (side, event) => {
    const point = toUser(event);
    if (!point) return;
    if (side.kind === 'erase') {
      eraseAt(point, eraserReach(event, side.palm), side);
      return;
    }
    side.points = appendPoint(side.points, clampPoint(point), Math.max(0.4, unit(1.4)));
    publishSides();
  };

  const endSide = (pointerId, commit) => {
    const side = sideRef.current.get(pointerId);
    if (!side) return false;
    sideRef.current.delete(pointerId);
    publishSides();
    if (commit && side.kind === 'stroke' && side.points.length > 1) {
      addInk(createItem({ tool: side.tool, points: simplify(side.points, Math.max(0.3, unit(0.9))), ...side.style, pageNumber }));
    }
    return true;
  };

  // Where the pointer that owns the gesture is, so a second touch landing beside it can be read as a palm.
  const primaryRef = useRef(null);

  // A second touch close beside the first, right after it, is the rest of a hand: whatever the first point
  // had started becomes a palm wipe, the half-drawn stroke under it is dropped, and both points erase.
  const joinPalm = (event) => {
    const primary = primaryRef.current;
    const gesture = gestureRef.current;
    if (!palmErase) return false;
    if (!primary || !gesture || event.pointerType !== 'touch' || primary.type !== 'touch') return false;
    if (gesture.kind === 'pan' || gesture.kind === 'present' || gesture.kind === 'curtain') return false;
    const near = Math.hypot(event.clientX - primary.x, event.clientY - primary.y) <= PALM_CLUSTER_PX;
    // A hand lands all at once and before anything moves. Once the pen has started a line, a knuckle or the
    // little finger brushing the glass beside it is just the writing hand, never a wipe.
    const fresh = event.timeStamp - primary.t <= PALM_CLUSTER_MS && (primary.travel || 0) < PALM_STILL_PX;
    const together = gesture.palm || (gesture.kind === 'stroke' ? fresh && event.timeStamp - primary.t <= 220 : fresh);
    if (!near || !together) return false;
    const point = toUser(event);
    if (!point) return false;
    if (!(gesture.kind === 'erase' && gesture.palm)) {
      dropDraft();
      gestureRef.current = { kind: 'erase', before: items, palm: true };
    }
    const side = { kind: 'erase', palm: true, before: items };
    eraseAt(point, eraserReach(event, true), side);
    const primaryPoint = primary.point;
    if (primaryPoint) eraseAt(primaryPoint, eraserReach(event, true), gestureRef.current);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Without capture the point still erases while it stays over the page.
    }
    sideRef.current.set(event.pointerId, side);
    publishSides();
    return true;
  };

  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // The announcement is over the moment the mark begins: the dot would otherwise sit on top of the very
    // stroke it was pointing at.
    publishHover(null);
    // One sheet, one pointer. A second finger — or a palm resting on the glass — must not take a stroke
    // that is already in flight away from the hand that started it, so a live gesture swallows the new
    // pointer instead of being replaced by it.
    if (pinchState.active) return;
    if (gestureRef.current) {
      if (joinPalm(event)) return;
      // The writing hand itself: a knuckle resting beside a line in progress neither wipes nor writes.
      const primary = primaryRef.current;
      if (
        gestureRef.current.kind === 'stroke' &&
        primary &&
        event.pointerType === 'touch' &&
        Math.hypot(event.clientX - primary.x, event.clientY - primary.y) <= PALM_CLUSTER_PX
      ) {
        return;
      }
      startSide(event);
      return;
    }
    primaryRef.current = { x: event.clientX, y: event.clientY, t: event.timeStamp, type: event.pointerType, point: toUser(event) };
    // A new touch on the sheet commits whatever the open note holds; the editor itself decides whether
    // that means a new item, an edit, or nothing.
    if (editing) acceptEditor();
    const point = toUser(event);
    if (!point) return;
    const touch = event.pointerType === 'touch';
    const reach = unit(touch ? 13 : 7);
    // Flipping the pen is a gesture in itself: the other end answers before the selected tool does, so a
    // teacher can write without putting the ruler down — or reach for the eraser end while the rail is on
    // Select. What that end does is the teacher's choice; the default is the pen's second colour.
    const { palmTouch, backAction, drawingBack } = classify(event);
    // The back of the pen always has something to write with. When the rail is on a tool that cannot lay
    // down ink — Select, the eraser, a ruler — it falls back to the pen rather than doing nothing.
    const drawable = tool !== 'select' && tool !== 'eraser' && tool !== 'text' && !AID_TOOLS.includes(tool) && !PRESENTATION_TOOLS.includes(tool);
    const drawingTool = drawingBack ? (backAction === 'highlighter' ? 'highlighter' : drawable ? tool : 'pen') : tool;
    const target = event.currentTarget;
    const capture = () => {
      // The gesture remembers which pointer owns it; every handler below compares against this so the
      // events of a second finger are ignored instead of being folded into the stroke.
      gesturePointerRef.current = event.pointerId;
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // The pointer is already gone; the gesture simply ends with the event that follows.
      }
      const fallback = (ended) => {
        if (ended.pointerId !== event.pointerId) return;
        if (ended.type === 'pointerup') onPointerUp(ended);
        else onPointerCancel(ended);
      };
      fallbackPointerRef.current = fallback;
      // A few touch drivers release capture on the page before dispatching the final event. The window
      // listener runs after React's target handler, so it only closes gestures the page did not receive.
      window.addEventListener('pointerup', fallback);
      window.addEventListener('pointercancel', fallback);
    };

    // The back of the hand wipes the board the way a palm erases a whiteboard: the contact is wide and
    // it erases whatever it passes over, regardless of the tool the teacher left selected. A wide
    // reach catches strokes that sit just under the edge of the hand.
    if (palmTouch) {
      capture();
      const gesture = { kind: 'erase', before: items, palm: true };
      gestureRef.current = gesture;
      const reach = eraserReach(event, true);
      setEraseHint({ point, radius: reach });
      eraseAt(point, reach, gesture);
      return;
    }

    // The back of an eraser-tipped pen lays the wipe down at the moment it touches, whatever tool the rail
    // is on, so it is answered here — before Select, the aids and the presentation tools get a look in.
    if (backAction === 'eraser') {
      capture();
      const gesture = { kind: 'erase', before: items };
      gestureRef.current = gesture;
      const wipe = eraserReach(event, false);
      setEraseHint({ point, radius: wipe });
      eraseAt(point, wipe, gesture);
      return;
    }

    // "The finger moves the page": a bare finger drags the sheet instead of writing, so a teacher can
    // scroll with one hand and write with the pen in the other. The palm, the back of the pen and a pen
    // tip are all answered above or below; only a plain fingertip lands here.
    if (event.pointerType === 'touch' && draw.fingerMode === 'pan' && !drawingBack && !PRESENTATION_TOOLS.includes(tool)) {
      capture();
      gestureRef.current = { kind: 'pan', x: event.clientX, y: event.clientY, scroller: scrollerOf(target) };
      return;
    }

    if (!drawingBack && PRESENTATION_TOOLS.includes(tool)) {
      // A presentation tool never writes a stroke: the press moves what the teacher is pointing with — the
      // light, the ring of the spotlight, the edge of the curtain — and lets go without leaving a mark.
      const placed = clampPoint(point);
      capture();
      if (tool === 'curtain') {
        gestureRef.current = { kind: 'curtain' };
        draw.setCurtain(pageNumber, placed.y / Math.max(1, metric?.height));
        return;
      }
      gestureRef.current = { kind: 'present' };
      draw.setPresentPoint(pageNumber, placed);
      return;
    }

    if (!drawingBack && tool === 'select') {
      if (selected) {
        const box = boxFor(selected);
        const name = handleAt(box, point, unit(HANDLE_PX));
        if (name) {
          capture();
          gestureRef.current = { kind: 'resize', id: selected.id, handle: name, from: box, original: selected };
          return;
        }
      }
      const hit = pickTop(point, reach);
      if (!hit) {
        draw.clearSelection();
        return;
      }
      if (hit.id !== draw.selectedId) draw.select(hit.id);
      capture();
      gestureRef.current = { kind: 'move', id: hit.id, original: hit, start: point };
      return;
    }

    if (!drawingBack && AID_TOOLS.includes(tool)) {
      // The aid itself answers for moving and rotating; anything that reaches here is the sheet, which
      // means the teacher wants the ruler somewhere else.
      const placed = clampPoint(point);
      draw.placeAid(tool, pageNumber, placed);
      return;
    }

    if (!drawingBack && tool === 'eraser') {
      capture();
      const gesture = { kind: 'erase', before: items };
      gestureRef.current = gesture;
      const wipe = eraserReach(event, false);
      setEraseHint({ point, radius: wipe });
      eraseAt(point, wipe, gesture);
      return;
    }

    if (!drawingBack && tool === 'text') {
      // The browser answers a click by moving focus to the scroll container, and the editor commits
      // what it holds when it loses focus: without cancelling the default here the note is accepted
      // blank in the same gesture that opened it.
      event.preventDefault();
      const placed = clampPoint(point);
      openEditor({ x: placed.x, y: placed.y });
      return;
    }

    const caught = catchPoint(point, touch);
    // The back of the pen writes with the second colour and nothing else changes: the same width, the same
    // tool, only the ink it leaves behind is the other one.
    const style = styleFor(drawingTool, backAction === 'color' ? 'back' : null);

    if (drawingTool === 'midpoint') {
      const source = nearestSegment(caught.point, referenceLines, unit(18));
      if (!source) {
        showNotice(labels.needLine, caught.point);
        return;
      }
      const tick = midpointTick(source);
      addInk(tick && createItem({ tool: 'line', points: [tick.a, tick.b], ...style, pageNumber }));
      return;
    }

    if (drawingTool === 'parallel' || drawingTool === 'perpendicular') {
      const source = nearestSegment(caught.point, referenceLines, unit(18));
      if (!source) {
        showNotice(labels.needLine, caught.point);
        return;
      }
      capture();
      const built = buildConstruction(drawingTool, source, caught.point);
      gestureRef.current = { kind: 'construct', mode: drawingTool, source, point: caught.point, snap: caught.snap, style };
      publish({ hide: null, item: built ? { tool: 'line', points: [built.a, built.b], ...style } : null, snap: caught.snap, source });
      return;
    }

    if (drawingTool === 'bisector') {
      // One tap on an angle that is already on the board splits it; three taps that are not an angle yet
      // build one and split that instead.
      const angleHit = pickTop(caught.point, reach * 1.6);
      if (angleHit && angleHit.tool === 'angle') {
        const built = angleBisector(angleHit);
        if (built) {
          addInk(createItem({ tool: 'line', points: [built.a, built.b], ...style, pageNumber }));
          clearPartial();
          return;
        }
      }
      capture();
      const points = partialRef.current?.points || [];
      const gesture = { kind: 'tap', mode: 'bisector', points, anchor: caught.point, point: caught.point, snap: caught.snap, style };
      gestureRef.current = gesture;
      publish({ hide: null, item: null, snap: caught.snap, markers: [...points, caught.point] });
      return;
    }

    if (drawingTool === 'angle') {
      capture();
      const points = partialRef.current?.points || [];
      const gesture = { kind: 'tap', mode: 'angle', points, anchor: caught.point, point: caught.point, snap: caught.snap, style };
      gestureRef.current = gesture;
      publish({ hide: null, item: null, snap: caught.snap, markers: [...points, caught.point] });
      return;
    }

    const start = caught.point;
    capture();
    if (drawingTool === 'polygon') {
      gestureRef.current = { kind: 'polygon', anchor: start, point: start, snap: caught.snap, style, sides };
      publish({ hide: null, item: { tool: 'polygon', points: [start, start], ...style }, snap: caught.snap });
      return;
    }
    if (isTwoPointTool(drawingTool)) {
      gestureRef.current = { kind: 'shape', tool: drawingTool, anchor: start, point: start, snap: caught.snap, style };
      publish({ hide: null, item: { tool: drawingTool, points: [start, start], ...style }, snap: caught.snap });
      return;
    }
    gestureRef.current = { kind: 'stroke', tool: drawingTool, points: [start], style };
    publish({ hide: null, item: { tool: drawingTool, points: [start, start], ...style } });
  };

  const onPointerMove = (event) => {
    // A pen or a mouse points at the sheet without pressing, so the nib dot follows it across the page while
    // the tool in hand would leave a mark; the tip touching ends it, and a finger has no hover to follow.
    if (event.pointerType !== 'touch') {
      // The dot is not clamped to the page the way a stroke is: it is a mirror of the pen, so it sits exactly
      // where the tip is and lets the teacher see that they are about to write off the edge.
      publishHover(marksInk && event.buttons === 0 ? toUser(event) : null);
    }
    // A mouse does not have to be pressed to point at something, so the light follows it across the sheet
    // even when no gesture is open; on a touch screen the same code runs from the drag that started on press.
    if (PRESENTATION_TOOLS.includes(tool) && !gestureRef.current) {
      const hovered = toUser(event);
      if (hovered) draw.setPresentPoint(pageNumber, clampPoint(hovered));
      return;
    }
    if (pinchState.active) return;
    const side = sideRef.current.get(event.pointerId);
    if (side) {
      moveSide(side, event);
      return;
    }
    const gesture = gestureRef.current;
    if (!gesture) return;
    // Only the pointer that opened the gesture moves it; a second finger sliding across the sheet is
    // ignored rather than dragging the stroke away from the first.
    if (gesturePointerRef.current !== null && event.pointerId !== gesturePointerRef.current) return;
    if (primaryRef.current) {
      const moved = Math.hypot(event.clientX - primaryRef.current.x, event.clientY - primaryRef.current.y);
      primaryRef.current.travel = (primaryRef.current.travel || 0) + moved;
      primaryRef.current.x = event.clientX;
      primaryRef.current.y = event.clientY;
    }
    if (gesture.kind === 'pan') {
      gesture.scroller.scrollBy(gesture.x - event.clientX, gesture.y - event.clientY);
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      return;
    }
    const point = toUser(event);
    if (!point) return;
    const touch = event.pointerType === 'touch';

    if (gesture.kind === 'present') {
      draw.setPresentPoint(pageNumber, clampPoint(point));
      return;
    }
    if (gesture.kind === 'curtain') {
      draw.setCurtain(pageNumber, clampPoint(point).y / Math.max(1, metric?.height));
      return;
    }

    if (gesture.kind === 'stroke') {
      gesture.points = appendPoint(gesture.points, clampPoint(point), Math.max(0.4, unit(1.4)));
      publish({ hide: null, item: { tool: gesture.tool, points: gesture.points, ...gesture.style } });
      return;
    }
    if (gesture.kind === 'shape') {
      const caught = catchPoint(point, touch);
      let end = caught.point;
      // A line dragged roughly alongside something already on the board becomes that line's parallel:
      // the magnet works on direction, not position, so the finger keeps its own length and side.
      if (snapOn && !caught.snap && !event.shiftKey && (gesture.tool === 'line' || gesture.tool === 'arrow')) {
        const straight = snapDirection(gesture.anchor, end, referenceAngles);
        if (straight !== end) {
          end = straight;
          caught.snap = { x: end.x, y: end.y, kind: 'direction' };
        }
      }
      gesture.point = constrainShape(gesture.tool, gesture.anchor, clampPoint(end), event.shiftKey);
      gesture.snap = caught.snap;
      publish({ hide: null, item: { tool: gesture.tool, points: [gesture.anchor, gesture.point], ...gesture.style }, snap: caught.snap });
      return;
    }
    if (gesture.kind === 'polygon') {
      const caught = catchPoint(point, touch);
      gesture.point = snapPolygonCorner(gesture.anchor, caught.point, gesture.sides, event.shiftKey);
      gesture.snap = caught.snap;
      publish({ hide: null, item: { tool: 'polygon', points: [gesture.anchor, gesture.point], ...gesture.style }, snap: caught.snap });
      return;
    }
    if (gesture.kind === 'construct') {
      const caught = catchPoint(point, touch);
      gesture.point = caught.point;
      gesture.snap = caught.snap;
      const built = buildConstruction(gesture.mode, gesture.source, caught.point);
      if (built) {
        publish({ hide: null, item: { tool: 'line', points: [built.a, built.b], ...gesture.style }, snap: caught.snap, source: gesture.source });
      }
      return;
    }
    if (gesture.kind === 'tap') {
      const caught = catchPoint(point, touch);
      gesture.point = caught.point;
      gesture.snap = caught.snap;
      publish({ hide: null, item: null, snap: caught.snap, markers: [...gesture.points, caught.point] });
      return;
    }
    if (gesture.kind === 'move') {
      const dx = point.x - gesture.start.x;
      const dy = point.y - gesture.start.y;
      if (!gesture.moved && Math.hypot(dx, dy) * scale < MOVE_PX) return;
      gesture.moved = true;
      gesture.item = translateItem(gesture.original, dx, dy);
      publish({ hide: gesture.id, item: gesture.item });
      return;
    }
    if (gesture.kind === 'resize') {
      gesture.box = resizeTarget(gesture, point);
      gesture.item = resizeItem(gesture.original, gesture.from, gesture.box);
      publish({ hide: gesture.id, item: gesture.item });
      return;
    }
    if (gesture.kind === 'erase') {
      // A palm uses the same wide reach it started with so the wipe under the hand keeps erasing.
      const reach = eraserReach(event, gesture.palm);
      setEraseHint({ point, radius: reach });
      eraseAt(point, reach, gesture);
      return;
    }
  };

  // Closing a gesture is the same two refs however it ends; what differs is whether the work is written
  // down. Keeping the teardown in one place is what makes a cancellation trustworthy.
  const closeGesture = useCallback(() => {
    gestureRef.current = null;
    gesturePointerRef.current = null;
    setEraseHint(null);
    if (fallbackPointerRef.current) {
      window.removeEventListener('pointerup', fallbackPointerRef.current);
      window.removeEventListener('pointercancel', fallbackPointerRef.current);
      fallbackPointerRef.current = null;
    }
    dropDraft();
  }, [dropDraft]);

  const onPointerUp = (event) => {
    if (endSide(event.pointerId, true)) return;
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (gesturePointerRef.current !== null && event.pointerId !== gesturePointerRef.current) return;
    closeGesture();
    if (gesture.kind === 'pan') return;

    // The light goes out when the finger lifts — a laser is a momentary thing — while the spotlight and the
    // curtain stay where they were left, because the teacher steps back to talk about what is lit.
    if (gesture.kind === 'present') {
      if (tool === 'laser') draw.clearPresentPoint();
      return;
    }
    if (gesture.kind === 'curtain') return;

    if (gesture.kind === 'stroke') {
      const points = simplify(gesture.points, Math.max(0.3, unit(0.9)));
      // With shape assist on, a pen stroke that is clearly a line, a circle, a triangle or a box is laid down
      // as that shape — in the same colour and width, as one undo step. Anything else stays handwriting.
      const shapes = draw.shapeAssist && gesture.tool === 'pen' ? recognizeShape(gesture.points) : null;
      if (shapes) {
        const made = shapes.map((shape) => createItem({ tool: shape.tool, points: shape.points, ...gesture.style, pageNumber }));
        ink.updatePage(pageNumber, (list) => [...list, ...made], { kind: 'add' });
        return;
      }
      addInk(createItem({ tool: gesture.tool, points, ...gesture.style, pageNumber }));
      return;
    }
    if (gesture.kind === 'shape') {
      if (distance(gesture.anchor, gesture.point) * scale < MIN_SHAPE_PX) return;
      addInk(createItem({ tool: gesture.tool, points: [gesture.anchor, gesture.point], ...gesture.style, pageNumber }));
      return;
    }
    if (gesture.kind === 'polygon') {
      if (distance(gesture.anchor, gesture.point) * scale < MIN_SHAPE_PX) return;
      addInk(createItem({ tool: 'polygon', points: [gesture.anchor, gesture.point], ...gesture.style, sides: gesture.sides, pageNumber }));
      return;
    }
    if (gesture.kind === 'construct') {
      const built = buildConstruction(gesture.mode, gesture.source, gesture.point);
      if (built) addInk(createItem({ tool: 'line', points: [built.a, built.b], ...gesture.style, pageNumber }));
      return;
    }
    if (gesture.kind === 'tap') {
      // A drag that went nowhere is a tap, and a tap fixes the point where the finger landed; a drag
      // keeps its end, so both ways of marking an angle on a board give the same shape.
      const tapped = distance(gesture.anchor, gesture.point) * scale < MIN_SHAPE_PX ? gesture.anchor : gesture.point;
      const points = [...gesture.points, tapped];
      if (points.length < 3) {
        partialRef.current = { mode: gesture.mode, points, style: gesture.style };
        setPartial(partialRef.current);
        return;
      }
      clearPartial();
      if (gesture.mode === 'bisector') {
        const built = bisectorFromPoints(points[0], points[1], points[2]);
        if (built) addInk(createItem({ tool: 'line', points: [built.a, built.b], ...gesture.style, pageNumber }));
        else showNotice(labels.needLine, points[0]);
        return;
      }
      addInk(createItem({ tool: 'angle', points, ...gesture.style, pageNumber }));
      return;
    }
    if (gesture.kind === 'move' && gesture.moved && gesture.item) {
      ink.updatePage(pageNumber, (list) => list.map((item) => (item.id === gesture.id ? gesture.item : item)), { kind: 'move' });
      return;
    }
    if (gesture.kind === 'resize' && gesture.item) {
      ink.updatePage(pageNumber, (list) => list.map((item) => (item.id === gesture.id ? gesture.item : item)), { kind: 'resize' });
    }
  };

  // A cancelled pointer never reaches the commit step above: the browser cancels a touch when the sheet
  // starts scrolling or a pinch begins, and half a stroke must not be written into the document because of
  // it. The partial points of an unfinished angle survive, since they live in their own ref — a cancelled
  // tap is one the teacher never finished, not one they took back.
  //
  // Except for handwriting: a classroom board's own palm rejection cancels a broad contact — the back of the
  // pen, the side of the hand — partway through, and Android passes that on as a cancel. The teacher saw the
  // line appear under the pen, so a stroke that already has a few points is kept, exactly as if the pen had
  // lifted. Only a pinch, which really is a different gesture, still throws it away.
  const onPointerCancel = (event) => {
    if (endSide(event.pointerId, !pinchState.active)) return;
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (gesturePointerRef.current !== null && event.pointerId !== gesturePointerRef.current) return;
    if (gesture.kind === 'stroke' && !pinchState.active && gesture.points.length >= 3) {
      onPointerUp(event);
      return;
    }
    closeGesture();
    if (PRESENTATION_TOOLS.includes(tool) && tool !== 'curtain') draw.clearPresentPoint();
  };

  // The pointer leaving the sheet puts the light out: a spotlight left lit over a page nobody is pointing at
  // is a lamp the teacher cannot switch off. Only a mouse can leave without letting go — a touch screen fires
  // its own leave the instant the finger lifts, and a light that went out the moment the teacher stepped
  // back would never stay on what they were talking about. The curtain is not touched: it is a state of the
  // page, not of the pointer.
  const onPointerLeave = (event) => {
    // The sheet is no longer under the pen, so the dot that promised where the next mark would land goes too.
    publishHover(null);
    if (gestureRef.current) return;
    if (event.pointerType !== 'mouse') return;
    if (tool === 'laser' || tool === 'spotlight') draw.clearPresentPoint();
  };

  // A gesture that ends normally releases its capture on pointerup, which has already closed it, so
  // reaching this handler while a gesture is still open means the capture was taken away mid-stroke.
  const onLostPointerCapture = (event) => {
    if (sideRef.current.has(event.pointerId)) {
      endSide(event.pointerId, true);
      return;
    }
    if (gestureRef.current) onPointerCancel(event);
  };

  // A pinch starting on the page takes back what its first finger had begun: that finger was half of a zoom.
  useEffect(() => {
    const cancel = () => {
      if (gestureRef.current) closeGesture();
      dropSides();
    };
    window.addEventListener(INK_CANCEL_EVENT, cancel);
    return () => window.removeEventListener(INK_CANCEL_EVENT, cancel);
  }, [closeGesture, dropSides]);

  const onDoubleClick = (event) => {
    if (tool !== 'select') return;
    const point = toUser(event);
    if (!point) return;
    const hit = pickTop(point, unit(10));
    if (hit && hit.tool === 'text') {
      draw.select(hit.id);
      openEditor({ id: hit.id, x: hit.x, y: hit.y, text: hit.text, fontSize: hit.fontSize, color: hit.color });
    }
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onPointerLeave,
    onDoubleClick,
    draft,
    sideDrafts,
    partial,
    notice,
    eraseHint,
    hover,
    toUser,
    boxFor,
    clearPartial,
  };
}
