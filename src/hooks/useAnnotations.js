import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createAnnotationHistory } from '../engines/drawing/drawHistory.js';
import { normalizeLayer } from '../engines/annotation/annotationModel.js';
import { loadAnnotationLayer, saveAnnotationLayer } from '../services/db/annotations.js';

const SAVE_DELAY_MS = 400;

// The ink of a document is loaded one page at a time, because a teacher may only ever annotate a
// handful of pages of a hundred-page worksheet and reading them all would block the first stroke.
export default function useAnnotations({ documentId }) {
  const [layers, setLayers] = useState(() => ({}));
  const [historyTick, setHistoryTick] = useState(0);
  const [saveFailure, setSaveFailure] = useState(null);
  const layersRef = useRef({});
  const loadingRef = useRef(new Map());
  const dirtyRef = useRef(new Map());
  const documentRef = useRef(documentId);
  const failureRef = useRef(null);
  const historyRef = useRef(null);
  if (!historyRef.current) historyRef.current = createAnnotationHistory({ limit: 40 });

  const forgetAll = useCallback(() => {
    for (const timer of dirtyRef.current.values()) clearTimeout(timer);
    dirtyRef.current.clear();
    loadingRef.current.clear();
    layersRef.current = {};
    failureRef.current = null;
    historyRef.current.clear();
    setLayers({});
    setHistoryTick((tick) => tick + 1);
    setSaveFailure(null);
  }, []);

  useEffect(() => {
    // Switching documents must not write the previous document's pending strokes into the new one.
    if (documentRef.current !== documentId) {
      documentRef.current = documentId;
      forgetAll();
    }
  }, [documentId, forgetAll]);

  const reportFailure = useCallback((pageNumber, message) => {
    failureRef.current = { pageNumber, message };
    setSaveFailure(failureRef.current);
  }, []);

  const writePage = useCallback(
    (pageNumber) => {
      if (!documentRef.current) return Promise.resolve();
      const items = layersRef.current[pageNumber] || [];
      dirtyRef.current.delete(pageNumber);
      return saveAnnotationLayer(documentRef.current, pageNumber, items)
        .then(() => {
          // The row is gone once a page is emptied, so a saved empty page clears the earlier complaint.
          if (failureRef.current?.pageNumber === pageNumber) {
            failureRef.current = null;
            setSaveFailure(null);
          }
        })
        .catch((error) => {
          // The strokes stay on screen and stay queued: losing a teacher's ink to a transient database
          // error would be worse than telling them it has not been saved yet.
          reportFailure(pageNumber, error?.message || 'Annotation storage is unavailable.');
        });
    },
    [reportFailure]
  );

  const scheduleSave = useCallback((pageNumber) => {
    const existing = dirtyRef.current.get(pageNumber);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => writePage(pageNumber), SAVE_DELAY_MS);
    dirtyRef.current.set(pageNumber, timer);
  }, [writePage]);

  const ensureLoaded = useCallback(
    async (pageNumber) => {
      if (!documentId || !Number.isFinite(pageNumber)) return [];
      const loaded = layersRef.current[pageNumber];
      if (loaded) return loaded;
      // Two gestures landing on an unmeasured page at once must share one read: a second caller that
      // got an empty answer would commit a stroke on top of an ink layer it had not seen yet.
      const pending = loadingRef.current.get(pageNumber);
      if (pending) return pending;
      const request = loadAnnotationLayer(documentId, pageNumber)
        .then((rows) => normalizeLayer(rows, pageNumber))
        .catch(() => []);
      loadingRef.current.set(pageNumber, request);
      try {
        const items = await request;
        // A stroke may have been committed while this read was in flight, and it is the truth.
        if (!layersRef.current[pageNumber]) {
          layersRef.current = { ...layersRef.current, [pageNumber]: items };
          setLayers(layersRef.current);
        }
        return layersRef.current[pageNumber];
      } finally {
        loadingRef.current.delete(pageNumber);
      }
    },
    [documentId]
  );

  // One funnel for every change to a page's ink. Recording history is opt-in so that stepping through
  // the history cannot itself push an entry and wipe the redo stack.
  const applyItems = useCallback(
    (pageNumber, nextItems, { kind = null, before = null, amend = false } = {}) => {
      const items = normalizeLayer(nextItems, pageNumber);
      const previous = before || layersRef.current[pageNumber] || [];
      // A gesture that ended where it started must not cost a database write, a render or an undo step.
      if (isSameLayer(previous, items)) return items;
      layersRef.current = { ...layersRef.current, [pageNumber]: items };
      setLayers(layersRef.current);
      scheduleSave(pageNumber);
      if (kind) {
        const history = historyRef.current;
        if (!(amend && history.amend(pageNumber, items, kind))) {
          history.push({ pageNumber, kind, before: previous, after: items });
        }
      }
      setHistoryTick((tick) => tick + 1);
      return items;
    },
    [scheduleSave]
  );

  // Changes are described as a function of the page's live ink rather than an array the caller built
  // earlier, because two commits can land in the same event — a text note accepted by a tap that also
  // opens the next editor — and the second would rebuild the page from a list that predates the first.
  const updatePage = useCallback(
    (pageNumber, updater, { kind = 'update', before = null, amend = false } = {}) => {
      const current = layersRef.current[pageNumber] || [];
      const next = updater(current);
      if (next === current) return current;
      return applyItems(pageNumber, next, { kind, before: before || current, amend });
    },
    [applyItems]
  );

  const clearPage = useCallback(
    (pageNumber) => updatePage(pageNumber, (items) => (items.length === 0 ? items : []), { kind: 'clear' }),
    [updatePage]
  );

  const step = useCallback(
    (direction) => {
      const entry = direction === 'undo' ? historyRef.current.undo() : historyRef.current.redo();
      if (!entry) return null;
      // No kind: replaying history must not record itself as a new change, or the redo branch is erased.
      applyItems(entry.pageNumber, direction === 'undo' ? entry.before : entry.after);
      return entry.pageNumber;
    },
    [applyItems]
  );

  const undo = useCallback(() => step('undo'), [step]);
  const redo = useCallback(() => step('redo'), [step]);

  const flush = useCallback(() => {
    for (const [pageNumber, timer] of Array.from(dirtyRef.current.entries())) {
      clearTimeout(timer);
      writePage(pageNumber);
    }
  }, [writePage]);

  useEffect(() => {
    // Leaving the workspace by router only unmounts the viewer, it does not close the tab, so pending
    // writes are flushed here and on the events that actually end the session.
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  const itemsForPage = useCallback((pageNumber) => layers[pageNumber] || [], [layers]);

  const history = historyRef.current;
  return useMemo(
    () => ({
      layers,
      itemsForPage,
      ensureLoaded,
      updatePage,
      clearPage,
      undo,
      redo,
      flush,
      canUndo: history.canUndo(),
      canRedo: history.canRedo(),
      historyDepth: history.depth(),
      saveFailure,
      retrySave: () => {
        if (failureRef.current) writePage(failureRef.current.pageNumber);
      },
    }),
    [layers, itemsForPage, ensureLoaded, updatePage, clearPage, undo, redo, flush, historyTick, history, saveFailure, writePage]
  );
}

// Items are never mutated, so a page that came back unchanged has the same objects in the same order.
function isSameLayer(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}
