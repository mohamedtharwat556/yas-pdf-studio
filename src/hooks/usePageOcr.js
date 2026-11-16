import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ocrSupported } from '../engines/ocr/ocrAssets';
import { loadOcrMapForDocument, saveOcrPage } from '../services/db/ocrText';

// Reading the scanned pages of one document.
//
// The engine itself knows nothing about this document: it opens a worker, reads a bitmap and returns a
// record. This hook is what gives that a lifetime — which pages of this file have been read, which run
// is in flight, how far it has got, and where the result is kept. It is also the seam that keeps
// tesseract.js out of the startup chunk: the module is fetched the first time a reader asks for a page
// to be read, and a session that never asks never pays for it.

const IDLE_PROGRESS = { done: 0, total: 0, pageNumber: 0 };

export default function usePageOcr({ doc = null, documentId = null } = {}) {
  const supported = useMemo(() => ocrSupported(), []);
  const [pages, setPages] = useState(() => new Map());
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(IDLE_PROGRESS);
  const [phase, setPhase] = useState(null);
  const [error, setError] = useState(null);
  const tokenRef = useRef(0);
  const canvasRef = useRef(null);
  const engineRef = useRef(null);

  // What this document has already been read for. It is read back from the store rather than kept in
  // memory, because the read is what survives a reload — a scan read in one lesson is still searchable
  // in the next one.
  useEffect(() => {
    let active = true;
    if (!documentId) {
      setPages(new Map());
      return undefined;
    }
    loadOcrMapForDocument(documentId)
      .then((map) => {
        if (active) setPages(map);
      })
      .catch(() => {
        if (active) setPages(new Map());
      });
    return () => {
      active = false;
    };
  }, [documentId]);

  const cancel = useCallback(() => {
    tokenRef.current += 1;
    setRunning(false);
    setPhase(null);
    setProgress(IDLE_PROGRESS);
  }, []);

  // The worker holds megabytes of WebAssembly and a language model, so it is handed back when this
  // document is left rather than between pages: rebuilding it per page would make a 40-page scan
  // unusable. Only a run that actually opened one has anything to release.
  useEffect(
    () => () => {
      tokenRef.current += 1;
      const engine = engineRef.current;
      engineRef.current = null;
      if (engine) engine.releaseOcrWorker().catch(() => null);
    },
    []
  );

  // `targets` are the pages to read, each `{ pageNumber, rotation }`, in the order they should be
  // taken. Pages already read are the caller's business to leave out: this hook does not re-ask the
  // question, because only the caller knows whether a fresh read is wanted.
  const run = useCallback(
    async (targets) => {
      const list = Array.isArray(targets) ? targets.filter((target) => Number.isFinite(target?.pageNumber)) : [];
      if (!doc || !supported || !documentId || running || list.length === 0) return null;
      const token = ++tokenRef.current;
      setRunning(true);
      setError(null);
      setPhase(null);
      setProgress({ done: 0, total: list.length, pageNumber: list[0].pageNumber });
      let engine = engineRef.current;

      try {
        if (!engine) {
          engine = await import('../engines/ocr');
          engineRef.current = engine;
        }
        if (token !== tokenRef.current) return null;
        const target = canvasRef.current || engine.createOcrCanvas();
        canvasRef.current = target;
        const read = new Map();

        for (let index = 0; index < list.length; index += 1) {
          if (token !== tokenRef.current) return null;
          const page = list[index];
          setProgress((current) => ({ ...current, pageNumber: page.pageNumber }));
          // The page is painted from the file at recognition resolution rather than reused from the
          // board's bitmap, and the viewport of that paint is what the boxes are measured against.
          const painted = await engine.renderPageForOcr({
            doc,
            pageNumber: page.pageNumber,
            canvas: target,
            rotation: page.rotation || 0,
          });
          if (token !== tokenRef.current) return null;
          if (painted.cancelled) continue;
          if (painted.error || !painted.plan) {
            setError({ pageNumber: page.pageNumber, message: painted.error?.message || null });
            continue;
          }

          const record = await engine.recognizeCanvas(target, {
            documentId,
            pageNumber: page.pageNumber,
            languages: engine.OCR_DEFAULT_LANGUAGE,
            viewport: painted.plan.viewport,
            onProgress: (message) => {
              if (token === tokenRef.current) setPhase(message.phase);
            },
          });
          if (token !== tokenRef.current) return null;
          await saveOcrPage(documentId, page.pageNumber, record);
          read.set(page.pageNumber, record);
          setPages((current) => {
            const next = new Map(current);
            next.set(page.pageNumber, record);
            return next;
          });
          setProgress((current) => ({ ...current, done: index + 1 }));
        }
        return read;
      } catch (failure) {
        if (token === tokenRef.current) setError({ pageNumber: null, message: failure?.message || String(failure) });
        return null;
      } finally {
        if (canvasRef.current) {
          // The bitmap is not ours to keep: the backing store is handed back to the browser as soon as
          // the last page of the run has been read.
          canvasRef.current.width = 0;
          canvasRef.current.height = 0;
        }
        if (token === tokenRef.current) {
          setRunning(false);
          setPhase(null);
          setProgress(IDLE_PROGRESS);
        }
      }
    },
    [doc, documentId, supported, running]
  );

  const has = useCallback((pageNumber) => pages.has(pageNumber), [pages]);

  return {
    supported,
    read: pages,
    readCount: pages.size,
    has,
    running,
    progress,
    // The engine reports its own phases; the one worth naming on screen is the startup, which is the
    // only part of a run that is not about the page in front of the reader.
    starting: phase === 'loading',
    phase,
    error,
    run,
    cancel,
  };
}
