import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AidLayer from '../geometry/AidLayer';
import { strokePath } from '../../engines/drawing';
import { createItem, findItem, isConstructionTool } from '../../engines/annotation';
import { gridLines, referenceDirections, referenceSegments, snapCandidates } from '../../engines/geometry';
import { rotateMetric, rotationMatrix, toVisualPoint } from '../../engines/pages';
import { AID_TOOLS, HANDLE_PX, SHAPE_TOOLS, TEXT_LINE_HEIGHT, toolDefaultsColor } from '../../engines/annotation/inkLayout';
import useInkGestures from '../../hooks/useInkGestures';
import InkItem, { GridShape } from './InkPainters';
import { DeleteChip, SelectionOverlay } from './InkSelection';
import InkTextEditor from './InkTextEditor';
import PresentationLayer from './PresentationLayer';

// The overlay is now three pieces that do not know about each other:
//   • the pointer state machine (`useInkGestures`) decides what a gesture means;
//   • the painters (`InkPainters`) turn an item into shapes;
//   • the selection and editor are plain presentational components.
// What is left here is the one thing only this component can do: join the document to the gesture — read
// the page's ink and geometry, hand the machine what it needs, and lay the result out on the sheet.
export default function AnnotationLayer({ pageNumber, metric, rotation = 0, scale, ink, draw, labels }) {
  const svgRef = useRef(null);
  const editingRef = useRef(null);
  const [editing, setEditing] = useState(null);

  const items = ink.itemsForPage(pageNumber);
  const { tool, styleFor, selectedId, snapOn, gridOn, gridStep, sides, aid, present, palmErase, palmThreshold, penBackAction } = draw;
  const selected = tool === 'select' && selectedId ? findItem(items, selectedId) : null;
  // The ink is written in the page's own frame and stays there whatever the reader does to the sheet, so
  // the layer paints that frame and turns the whole group once: a stroke drawn before a page was turned
  // reads the same way after it, and the exporter finds it where it has always been.
  const width = Number(metric.width) || 0;
  const height = Number(metric.height) || 0;
  const view = rotateMetric({ width, height }, rotation) || { width, height, rotation: 0 };
  const toView = useCallback((point) => toVisualPoint(point, { width, height, rotation }), [width, height, rotation]);

  const unit = useCallback((px) => px / Math.max(0.05, scale), [scale]);

  // The key points are the ink's, not the tool's: they are recomputed when the page's strokes change,
  // which is once per committed gesture rather than once per pointer sample.
  const candidates = useMemo(() => snapCandidates(items), [items]);
  const referenceLines = useMemo(() => referenceSegments(items), [items]);
  const referenceAngles = useMemo(() => referenceDirections(items), [items]);
  const grid = useMemo(() => (gridOn ? gridLines(width, height, gridStep) : null), [gridOn, gridStep, width, height]);

  const geometryTool = SHAPE_TOOLS.includes(tool) || tool === 'angle' || isConstructionTool(tool);
  // A grid is a way of laying out shapes, so it answers for shapes and never for a freehand stroke: a
  // teacher underlining a sentence must not find the pen jumping between graph lines.
  const activeGrid = geometryTool ? gridStep : 0;

  useEffect(() => {
    // The ink of a page is only fetched when its slot is on screen, so a hundred-page worksheet with
    // notes on three of them never reads ninety-seven rows.
    ink.ensureLoaded(pageNumber).catch(() => null);
  }, [ink, pageNumber]);

  const closeEditor = useCallback(() => {
    editingRef.current = null;
    setEditing(null);
  }, []);

  const openEditor = useCallback(
    (state) => {
      const textDefaults = styleFor('text');
      const next = {
        id: state.id || null,
        x: state.x,
        y: state.y,
        text: state.text || '',
        fontSize: state.fontSize || textDefaults.fontSize,
        color: state.color || textDefaults.color,
      };
      editingRef.current = next;
      setEditing(next);
    },
    [styleFor]
  );

  const acceptEditor = useCallback(() => {
    const current = editingRef.current;
    if (!current) return;
    const text = current.text.replace(/\s+$/, '');
    closeEditor();
    if (current.id) {
      if (text.trim() === '') {
        ink.updatePage(pageNumber, (list) => list.filter((item) => item.id !== current.id), { kind: 'delete' });
        return;
      }
      ink.updatePage(pageNumber, (list) => list.map((item) => (item.id === current.id ? { ...item, text } : item)), { kind: 'edit' });
      return;
    }
    if (text.trim() === '') return;
    const item = createItem({
      tool: 'text',
      text,
      x: current.x,
      y: current.y,
      fontSize: current.fontSize,
      color: current.color,
      pageNumber,
    });
    ink.updatePage(pageNumber, (list) => [...list, item], { kind: 'add' });
  }, [closeEditor, ink, pageNumber]);

  const removeItem = useCallback(
    (id) => {
      ink.updatePage(pageNumber, (list) => list.filter((item) => item.id !== id), { kind: 'delete' });
      draw.clearSelection();
    },
    [draw, ink, pageNumber]
  );

  const gestures = useInkGestures({
    svgRef,
    pageNumber,
    metric,
    rotation,
    scale,
    viewWidth: view.width,
    viewHeight: view.height,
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
    palmErase,
    palmThreshold,
    penBackAction,
    ink,
    draw,
    labels,
    openEditor,
    editing,
    acceptEditor,
  });
  const { draft, sideDrafts, partial, notice, eraseHint, hover, toUser, boxFor } = gestures;

  const visible = draft?.hide ? items.filter((item) => item.id !== draft.hide) : items;
  const preview = draft?.hide ? draft.item : null;
  // While a drag is live the original is hidden and its preview wears the handles, so the box follows
  // the finger instead of staying where the item was when the gesture began.
  const selectionSource = preview && selected && preview.id === selected.id ? preview : selected;
  const selection = selectionSource ? boxFor(selectionSource) : null;
  const handleSize = unit(HANDLE_PX) / 2;
  const scrollsThePage = tool === 'select' || AID_TOOLS.includes(tool);
  const touchAction = scrollsThePage && !selected ? 'auto' : 'none';
  const snapMarker = draft?.snap || null;
  const markers = draft?.markers || partial?.points || null;
  const reference = draft?.source || null;
  const draftColor = draft?.item?.color || toolDefaultsColor(tool);

  const chip = selection
    ? (() => {
        // The chip belongs to the screen, not to the page, so the selected corner is carried out of the
        // page frame first; the page clips its own paint, so it is then kept inside the sheet.
        const corner = toView({ x: selection.x + selection.width, y: selection.y + selection.height });
        return {
          left: Math.max(0, Math.min(view.width * scale - 30, corner.x * scale - 32)),
          top: Math.max(0, Math.min(view.height * scale - 30, corner.y * scale - 32)),
        };
      })()
    : null;

  const editorStyle = editing
    ? (() => {
        const at = toView({ x: editing.x, y: editing.y });
        return {
          left: `${at.x * scale}px`,
          top: `${at.y * scale}px`,
          fontSize: `${editing.fontSize * scale}px`,
          lineHeight: TEXT_LINE_HEIGHT,
          color: editing.color,
          maxWidth: `${Math.max(60, (view.width - at.x) * scale)}px`,
        };
      })()
    : null;

  return (
    <div className="ink__layer" data-tool={tool} style={{ touchAction }}>
      <svg
        ref={svgRef}
        className="ink__svg"
        viewBox={`0 0 ${view.width} ${view.height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        onPointerDown={gestures.onPointerDown}
        onPointerMove={gestures.onPointerMove}
        onPointerUp={gestures.onPointerUp}
        onPointerCancel={gestures.onPointerCancel}
        onLostPointerCapture={gestures.onLostPointerCapture}
        onPointerLeave={gestures.onPointerLeave}
        onDoubleClick={gestures.onDoubleClick}
      >
        <g transform={rotationMatrix(rotation, width, height)}>
          {grid ? <GridShape grid={grid} width={width} height={height} /> : null}
          {visible.map((item) => (
            <InkItem key={item.id} item={item} />
          ))}
          {draft && draft.item ? <InkItem item={draft.item} /> : null}
          {sideDrafts.map((side) => (
            <InkItem key={side.id} item={side.item} />
          ))}
          {reference ? (
            <path
              className="ink__reference"
              d={strokePath([reference.a, reference.b])}
              stroke={draftColor}
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          {markers && markers.length ? markers.map((point, index) => <rect key={`mark-${index}`} className="ink__vertex" x={point.x - handleSize * 0.4} y={point.y - handleSize * 0.4} width={handleSize * 0.8} height={handleSize * 0.8} vectorEffect="non-scaling-stroke" />) : null}
          {snapMarker ? (
            <circle className={`ink__snap ink__snap--${snapMarker.kind}`} cx={snapMarker.x} cy={snapMarker.y} r={unit(6)} vectorEffect="non-scaling-stroke" />
          ) : null}
          {eraseHint ? (
            <circle className="ink__erase-hint" cx={eraseHint.point.x} cy={eraseHint.point.y} r={eraseHint.radius} vectorEffect="non-scaling-stroke" />
          ) : null}
          {/* The nib dot is drawn last of the pointer marks so it reads on top of the snap ring it may sit in,
              and in the colour of the tool in hand so it announces the stroke rather than a generic cursor. */}
          {hover ? <circle className="ink__nib" cx={hover.x} cy={hover.y} r={unit(3.4)} stroke={draftColor} vectorEffect="non-scaling-stroke" /> : null}
          <PresentationLayer tool={tool} present={present} pageNumber={pageNumber} width={width} height={height} unit={unit} />
          {selection ? <SelectionOverlay selection={selection} handleSize={handleSize} /> : null}
          <AidLayer
            aid={aid}
            pageNumber={pageNumber}
            unit={unit}
            toUser={toUser}
            interactive={AID_TOOLS.includes(tool)}
            onChange={draw.moveAid}
            onDismiss={draw.clearAid}
          />
        </g>
      </svg>

      {notice ? (
        <p className="ink__notice" role="status" style={{ left: `${Math.max(0, notice.left)}px`, top: `${Math.max(0, notice.top - 34)}px` }}>
          {notice.text}
        </p>
      ) : null}

      {chip && tool === 'select' ? <DeleteChip chip={chip} label={labels.delete} onClick={() => removeItem(selected.id)} /> : null}

      {editing ? (
        <InkTextEditor
          value={editing.text}
          style={editorStyle}
          label={labels.text}
          placeholder={labels.textPlaceholder}
          onChange={(event) => {
            const next = { ...editingRef.current, text: event.target.value };
            editingRef.current = next;
            setEditing(next);
          }}
          onBlur={acceptEditor}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              event.preventDefault();
              closeEditor();
              return;
            }
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              acceptEditor();
            }
          }}
        />
      ) : null}
    </div>
  );
}
