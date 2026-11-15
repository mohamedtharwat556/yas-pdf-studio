import { memo, useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../ui/Icon';
import { loadBitmap, paintBitmap, releaseCanvas, renderThumbnail } from '../../engines/pdf';
import { sheetKind } from '../../engines/pages';
import { useApp } from '../../app/providers/SettingsProvider';

// How far the pointer travels before a press on a tile becomes a lift. Below it the gesture is still a
// tap, which is what a reader who only wants to jump to a page does.
const DRAG_PX = 8;

function PdfSheetThumb({ doc, slot, source, rotation, metric, width, limiter, active, canArrange, lifted, over, canRemove, kind = 'file', assetUrl = null, t, tn, onSelect, onRotate, onDuplicate, onRemove, isSelected, onToggleSelect }) {
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const [nearby, setNearby] = useState(false);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return undefined;
    if (typeof IntersectionObserver !== 'function') {
      setNearby(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setNearby(entry.isIntersecting);
      },
      { rootMargin: '260px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const fromFile = kind === 'file';
    // A picture page waits for its bytes the same way a page of the file waits for its page proxy.
    const waitingForAsset = kind === 'image' && !assetUrl;
    if (!nearby || !limiter || !metric || (fromFile && !doc) || waitingForAsset) return undefined;
    let disposed = false;
    const controller = new AbortController();

    const job = limiter.run(async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (fromFile) {
        const result = await renderThumbnail({ doc, pageNumber: source, canvas, targetWidth: width, rotation, signal: controller.signal });
        if (disposed || result.cancelled) return;
        canvas.dataset.state = result.error ? 'failed' : 'ready';
        return;
      }
      // A page the reader added is drawn from the sheet itself, laid out at its own size; the tile is
      // `width` across, so the turn is folded into the scale and the picture fills it exactly.
      const image = kind === 'image' ? await loadBitmap(assetUrl) : null;
      if (disposed) return;
      const standing = rotation === 90 || rotation === 270;
      const upright = standing ? { width: metric.height, height: metric.width } : metric;
      const plan = paintBitmap({
        canvas,
        image,
        metric: upright,
        rotation,
        scale: width / metric.width,
        maxDevicePixels: 4_000_000,
        blank: kind !== 'image',
      });
      if (disposed) return;
      canvas.dataset.state = plan ? 'ready' : 'failed';
    });

    return () => {
      disposed = true;
      controller.abort();
      job.cancel();
      if (canvasRef.current) releaseCanvas(canvasRef.current);
      if (canvasRef.current) canvasRef.current.dataset.state = 'idle';
    };
  }, [nearby, doc, source, rotation, width, limiter, metric?.width, metric?.height, kind, assetUrl]);

  const height = metric ? Math.round((width * metric.height) / metric.width) : Math.round(width * 1.414);
  // The tile names itself after the slot it is in, which is the number the reader sees on it and the
  // number the toolbar jumps to.
  const labels = {
    select: t('pdf.sheet.select', { page: tn(slot) }),
    grip: t('pdf.sheet.grip', { page: tn(slot) }),
    rotate: t('pdf.sheet.rotate', { page: tn(slot) }),
    duplicate: t('pdf.sheet.duplicate', { page: tn(slot) }),
    remove: t('pdf.sheet.remove', { page: tn(slot) }),
  };
  const index = slot - 1;

  return (
    <div
      ref={rootRef}
      className={`pdf__thumb ${active ? 'pdf__thumb--active' : ''} ${lifted ? 'pdf__thumb--lifted' : ''} ${over ? 'pdf__thumb--over' : ''}`}
      style={{ height: `${height}px` }}
      data-slot={slot}
      data-page={source}
      role="listitem"
    >
      <canvas ref={canvasRef} className="pdf__thumb-canvas" style={{ width: `${width}px`, height: `${height}px` }} />
      {canArrange ? (
        <input
          type="checkbox"
          className="pdf__thumb-checkbox"
          checked={isSelected}
          onChange={() => onToggleSelect(index)}
          aria-label={`Select page ${slot}`}
        />
      ) : null}
      <button
        type="button"
        className="pdf__thumb-hit"
        onClick={() => onSelect(slot)}
        aria-current={active ? 'page' : undefined}
        aria-label={labels.select}
      />
      <span className="pdf__thumb-number">{slot}</span>
      {canArrange ? (
        <>
          <span className="pdf__thumb-grip" data-grip="" title={labels.grip} aria-hidden="true">
            <Icon name="grip" size={14} />
          </span>
          <span className="pdf__thumb-tools">
            <button type="button" data-no-drag="" title={labels.rotate} aria-label={labels.rotate} onClick={() => onRotate(index)}>
              <Icon name="rotate" size={14} />
            </button>
            <button type="button" data-no-drag="" title={labels.duplicate} aria-label={labels.duplicate} onClick={() => onDuplicate(index)}>
              <Icon name="copy" size={14} />
            </button>
            <button type="button" data-no-drag="" title={labels.remove} aria-label={labels.remove} onClick={() => onRemove(index)} disabled={!canRemove}>
              <Icon name="trash" size={14} />
            </button>
          </span>
        </>
      ) : null}
    </div>
  );
}

const MemoThumb = memo(PdfSheetThumb);

// The rail reads the sequence, not the file: one tile per slot, in the order the slots are read, each
// carrying the page it shows and the turn it carries. A tile is dragged to another slot to reorder, and
// the buttons on it turn, copy or drop the sheet it holds.
function PageThumbnails({
  doc,
  sheets,
  metrics,
  assetUrls = {},
  currentPage,
  onSelect,
  width = 128,
  limiter,
  canArrange = false,
  arranged = false,
  onMove,
  onRotate,
  onDuplicate,
  onRemove,
  onReset,
  onAddBlank,
  onAddImage,
  onAddPdf,
  selectedIndices = new Set(),
  onToggleSelect,
  onSelectAll,
  onSelectNone,
  onCutSelected,
  onPasteClipboard,
  clipboardEmpty = true,
  onSplitSheet,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}) {
  const { t, tn } = useApp();
  const railRef = useRef(null);
  const pictureRef = useRef(null);
  const pdfRef = useRef(null);
  const dragRef = useRef(null);
  const swallowClickRef = useRef(false);
  const [drag, setDrag] = useState(null);
  const [pdfImporting, setPdfImporting] = useState(null); // { file, numPages, from, to }

  const pickPicture = useCallback(() => pictureRef.current?.click(), []);

  // The picker is used once and cleared, so choosing the same picture twice in a row still reports a
  // change and the page is added again.
  const onPicturePicked = useCallback(
    (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file && onAddImage) onAddImage(file);
    },
    [onAddImage]
  );

  const pickPdf = useCallback(() => pdfRef.current?.click(), []);

  const onPdfPicked = useCallback(
    async (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file || !onAddPdf) return;
      try {
        // Use the pdfjs instance that was already loaded for the main document
        if (!window.pdfjsLib) {
          // Fallback: try to get it from a different way
          const pdfjs = await import('pdfjs-dist');
          window.pdfjsLib = pdfjs;
        }
        const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        setPdfImporting({ file, numPages: pdf.numPages, from: 1, to: pdf.numPages });
      } catch {
        setPdfImporting(null);
      }
    },
    [onAddPdf]
  );

  const confirmImport = useCallback(async () => {
    if (!pdfImporting || !onAddPdf) return;
    const { file, from, to } = pdfImporting;
    setPdfImporting(null);
    onAddPdf({ file, from, to });
  }, [pdfImporting, onAddPdf]);

  const cancelImport = useCallback(() => {
    setPdfImporting(null);
  }, []);

  const keepActiveInView = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    const node = rail.querySelector(`[data-slot="${currentPage}"]`);
    if (!node) return;
    const top = node.offsetTop;
    const bottom = top + node.offsetHeight;
    if (top < rail.scrollTop) rail.scrollTop = top - 8;
    else if (bottom > rail.scrollTop + rail.clientHeight) rail.scrollTop = bottom - rail.clientHeight + 8;
  }, [currentPage]);

  useEffect(() => {
    keepActiveInView();
  }, [keepActiveInView]);

  // The slot the pointer is closest to, which is the slot the sheet would be dropped into. Distance is
  // measured to the middle of each tile so one rule answers for a rail that runs down the side and one
  // that runs along the bottom of a phone.
  const slotAt = useCallback((clientX, clientY) => {
    const rail = railRef.current;
    if (!rail) return null;
    let best = null;
    let bestDistance = Infinity;
    for (const node of rail.querySelectorAll('[data-slot]')) {
      const rect = node.getBoundingClientRect();
      const distance = (rect.left + rect.width / 2 - clientX) ** 2 + (rect.top + rect.height / 2 - clientY) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = Number(node.dataset.slot);
      }
    }
    return best;
  }, []);

  const onPointerDown = useCallback(
    (event) => {
      if (!canArrange || !onMove) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const tile = event.target.closest?.('[data-slot]');
      if (!tile) return;
      // A control on a tile is not the tile: pressing the turn or the bin must not lift the sheet.
      if (event.target.closest('[data-no-drag]')) return;
      // A finger on the rail is scrolling it, so only the grip lifts a sheet; a mouse has no scroll to
      // protect and a pen is deliberate, so either of those may start from anywhere on the tile.
      if (event.pointerType === 'touch' && !event.target.closest('[data-grip]')) return;
      swallowClickRef.current = false;
      dragRef.current = { pointerId: event.pointerId, from: Number(tile.dataset.slot), x: event.clientX, y: event.clientY, started: false };
    },
    [canArrange, onMove]
  );

  const onPointerMove = useCallback(
    (event) => {
      const state = dragRef.current;
      if (!state || event.pointerId !== state.pointerId) return;
      if (!state.started) {
        if (Math.hypot(event.clientX - state.x, event.clientY - state.y) < DRAG_PX) return;
        state.started = true;
        // A lift must not also read as a jump to the page it started on, and the capture keeps the
        // events coming once the finger has left the rail.
        swallowClickRef.current = true;
        try {
          railRef.current?.setPointerCapture(event.pointerId);
        } catch {
          // The pointer is already gone; the gesture ends with the event that follows.
        }
        setDrag({ from: state.from, over: state.from });
      }
      event.preventDefault();
      const over = slotAt(event.clientX, event.clientY);
      if (over === null) return;
      setDrag((current) => (current && current.over === over ? current : { from: state.from, over }));
    },
    [slotAt]
  );

  const onPointerUp = useCallback(
    (event) => {
      const state = dragRef.current;
      if (!state || event.pointerId !== state.pointerId) return;
      dragRef.current = null;
      setDrag(null);
      try {
        railRef.current?.releasePointerCapture(event.pointerId);
      } catch {
        // The capture was already handed back when the pointer was lifted.
      }
      if (!state.started) return;
      const over = slotAt(event.clientX, event.clientY);
      if (over === null || over === state.from) return;
      onMove(state.from - 1, over - 1);
    },
    [onMove, slotAt]
  );

  const onPointerCancel = useCallback((event) => {
    const state = dragRef.current;
    if (!state || event.pointerId !== state.pointerId) return;
    dragRef.current = null;
    setDrag(null);
  }, []);

  const selectFrom = useCallback(
    (slot) => {
      if (swallowClickRef.current) {
        swallowClickRef.current = false;
        return;
      }
      onSelect(slot);
    },
    [onSelect]
  );

  return (
    <div className="pdf__thumbs">
      {canArrange ? (
        <div className="pdf__thumbs-head">
          {onSelectAll && onSelectNone ? (
            <div className="pdf__thumbs-select-group">
              <input
                type="checkbox"
                className="pdf__thumbs-select-all"
                checked={selectedIndices.size === sheets.length && sheets.length > 0}
                indeterminate={selectedIndices.size > 0 && selectedIndices.size < sheets.length}
                onChange={(e) => (e.target.checked ? onSelectAll() : onSelectNone())}
                title={selectedIndices.size > 0 ? 'Deselect all' : 'Select all'}
              />
              <span className="pdf__thumbs-select-count">{selectedIndices.size > 0 ? `${selectedIndices.size} selected` : 'None'}</span>
            </div>
          ) : null}
          {onAddBlank ? (
            <button type="button" className="pdf__thumbs-add" data-no-drag="" title={t('pdf.thumbs.add.blank.tip')} onClick={onAddBlank}>
              <Icon name="filePlus" size={14} />
              <span>{t('pdf.thumbs.add.blank')}</span>
            </button>
          ) : null}
          {onAddImage ? (
            <button type="button" className="pdf__thumbs-add" data-no-drag="" title={t('pdf.thumbs.add.image.tip')} onClick={pickPicture}>
              <Icon name="picture" size={14} />
              <span>{t('pdf.thumbs.add.image')}</span>
            </button>
          ) : null}
          {onAddPdf ? (
            <button type="button" className="pdf__thumbs-add" data-no-drag="" title={t('pdf.thumbs.add.pdf.tip')} onClick={pickPdf}>
              <Icon name="filePlus" size={14} />
              <span>{t('pdf.thumbs.add.pdf')}</span>
            </button>
          ) : null}
          {onAddPdf ? (
            <button type="button" className="pdf__thumbs-merge" data-no-drag="" title={t('pdf.thumbs.merge.tip')} onClick={pickPdf}>
              <Icon name="copy" size={14} />
              <span>{t('pdf.thumbs.merge')}</span>
            </button>
          ) : null}
          {selectedIndices.size > 0 && onCutSelected ? (
            <button type="button" className="pdf__thumbs-cut" data-no-drag="" title={t('pdf.thumbs.cut.tip')} onClick={onCutSelected}>
              <Icon name="scissors" size={14} />
              <span>{t('pdf.thumbs.cut')} ({selectedIndices.size})</span>
            </button>
          ) : null}
          {!clipboardEmpty && onPasteClipboard ? (
            <button type="button" className="pdf__thumbs-paste" data-no-drag="" title={t('pdf.thumbs.paste.tip')} onClick={onPasteClipboard}>
              <Icon name="copy" size={14} />
              <span>{t('pdf.thumbs.paste')}</span>
            </button>
          ) : null}
          {currentPage > 1 && currentPage <= sheets.length && onSplitSheet ? (
            <button type="button" className="pdf__thumbs-split" data-no-drag="" title={t('pdf.thumbs.split.tip')} onClick={() => onSplitSheet(currentPage - 1)}>
              <Icon name="scissors" size={14} />
              <span>{t('pdf.thumbs.split')}</span>
            </button>
          ) : null}
          {canUndo && onUndo ? (
            <button type="button" className="pdf__thumbs-undo" data-no-drag="" title={t('pdf.thumbs.undo.tip')} onClick={onUndo}>
              <Icon name="undo" size={14} />
              <span>{t('pdf.thumbs.undo')}</span>
            </button>
          ) : null}
          {canRedo && onRedo ? (
            <button type="button" className="pdf__thumbs-redo" data-no-drag="" title={t('pdf.thumbs.redo.tip')} onClick={onRedo}>
              <Icon name="redo" size={14} />
              <span>{t('pdf.thumbs.redo')}</span>
            </button>
          ) : null}
          {pdfImporting ? (
            <div className="pdf__thumbs-import-row">
              <input
                type="number"
                min={1}
                max={pdfImporting.numPages}
                value={pdfImporting.from}
                onChange={(e) => setPdfImporting({ ...pdfImporting, from: Math.max(1, Math.min(pdfImporting.numPages, Number(e.target.value) || 1)) })}
                aria-label={t('pdf.thumbs.insert.from')}
                placeholder={t('pdf.thumbs.insert.from')}
              />
              <span className="pdf__thumbs-import-sep">–</span>
              <input
                type="number"
                min={1}
                max={pdfImporting.numPages}
                value={pdfImporting.to}
                onChange={(e) => setPdfImporting({ ...pdfImporting, to: Math.max(pdfImporting.from, Math.min(pdfImporting.numPages, Number(e.target.value) || pdfImporting.numPages)) })}
                aria-label={t('pdf.thumbs.insert.to')}
                placeholder={t('pdf.thumbs.insert.to')}
              />
              <button
                type="button"
                className="pdf__thumbs-import-confirm"
                data-no-drag=""
                onClick={confirmImport}
              >
                {t('pdf.thumbs.insert.confirm', { count: pdfImporting.to - pdfImporting.from + 1 })}
              </button>
              <button
                type="button"
                className="pdf__thumbs-import-cancel"
                data-no-drag=""
                onClick={cancelImport}
              >
                {t('pdf.thumbs.insert.cancel')}
              </button>
            </div>
          ) : null}
          {arranged ? (
            <button type="button" className="pdf__thumbs-reset" data-no-drag="" title={t('pdf.thumbs.reset.tip')} onClick={onReset}>
              <Icon name="refresh" size={14} />
              <span>{t('pdf.thumbs.reset')}</span>
            </button>
          ) : null}
          {/* The picker is opened by the button beside it, so it stays out of the way and out of the tab order. */}
          <input
            ref={pictureRef}
            className="sr-only"
            type="file"
            accept="image/*"
            tabIndex={-1}
            aria-hidden="true"
            data-no-drag=""
            onChange={onPicturePicked}
          />
          <input
            ref={pdfRef}
            className="sr-only"
            type="file"
            accept="application/pdf"
            tabIndex={-1}
            aria-hidden="true"
            data-no-drag=""
            onChange={onPdfPicked}
          />
        </div>
      ) : null}
      <div
        ref={railRef}
        className="pdf__thumbs-list"
        role="list"
        aria-label={t('pdf.thumbs.label')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {sheets.map((sheet, index) => {
        const slot = index + 1;
        const metric = metrics[index] || null;
        if (!metric) {
          return <div key={slot} className="pdf__thumb pdf__thumb--pending" style={{ height: `${Math.round(width * 1.414)}px` }} />;
        }
        return (
          <MemoThumb
            key={slot}
            doc={doc}
            slot={slot}
            source={sheet.source}
            rotation={sheet.rotation}
            metric={metric}
            kind={sheetKind(sheet)}
            assetUrl={sheet.assetId ? assetUrls[sheet.assetId] || null : null}
            width={width}
            limiter={limiter}
            active={currentPage === slot}
            canArrange={canArrange}
            lifted={drag?.from === slot}
            over={drag ? drag.over === slot && drag.from !== slot : false}
            canRemove={sheets.length > 1}
            t={t}
            tn={tn}
            onSelect={selectFrom}
            onRotate={onRotate}
            onDuplicate={onDuplicate}
            onRemove={onRemove}
            isSelected={selectedIndices.has(index)}
            onToggleSelect={onToggleSelect}
          />
        );
        })}
      </div>
    </div>
  );
}

export default memo(PageThumbnails);
