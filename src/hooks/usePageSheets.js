import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SHEET_KINDS,
  blankSheet,
  defaultSheets,
  duplicateSheet,
  imageSheet,
  insertSheetAt,
  layoutMetrics,
  moveSheet,
  removeSheet,
  rotateSheet,
  sanitizeSheets,
  sheetKind,
  sheetMetric,
  sheetSource,
  sheetsArranged,
  slotForSource,
} from '../engines/pages';
import { allocateAddedNumber, deleteSheetOrder, loadSheetOrder, saveSheetOrder } from '../services/db/sheets';
import { removeAsset, saveAsset } from '../services/db/assets';
import { saveAnnotationLayer } from '../services/db/annotations';

// The reading sequence of one document: which page sits in each slot and how far that slot is turned.
// Every change is written straight back to the store, because a reorder is a deliberate act by the
// reader and there is nothing to batch — losing it to a closed tab would be worse than a small write.
//
// A slot can hold a page of the file or a page the reader added — a blank sheet, a picture lifted in
// from outside. The added page is the reader's own, so when it leaves the sequence its ink and its bytes
// leave with it: the file never held them, and nothing else will ever point at them again.
export default function usePageSheets({ documentId = null, numPages = 0 } = {}) {
  const count = Number.isFinite(Number(numPages)) && Number(numPages) > 0 ? Math.trunc(Number(numPages)) : 0;
  const [sheets, setSheets] = useState(() => defaultSheets(0));
  const [ready, setReady] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState(new Set());
  const [clipboard, setClipboard] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const sheetsRef = useRef(sheets);
  const documentRef = useRef(documentId);
  const readyRef = useRef(false);

  const assign = useCallback((next, persist = false) => {
    sheetsRef.current = next;
    setSheets(next);
    // A change made before the stored sequence has been read would write the shipped order on top of
    // the reader's own, so nothing is saved until the document is known.
    if (persist && readyRef.current && documentRef.current) {
      saveSheetOrder(documentRef.current, next).catch(() => null);
    }
    // Add to history when persisting (mutations only, not initial load)
    if (persist) {
      setHistory((current) => {
        const newHistory = current.slice(0, historyIndex + 1);
        newHistory.push(next);
        return newHistory;
      });
      setHistoryIndex((current) => current + 1);
    }
  }, [historyIndex]);

  // A page the reader added is the reader's own page, so it is dropped the way it was made: its ink is
  // deleted rather than left to be inherited by whatever is handed that number next (which never happens,
  // because numbers are never given twice), and its picture is deleted once no sheet points at it.
  const discardAdded = useCallback((dropped, remaining) => {
    const documentId = documentRef.current;
    if (!documentId) return;
    for (const sheet of Array.isArray(dropped) ? dropped : []) {
      if (sheetKind(sheet) === SHEET_KINDS.file) continue;
      saveAnnotationLayer(documentId, sheet.source, []).catch(() => null);
      if (sheet.assetId && !remaining.some((other) => other.assetId === sheet.assetId)) {
        removeAsset(sheet.assetId).catch(() => null);
      }
    }
  }, []);

  useEffect(() => {
    documentRef.current = documentId;
    readyRef.current = false;
    setReady(false);
    let disposed = false;

    // A document with no pages yet — still loading, or a file that reports none — has nothing to
    // arrange, and the viewer waits on `ready` rather than laying out a sequence that is about to be
    // replaced by the stored one.
    if (!documentId || count <= 0) {
      sheetsRef.current = [];
      setSheets([]);
      return () => {
        disposed = true;
      };
    }

    loadSheetOrder(documentId)
      .then((stored) => {
        if (disposed) return;
        // An absent row is the shipped order; an empty one is a document the reader emptied.
        const next = stored === null ? defaultSheets(count) : sanitizeSheets(stored, count);
        readyRef.current = true;
        sheetsRef.current = next;
        setSheets(next);
        setReady(true);
      })
      .catch(() => {
        if (disposed) return;
        const next = defaultSheets(count);
        readyRef.current = true;
        sheetsRef.current = next;
        setSheets(next);
        setReady(true);
      });

    return () => {
      disposed = true;
    };
  }, [documentId, count]);

  const move = useCallback((from, to) => assign(moveSheet(sheetsRef.current, from, to), true), [assign]);

  const remove = useCallback(
    (index) => {
      const current = sheetsRef.current;
      const next = removeSheet(current, index);
      if (next === current) return;
      assign(next, true);
      // The sheet that left is the one at `index`; everything else stays. Handing `discardAdded` the
      // survivors instead would scrub the ink of pages that are still here and leave the departed page's
      // ink and bytes behind for good.
      discardAdded(current.filter((_, position) => position === index), next);
    },
    [assign, discardAdded]
  );

  const duplicate = useCallback((index) => assign(duplicateSheet(sheetsRef.current, index), true), [assign]);
  const rotate = useCallback((index, delta) => assign(rotateSheet(sheetsRef.current, index, delta), true), [assign]);

  // A blank sheet is the size of the page it lands beside, so a note written on it lines up with the
  // book and reads at the same scale when the reader zooms.
  const addBlank = useCallback(
    async ({ at = null, width = 0, height = 0 } = {}) => {
      const documentId = documentRef.current;
      if (!documentId || !(Number(width) > 0) || !(Number(height) > 0)) return null;
      const number = await allocateAddedNumber(documentId);
      const sheet = blankSheet({ source: number, width, height });
      if (!sheet) return null;
      const current = sheetsRef.current;
      const index = at === null ? current.length : Math.max(0, Math.min(Math.trunc(Number(at)) || 0, current.length));
      assign(insertSheetAt(current, index, sheet), true);
      return { source: sheet.source, slot: index + 1 };
    },
    [assign]
  );

  // A picture becomes a page of its own: the bytes are stored once, and the sheet only remembers the
  // size to read them at, so the sequence can be laid out before the image has been fetched.
  const addImage = useCallback(
    async ({ file, width, height, at = null } = {}) => {
      const documentId = documentRef.current;
      if (!documentId || !file) return null;
      if (!(Number(width) > 0) || !(Number(height) > 0)) return null;
      const number = await allocateAddedNumber(documentId);
      const asset = await saveAsset({ documentId, blob: file, type: file.type, width, height, source: 'image' });
      if (!asset) return null;
      const sheet = imageSheet({ source: number, assetId: asset.id, width, height });
      if (!sheet) return null;
      const current = sheetsRef.current;
      const index = at === null ? current.length : Math.max(0, Math.min(Math.trunc(Number(at)) || 0, current.length));
      assign(insertSheetAt(current, index, sheet), true);
      return { source: sheet.source, slot: index + 1, assetId: asset.id };
    },
    [assign]
  );

  // Pages imported from another PDF file, rasterized as images and inserted as a batch at a chosen
  // slot. Each page becomes an image asset, just like a picture page added one at a time.
  const insertPages = useCallback(
    async ({ pages, at = null } = {}) => {
      const documentId = documentRef.current;
      if (!documentId || !Array.isArray(pages) || pages.length === 0) return null;
      const inserted = [];
      try {
        for (const page of pages) {
          if (!page.blob || page.blob.type !== 'image/png') continue;
          const number = await allocateAddedNumber(documentId);
          const asset = await saveAsset({
            documentId,
            blob: page.blob,
            type: page.blob.type,
            width: page.width,
            height: page.height,
            source: 'import',
          });
          if (!asset) continue;
          const sheet = imageSheet({ source: number, assetId: asset.id, width: page.width, height: page.height });
          if (!sheet) continue;
          inserted.push({ sheet, slot: inserted.length + 1, assetId: asset.id });
        }
        if (inserted.length === 0) return null;
        const current = sheetsRef.current;
        let next = current;
        const at_index = at === null ? current.length : Math.max(0, Math.min(Math.trunc(Number(at)) || 0, current.length));
        // Insert all pages at the chosen slot, pushing existing pages down
        for (let i = 0; i < inserted.length; i++) {
          next = insertSheetAt(next, at_index + i, inserted[i].sheet);
        }
        assign(next, true);
        return { count: inserted.length, startSlot: at_index + 1, inserted };
      } catch (error) {
        return null;
      }
    },
    [assign]
  );

  // Back to the order the file was imported in. The row is dropped rather than rewritten to the
  // shipped order, so "never arranged" and "arranged back to the start" stay one state. The pages the
  // reader added were never in the file, so they go with the arrangement they belonged to.
  const reset = useCallback(() => {
    const current = sheetsRef.current;
    const next = defaultSheets(count);
    assign(next, false);
    discardAdded(current, next);
    if (documentRef.current) deleteSheetOrder(documentRef.current).catch(() => null);
  }, [assign, count, discardAdded]);

  const arrangeFor = useCallback((sourceMetrics) => layoutMetrics(sheets, sourceMetrics), [sheets]);
  const slotOf = useCallback((source) => slotForSource(sheets, source), [sheets]);
  const sourceOf = useCallback((index) => sheetSource(sheets, index), [sheets]);
  const metricOf = useCallback((sheet, sourceMetrics) => sheetMetric(sheet, sourceMetrics), []);

  // Multi-select operations
  const toggleSelect = useCallback((index) => {
    setSelectedIndices((current) => {
      const next = new Set(current);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIndices(new Set(sheetsRef.current.map((_, i) => i)));
  }, []);

  const selectNone = useCallback(() => {
    setSelectedIndices(new Set());
  }, []);

  const isSelected = useCallback((index) => selectedIndices.has(index), [selectedIndices]);

  // Cut selected pages: store in clipboard and remove from sheet
  const cutSelected = useCallback(() => {
    if (selectedIndices.size === 0) return null;
    const current = sheetsRef.current;
    const toCut = Array.from(selectedIndices)
      .sort((a, b) => b - a) // reverse order for safe removal
      .map((index) => current[index]);
    
    if (toCut.length === 0 || toCut.length === current.length) return null; // Can't cut all pages
    
    // Build next sequence without cut pages
    let next = current;
    for (const index of Array.from(selectedIndices).sort((a, b) => b - a)) {
      next = removeSheet(next, index);
    }
    
    assign(next, true);
    discardAdded(toCut, next);
    setClipboard({ pages: toCut, source: documentRef.current });
    setSelectedIndices(new Set());
    return { count: toCut.length };
  }, [selectedIndices, assign, discardAdded]);

  // Paste clipboard at current position
  const pasteClipboard = useCallback(() => {
    if (!clipboard || !clipboard.pages || clipboard.pages.length === 0) return null;
    const current = sheetsRef.current;
    let next = current;
    
    // Insert all clipboard pages at end
    for (let i = 0; i < clipboard.pages.length; i++) {
      next = insertSheetAt(next, current.length + i, clipboard.pages[i]);
    }
    
    assign(next, true);
    return { count: clipboard.pages.length };
  }, [clipboard, assign]);

  // Split sheet at index: keep pages before index, move pages from index onwards to clipboard
  const splitSheet = useCallback((index) => {
    const current = sheetsRef.current;
    if (index <= 0 || index >= current.length) return null; // Can't split at start or end
    
    const toMove = current.slice(index);
    const toKeep = current.slice(0, index);
    
    assign(toKeep, true);
    setClipboard({ pages: toMove, source: documentRef.current });
    return { kept: toKeep.length, moved: toMove.length };
  }, [assign]);

  // Undo: go back one step in history
  const undo = useCallback(() => {
    if (historyIndex <= 0) return null;
    const newIndex = historyIndex - 1;
    const previousSheets = history[newIndex];
    sheetsRef.current = previousSheets;
    setSheets(previousSheets);
    setHistoryIndex(newIndex);
    if (readyRef.current && documentRef.current) {
      saveSheetOrder(documentRef.current, previousSheets).catch(() => null);
    }
    return { index: newIndex };
  }, [history, historyIndex]);

  // Redo: go forward one step in history
  const redo = useCallback(() => {
    if (historyIndex >= history.length - 1) return null;
    const newIndex = historyIndex + 1;
    const nextSheets = history[newIndex];
    sheetsRef.current = nextSheets;
    setSheets(nextSheets);
    setHistoryIndex(newIndex);
    if (readyRef.current && documentRef.current) {
      saveSheetOrder(documentRef.current, nextSheets).catch(() => null);
    }
    return { index: newIndex };
  }, [history, historyIndex]);

  return useMemo(
    () => ({
      sheets,
      ready,
      numSheets: sheets.length,
      arranged: sheetsArranged(sheets, count),
      selectedIndices,
      clipboard,
      canUndo: historyIndex > 0,
      canRedo: historyIndex < history.length - 1,
      move,
      remove,
      duplicate,
      rotate,
      addBlank,
      addImage,
      insertPages,
      reset,
      toggleSelect,
      selectAll,
      selectNone,
      isSelected,
      cutSelected,
      pasteClipboard,
      splitSheet,
      undo,
      redo,
      arrangeFor,
      slotOf,
      sourceOf,
      metricOf,
    }),
    [sheets, ready, count, selectedIndices, clipboard, historyIndex, history, move, remove, duplicate, rotate, addBlank, addImage, insertPages, reset, toggleSelect, selectAll, selectNone, isSelected, cutSelected, pasteClipboard, splitSheet, undo, redo, arrangeFor, slotOf, sourceOf, metricOf]
  );
}
