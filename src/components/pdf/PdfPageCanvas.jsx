import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { acquirePage, loadBitmap, paintBitmap, rectsForPart, releaseCanvas, releasePage, renderPage } from '../../engines/pdf';

const PREVIEW_WIDTH = 340;

function PdfPageCanvas({
  doc,
  pageNumber,
  metric,
  rotation = 0,
  scale,
  dpr,
  limiter,
  maxDevicePixels,
  matches,
  activeMatch,
  ariaLabel,
  waitingLabel,
  errorLabel,
  retryLabel,
  onPainted,
  overlay,
  kind = 'file',
  assetUrl = null,
  onCanvasReady = null,
}) {
  const canvasRef = useRef(null);
  const viewportRef = useRef(null);
  const [phase, setPhase] = useState('waiting');
  const [preview, setPreview] = useState(null);
  const [failure, setFailure] = useState(null);
  const [rects, setRects] = useState([]);
  const [retryKey, setRetryKey] = useState(0);

  const cssWidth = Math.max(1, Math.round(metric.width * scale));
  const cssHeight = Math.max(1, Math.round(metric.height * scale));

  useEffect(() => {
    const canvas = canvasRef.current;
    const fromFile = kind === 'file';
    // A picture page waits for its bytes the same way a page of the file waits for its page proxy: the
    // sheet is already laid out, and only the painting is missing.
    const waitingForAsset = kind === 'image' && !assetUrl;
    if (!canvas || !limiter || (fromFile && !doc) || waitingForAsset) return undefined;

    let disposed = false;
    const controller = new AbortController();

    // A page that no file describes — a blank sheet, a picture lifted in — is drawn from the sheet
    // itself, so there is nothing to lease and nothing to search, only paint and paper.
    const paintOwnPage = async () => {
      setPhase('waiting');
      setFailure(null);
      const startedAt = performance.now();
      try {
        setPhase('painting');
        const image = kind === 'image' ? await loadBitmap(assetUrl) : null;
        if (disposed) return;
        const plan = paintBitmap({ canvas, image, metric, rotation, scale, dpr, maxDevicePixels, blank: kind !== 'image' });
        if (disposed) return;
        if (!plan) throw new Error('The page could not be laid out');
        setPreview(null);
        setPhase('done');
        if (onPainted) onPainted({ pageNumber, durationMs: Math.round(performance.now() - startedAt), capped: plan.capped });
        if (onCanvasReady) onCanvasReady({ pageNumber, canvas, width: plan.width, height: plan.height });
      } catch (error) {
        if (disposed) return;
        setFailure({ code: 'render', message: error?.message || String(error) });
        setPhase('error');
      }
    };

    const paint = async () => {
      setPhase('waiting');
      setFailure(null);
      let page = null;
      let offscreen = null;
      try {
        page = await acquirePage(doc, pageNumber);
        if (disposed) return;
        const previewScale = Math.min(scale, PREVIEW_WIDTH / metric.width);
        offscreen = document.createElement('canvas');
        const lowRes = await renderPage({
          page,
          canvas: offscreen,
          scale: previewScale,
          rotation,
          dpr: 1,
          maxDevicePixels: 2_000_000,
          signal: controller.signal,
        });
        if (disposed || lowRes.cancelled || lowRes.error) return;
        const dataUrl = offscreen.width > 0 ? offscreen.toDataURL('image/jpeg', 0.6) : null;
        releaseCanvas(offscreen);
        if (disposed || !dataUrl) return;
        setPreview(dataUrl);
        setPhase('painting');

        const full = await renderPage({
          page,
          canvas,
          scale,
          rotation,
          dpr,
          maxDevicePixels,
          signal: controller.signal,
        });
        if (disposed) return;
        if (full.cancelled) return;
        if (full.error) {
          setFailure(full.error);
          setPhase('error');
          return;
        }
        viewportRef.current = full.plan.viewport;
        setPreview(null);
        setPhase('done');
        if (onPainted) onPainted({ pageNumber, durationMs: full.durationMs, capped: full.plan.capped });
        if (onCanvasReady) onCanvasReady({ pageNumber, canvas, width: full.plan.width, height: full.plan.height });
      } catch (error) {
        if (disposed) return;
        setFailure({ code: 'render', message: error?.message || String(error) });
        setPhase('error');
      } finally {
        // A preview paint abandoned mid-flight still owns a backing store, and the page proxy is shared
        // with the thumbnails and the search, so both are handed back whether or not this slot survives.
        releaseCanvas(offscreen);
        if (doc) releasePage(doc, pageNumber);
      }
    };

    const job = limiter.run(fromFile ? paint : paintOwnPage);
    return () => {
      disposed = true;
      controller.abort();
      job.cancel();
      viewportRef.current = null;
      setRects([]);
      releaseCanvas(canvas);
    };
  }, [doc, pageNumber, rotation, scale, dpr, maxDevicePixels, limiter, metric.width, metric.height, retryKey, kind, assetUrl]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      setRects([]);
      return;
    }
    const collected = [];
    for (const match of matches || []) {
      for (const part of match.parts || []) {
        const rect = rectsForPart(part, viewport);
        if (rect.width > 0.001 && rect.height > 0.001) {
          collected.push({ ...rect, active: match === activeMatch, key: `${match.pageNumber}:${collected.length}` });
        }
      }
    }
    setRects(collected);
  }, [matches, activeMatch, phase]);

  const retry = useCallback(() => setRetryKey((value) => value + 1), []);

  const style = { width: `${cssWidth}px`, height: `${cssHeight}px` };
  if (preview) {
    style.backgroundImage = `url(${preview})`;
    style.backgroundSize = '100% 100%';
    style.backgroundRepeat = 'no-repeat';
  }

  return (
    <div
      className={`pdf__page pdf__page--${phase}`}
      style={style}
      data-page={pageNumber}
      aria-label={ariaLabel}
      role={overlay ? 'group' : 'img'}
    >
      <canvas ref={canvasRef} className="pdf__canvas" />
      {rects.map((rect, index) => (
        <span
          key={`${rect.key}-${index}`}
          className={`pdf__mark ${rect.active ? 'pdf__mark--active' : ''}`}
          style={{
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.width * 100}%`,
            height: `${rect.height * 100}%`,
          }}
        />
      ))}
      {overlay || null}
      {phase === 'waiting' || phase === 'painting' ? (
        <span className="pdf__page-state">{waitingLabel}</span>
      ) : null}
      {phase === 'error' ? (
        <span className="pdf__page-state pdf__page-state--error">
          {errorLabel}
          {failure?.message ? ` · ${failure.message}` : ''}
          <button type="button" className="pdf__retry" onClick={retry}>
            {retryLabel}
          </button>
        </span>
      ) : null}
      {/* A page the reader added has no number in the file to be named by, so it carries no badge. */}
      {kind === 'file' ? <span className="pdf__page-number">{pageNumber}</span> : null}
    </div>
  );
}

export default memo(PdfPageCanvas);
