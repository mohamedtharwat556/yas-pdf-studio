import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Notice from '../ui/Notice';
import AnnotationLayer from '../annotation/AnnotationLayer';
import PageThumbnails from './PageThumbnails';
import PdfPageCanvas from './PdfPageCanvas';
import PDFToolbar from './PDFToolbar';
import PDFSearch from './PDFSearch';
import ViewerControls from './ViewerControls';
import { createPortal } from 'react-dom';
import useElementSize from '../../hooks/useElementSize';
import usePdfDocument, { DOC_STATUS } from '../../hooks/usePdfDocument';
import usePdfKeyboard from '../../hooks/usePdfKeyboard';
import usePdfScroll from '../../hooks/usePdfScroll';
import usePdfSearch from '../../hooks/usePdfSearch';
import usePdfZoom from '../../hooks/usePdfZoom';
import usePageAssets from '../../hooks/usePageAssets';
import usePageOcr from '../../hooks/usePageOcr';
import usePageSheets from '../../hooks/usePageSheets';
import { cancelInkGestures, pinchState } from '../../hooks/pinchState';
import { sheetKind } from '../../engines/pages';
import { rasterizePdfPages } from '../../engines/pages/pdfImport';
import {
  DEFAULT_MAX_DEVICE_PIXELS,
  DOC_ERROR,
  buildLayout,
  clampPage,
  createRenderLimiter,
  pdfEngineVersion,
  printedBoxes,
  readDevicePixelRatio,
  readImageFile,
} from '../../engines/pdf';
import { useApp } from '../../app/providers/SettingsProvider';
import { loadReadingPosition, saveReadingPosition } from '../../services/db/positions';

export default function PDFViewer({ documentId, blob, fileName, onInfo, onViewport, onFullscreenToggle, onCalculatorToggle, boardOpen, ink, draw, onPagesReady, chromeSlot }) {
  const { t, tn, dir } = useApp();
  // The scroll container only exists once a document is ready, so it is held in state and handed to
  // the hooks as the live element rather than as a ref.
  const [scrollNode, setScrollNode] = useState(null);
  const searchInputRef = useRef(null);
  const pageRef = useRef(1);
  const anchorRef = useRef(null);
  const limiterRef = useRef(null);
  const pendingRef = useRef(null);
  const pendingTimerRef = useRef(0);
  const sizeRef = useRef({ width: 0, height: 0 });
  const userMovedRef = useRef(false);
  const lastSavedRef = useRef(null);
  const positionRef = useRef(null);
  const reportedRef = useRef(null);
  const renderedPagesRef = useRef(new Map());
  if (!limiterRef.current) limiterRef.current = createRenderLimiter(3);

  const [dpr] = useState(() => readDevicePixelRatio());
  const [version] = useState(() => pdfEngineVersion());
  const [chromeVisible, setChromeVisible] = useState(true);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [paint, setPaint] = useState({ ms: 0, capped: false });
  const [pendingEpoch, setPendingEpoch] = useState(0);
  const [focusSlot, setFocusSlot] = useState(0);
  const [passwordDraft, setPasswordDraft] = useState('');

  const reader = usePdfDocument({ documentId, blob });
  const { doc, info, metrics, status, error } = reader;
  const numPages = info?.numPages || 0;
  const search = usePdfSearch({ doc, numPages, documentId });
  const size = useElementSize(scrollNode);

  // The reading sequence of this document: which page sits in each slot and how far that slot is turned.
  // It is read back from the store before anything is laid out, because a stack built on the shipped
  // order and then rearranged under the reader's scroll would jump the moment the stored order arrived.
  const order = usePageSheets({ documentId, numPages });
  const sheetList = order.sheets;
  // The pictures the reader lifted in, fetched once for the whole sequence and shared by the stack and
  // the rail. A picture page is already laid out from the size it was made at, so only its painting
  // waits on this.
  const assetUrls = usePageAssets(sheetList);
  // Slots, not source pages, are what the reader counts: a document with a page removed reads as one
  // page shorter, and the toolbar, the search and the keyboard all speak that same number.
  const total = sheetList.length || numPages;

  // Reading the pages that carry no text of their own. The engine is only reached for when the reader
  // asks for it, so a library of digital PDFs never builds a worker.
  const ocr = usePageOcr({ doc, documentId });
  // A page is read once. What is already in the store is left alone — reading a page again is a
  // deliberate act, and the button that would do it is the search bar's own rerun, not a scroll.
  const ocrTargets = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const sheet of sheetList) {
      if (sheetKind(sheet) !== 'file') continue;
      const pageNumber = sheet.source;
      if (!Number.isFinite(pageNumber) || seen.has(pageNumber) || ocr.read.has(pageNumber)) continue;
      seen.add(pageNumber);
      list.push({ pageNumber, rotation: sheet.rotation || 0 });
    }
    return list;
  }, [sheetList, ocr.read]);

  // One rotated metric per slot. A slot whose page has not been measured yet answers with a hole, and the
  // stack stops at the first hole exactly as it does while a fresh file is still being measured: laying a
  // placeholder into the middle would put every page below it in the wrong place.
  const ordered = useMemo(() => (order.ready ? order.arrangeFor(metrics) : []), [order, metrics]);
  const known = useMemo(() => {
    let count = 0;
    while (count < ordered.length && ordered[count]) count += 1;
    return count === ordered.length ? ordered : ordered.slice(0, count);
  }, [ordered]);

  const zoom = usePdfZoom({
    metrics: known,
    pageRef,
    containerWidth: size.width,
    containerHeight: size.height,
  });

  const layout = useMemo(() => buildLayout({ metrics: known, scale: zoom.scale }), [known, zoom.scale]);
  const scroll = usePdfScroll({ container: scrollNode, layout, viewportHeight: size.height });

  const currentPage = known.length ? clampPage(scroll.currentPage, sheetList.length || known.length) : 1;
  pageRef.current = currentPage;

  const range = useMemo(
    () => ({ start: Math.max(1, scroll.range.start), end: Math.min(known.length, scroll.range.end) }),
    [scroll.range, known.length]
  );

  useEffect(() => {
    if (info && onInfo) onInfo(info);
  }, [info, onInfo]);

  // Anything that writes into the page needs the same two numbers the overlay paints with: which page the
  // reader is on and how big it is in points. Zoom is deliberately left out, because ink is stored in page
  // points and an answer written at 40% has to land in the same margin as one written at 200%. The reader
  // handed back is the page's own printed text, so a written answer can be put beside the question instead of
  // across it; it travels with the geometry because it belongs to this document's proxy and nobody else's.
  const readPrinted = useCallback((pageNumber) => printedBoxes(doc, pageNumber), [doc]);

  useEffect(() => {
    if (!onViewport) return;
    // The scientific panel writes into whichever page is on screen and the ink belongs to the page of
    // the original file, never to the slot, so what is reported is the source page and that page's own
    // upright size — whatever turn the slot carrying it happens to be wearing. A page the reader added
    // has no line in the file to be measured from, so it answers with the size it was made at.
    const sheet = sheetList[currentPage - 1];
    const metric = sheet ? order.metricOf(sheet, metrics) : null;
    if (!sheet || !metric) return;
    const last = reportedRef.current;
    if (
      last &&
      last.pageNumber === sheet.source &&
      last.width === metric.width &&
      last.height === metric.height &&
      last.readPrinted === readPrinted
    ) {
      return;
    }
    reportedRef.current = { pageNumber: sheet.source, width: metric.width, height: metric.height, readPrinted };
    onViewport(reportedRef.current);
  }, [currentPage, sheetList, metrics, order, onViewport, readPrinted]);

  // Zooming has to be anchored against the old layout, before the new page heights are applied.
  const withAnchor = useCallback(
    (action) => () => {
      anchorRef.current = scroll.anchorNow();
      action();
    },
    [scroll]
  );

  const zoomIn = withAnchor(zoom.zoomIn);
  const zoomOut = withAnchor(zoom.zoomOut);
  const fitWidth = withAnchor(zoom.fitWidth);
  const fitPage = withAnchor(zoom.fitPage);
  const actualSize = withAnchor(zoom.actualSize);

  useLayoutEffect(() => {
    if (!anchorRef.current) return;
    scroll.applyAnchor(anchorRef.current);
    anchorRef.current = null;
  }, [layout, scroll]);

  // A position is only worth a write once it differs from what is already stored, so merely opening
  // a document leaves no record behind. While an anchor is still being applied the offsets on screen
  // are the engine's, not the reader's, so saving then would record a half-positioned view.
  const savePositionNow = useCallback((id) => {
    const anchor = positionRef.current;
    if (!anchor || pendingRef.current) return;
    const previous = lastSavedRef.current;
    if (previous && previous.page === anchor.page && Math.abs((previous.withinPage || 0) - anchor.withinPage) < 0.01) return;
    lastSavedRef.current = anchor;
    saveReadingPosition(id, anchor).catch(() => null);
  }, []);

  const stopAnchor = useCallback(() => {
    pendingRef.current = null;
    if (pendingTimerRef.current) {
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = 0;
    }
  }, []);

  // The anchor arrives from an asynchronous read, so it can be ready long after the last layout change
  // and the application would then never run; the epoch is what gives it a render of its own.
  const setPendingAnchor = useCallback((pending) => {
    if (pendingTimerRef.current) {
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = 0;
    }
    pendingRef.current = pending;
    if (pending) setPendingEpoch((count) => count + 1);
  }, []);

  // Where the reader stopped is kept per document, so a reopened PDF starts where it was left.
  useEffect(() => {
    if (!documentId) return undefined;
    let active = true;
    userMovedRef.current = false;
    positionRef.current = null;
    stopAnchor();
    lastSavedRef.current = null;
    loadReadingPosition(documentId)
      .then((position) => {
        if (active && position && (position.page > 1 || position.withinPage > 0.01)) {
          setPendingAnchor({ source: 'resume', anchor: position });
        }
        if (active) lastSavedRef.current = position;
      })
      .catch(() => null);
    return () => {
      active = false;
      stopAnchor();
    };
  }, [documentId, setPendingAnchor, stopAnchor]);

  // A resume must never land on top of a scroll the reader already made, and our own programmatic
  // jump dispatches no DOM events, so real input is the only thing that cancels a pending resume.
  useEffect(() => {
    if (!scrollNode) return undefined;
    const mark = () => {
      userMovedRef.current = true;
    };
    const options = { passive: true, capture: true };
    document.addEventListener('wheel', mark, options);
    document.addEventListener('pointerdown', mark, options);
    document.addEventListener('keydown', mark, options);
    document.addEventListener('touchstart', mark, options);
    return () => {
      document.removeEventListener('wheel', mark, options);
      document.removeEventListener('pointerdown', mark, options);
      document.removeEventListener('keydown', mark, options);
      document.removeEventListener('touchstart', mark, options);
    };
  }, [scrollNode]);

  // An offset is only real once its page has measured geometry, and it has to be re-applied whenever
  // the layout changes underneath it: the page measurements and the default fit-width scale both land
  // after the first attempt, and each of them moves the offset the jump aimed at. Comparing against the
  // layout of the moment would therefore accept an arrival at a stale offset — a reopen lands a quarter
  // of the way down at half the scale — so the anchor is re-applied until the layout goes quiet, and the
  // reader's own input drops a resume outright: a resume is a courtesy, an explicit jump is not.
  useLayoutEffect(() => {
    const pending = pendingRef.current;
    if (!pending || !scrollNode || known.length === 0) return;
    if (pending.source === 'resume' && userMovedRef.current) {
      stopAnchor();
      return;
    }
    const anchor = { ...pending.anchor, page: clampPage(pending.anchor.page, known.length) };
    scroll.applyAnchor(anchor);
    if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
    pendingTimerRef.current = setTimeout(() => {
      pendingTimerRef.current = 0;
      pendingRef.current = null;
      positionRef.current = scroll.anchorNow();
    }, 700);
  }, [layout, known.length, scroll, scrollNode, pendingEpoch, stopAnchor]);

  useEffect(() => stopAnchor, [stopAnchor]);

  // A viewport change re-derives the fit-width scale, and every offset in the stack moves with it, so the
  // reader keeps a pixel position and loses the page they were on — a shorter layout even clamps them to
  // the last page. The anchor from the previous commit is still the truthful one here, because layout
  // effects run before the position snapshot is refreshed against the new layout.
  useLayoutEffect(() => {
    const previous = sizeRef.current;
    sizeRef.current = { width: size.width, height: size.height };
    if (previous.width <= 0 || size.width <= 0 || !scrollNode || known.length === 0) return;
    if (Math.abs(previous.width - size.width) <= 1 && Math.abs(previous.height - size.height) <= 1) return;
    const anchor = positionRef.current;
    if (!anchor) return;
    setPendingAnchor({ source: 'resize', anchor: { page: anchor.page, withinPage: anchor.withinPage } });
  }, [size.width, size.height, scrollNode, known.length, setPendingAnchor]);

  useEffect(() => {
    if (scrollNode && known.length > 0) positionRef.current = scroll.anchorNow();
  }, [scroll, scrollNode, known.length]);

  useEffect(() => {
    if (!documentId) return undefined;
    // Writing on every frame would hammer IndexedDB, so the position lands once the reader settles.
    const timer = setTimeout(() => {
      savePositionNow(documentId);
    }, 700);
    return () => clearTimeout(timer);
  }, [documentId, scroll, savePositionNow]);

  useEffect(() => {
    if (!documentId) return undefined;
    return () => {
      // Leaving mid-scroll means the debounce above never fires; flush what the reader was looking at.
      savePositionNow(documentId);
    };
  }, [documentId, savePositionNow]);

  const goToPage = useCallback(
    (slot) => {
      anchorRef.current = null;
      const page = clampPage(slot, total || slot);
      // A page with no geometry yet cannot be scrolled to, because the measured stack ends before it.
      // Holding the jump keeps it alive until the measurement reaches that page instead of silently
      // parking the reader at the bottom of whatever had been measured so far.
      setPendingAnchor(page > known.length ? { source: 'jump', anchor: { page, withinPage: 0 } } : null);
      scroll.scrollToPage(page);
    },
    [known.length, total, scroll, setPendingAnchor]
  );

  const handlePainted = useCallback(({ durationMs, capped }) => {
    setPaint((current) => (current.capped === capped && Math.abs(current.ms - durationMs) < 15 ? current : { ms: durationMs, capped }));
  }, []);

  const handleCanvasReady = useCallback(({ pageNumber, canvas, width, height }) => {
    if (!canvas) return;
    renderedPagesRef.current.set(pageNumber, { number: pageNumber, canvas, width, height });
  }, []);

  useEffect(() => {
    if (!onPagesReady) return;
    const pages = Array.from(renderedPagesRef.current.values()).sort((a, b) => a.number - b.number);
    onPagesReady(pages);
  }, [onPagesReady, layout]);

  // A page the reader added lands straight after the one on screen, so it is put where the writing is
  // happening rather than at the far end of the document. A blank sheet takes the size of the page it
  // lands beside, which keeps a note written on it lined up with the book; a document with nothing
  // measured yet gets A4, the sheet every printer in the room can make.
  const addBlankPage = useCallback(async () => {
    const sheet = sheetList[currentPage - 1];
    const metric = sheet ? order.metricOf(sheet, metrics) : null;
    try {
      const added = await order.addBlank({ at: currentPage, width: metric?.width || 595, height: metric?.height || 842 });
      if (added) setFocusSlot(added.slot);
    } catch {
      // A store that refuses the write leaves the sequence exactly as it was.
    }
  }, [sheetList, currentPage, order, metrics]);

  const addPicturePage = useCallback(
    async (file) => {
      try {
        const picture = await readImageFile(file);
        const added = await order.addImage({ file: picture.blob, width: picture.width, height: picture.height, at: currentPage });
        if (added) setFocusSlot(added.slot);
      } catch {
        // A file the browser cannot read as a picture, or bytes the store will not keep, adds nothing.
      }
    },
    [order, currentPage]
  );

  const addPdfPages = useCallback(
    async ({ file, from, to }) => {
      try {
        const pages = await rasterizePdfPages({ file, from, to });
        if (!pages || pages.length === 0) return;
        const result = await order.insertPages({ pages, at: currentPage });
        if (result) setFocusSlot(result.startSlot);
      } catch {
        // A file that cannot be rasterized or fails insertion adds nothing.
      }
    },
    [order, currentPage]
  );

  // The jump is held until the sequence has been rebuilt around the new page, because the page count the
  // jump is clamped against is still the one from before the insertion in the same tick.
  useEffect(() => {
    if (!focusSlot) return;
    setFocusSlot(0);
    goToPage(focusSlot);
  }, [focusSlot, goToPage]);

  const activeMatch = search.activeMatch;
  const inkLabels = useMemo(
    () => ({
      delete: t('ink.delete'),
      text: t('ink.text.label'),
      textPlaceholder: t('ink.text.placeholder'),
      needLine: t('ink.needLine'),
    }),
    [t]
  );
  useEffect(() => {
    if (!activeMatch) return;
    // A match is recorded against the page of the file it was found on, so the slot it now sits in has
    // to be looked up before the reader can be taken there.
    const slot = order.slotOf(activeMatch.pageNumber);
    if (!slot) return;
    if (slot < range.start || slot > range.end) goToPage(slot);
  }, [activeMatch, order, range.start, range.end, goToPage]);

  const toggleSearch = useCallback(() => {
    setSearchOpen((open) => {
      const next = !open;
      if (next) setTimeout(() => searchInputRef.current?.focus(), 80);
      return next;
    });
  }, []);

  // The text button reads the page and shows what it says: the words of the sheet in front of the teacher,
  // ready to copy or send. The sheet on screen is read first so its words appear in seconds; the rest of a
  // scanned file follows behind it and becomes searchable as it goes. A typed PDF shows its own words at once.
  const [textOpen, setTextOpen] = useState(false);
  const [ocrNothing] = useState(false);
  // Only a page without words of its own is worth reading: a typed PDF already says what it says.
  const scannedOnly = useCallback(
    async (targets) => {
      const out = [];
      for (const target of targets) {
        try {
          const page = await doc.getPage(target.pageNumber);
          const content = await page.getTextContent();
          if (!content.items.some((item) => String(item.str || '').trim())) out.push(target);
        } catch {
          out.push(target);
        }
      }
      return out;
    },
    [doc]
  );
  const ocrStartRef = useRef(false);
  const runOcr = async () => {
    setTextOpen(true);
    if (!doc || ocr.running || ocrStartRef.current) return;
    ocrStartRef.current = true;
    try {
      await startOcrHere();
    } finally {
      ocrStartRef.current = false;
    }
  };
  async function startOcrHere() {
    const here = sheetList[currentPage - 1];
    const first = here && sheetKind(here) === 'file' ? here.source : null;
    const target = ocrTargets.find((item) => item.pageNumber === first);
    if (!target) return;
    const list = await scannedOnly([target]);
    if (list.length) ocr.run(list);
  }
  // With the text open, turning to another page reads that page too.
  useEffect(() => {
    if (textOpen && !ocr.running && !ocr.error) runOcr();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textOpen, currentPage]);
  // Every scanned page of the file, so a search finds words anywhere in it.
  // Which unread pages are scans at all: a typed file never offers to be read.
  const [scanTargets, setScanTargets] = useState([]);
  useEffect(() => {
    if (!textOpen || !doc || ocr.running) return undefined;
    let alive = true;
    scannedOnly(ocrTargets).then((list) => {
      if (alive) setScanTargets(list);
    });
    return () => {
      alive = false;
    };
  }, [textOpen, doc, ocr.running, ocrTargets, scannedOnly]);
  const readAll = useCallback(() => {
    if (!ocr.running && scanTargets.length) ocr.run(scanTargets);
  }, [ocr, scanTargets]);

  // What the sheet on screen says: the recognised text of a scan, or the PDF's own text layer.
  const textSheet = sheetList[currentPage - 1];
  const textPage = textSheet && sheetKind(textSheet) === 'file' ? textSheet.source : null;
  const [nativeText, setNativeText] = useState({ page: null, text: '' });
  useEffect(() => {
    if (!textOpen || !doc || !Number.isFinite(textPage)) return undefined;
    let alive = true;
    doc
      .getPage(textPage)
      .then((page) => page.getTextContent())
      .then((content) => {
        const text = content.items.map((item) => (item.str || '') + (item.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
        if (alive) setNativeText({ page: textPage, text });
      })
      .catch(() => {
        if (alive) setNativeText({ page: textPage, text: '' });
      });
    return () => {
      alive = false;
    };
  }, [textOpen, doc, textPage]);
  const readText = Number.isFinite(textPage) ? String(ocr.read.get(textPage)?.text || '').trim() : '';
  // A typed page's own words are exact; a recognised read is only for pages that have none.
  const pageText = (nativeText.page === textPage ? nativeText.text : '') || readText;
  const pageWaiting = !pageText && ocr.running && Number.isFinite(textPage) && !ocr.read.has(textPage);
  const [copied, setCopied] = useState(false);
  const copyText = useCallback(async () => {
    if (!pageText) return;
    try {
      await navigator.clipboard.writeText(pageText);
    } catch {
      const area = document.createElement('textarea');
      area.value = pageText;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [pageText]);
  const shareText = useCallback(() => {
    if (pageText && navigator.share) navigator.share({ text: pageText }).catch(() => null);
  }, [pageText]);

  const cancelOcr = useCallback(() => ocr.cancel(), [ocr]);

  // A newly recognised page answers searches from the moment it is stored, so a query that found
  // nothing on a scan is run again as soon as the scan has been read. The count is remembered rather
  // than compared against zero, because a document whose pages were read in an earlier lesson arrives
  // with them already stored and must not trigger a search of its own.
  const searchQuery = search.query;
  const rerunSearch = search.run;
  const ocrReadRef = useRef(0);
  useEffect(() => {
    const previous = ocrReadRef.current;
    ocrReadRef.current = ocr.readCount;
    if (ocr.running || ocr.readCount <= previous) return;
    if (String(searchQuery || '').trim().length < 2) return;
    rerunSearch(searchQuery);
  }, [ocr.readCount, ocr.running, searchQuery, rerunSearch]);

  const ocrView = useMemo(() => {
    let message = '';
    if (ocr.running) message = ocr.starting ? t('pdf.ocr.starting') : t('pdf.ocr.progress', { page: tn(ocr.progress.pageNumber) });
    else if (ocr.error) message = t('pdf.ocr.failed');
    else if (ocrNothing) message = t('pdf.ocr.nothing');
    else if (ocr.readCount > 0) message = t('pdf.ocr.read', { count: tn(ocr.readCount) });
    return {
      available: ocr.supported,
      running: ocr.running,
      pending: ocrTargets.length,
      readCount: ocr.readCount,
      progress: ocr.progress,
      message,
      tone: ocr.error ? 'warn' : '',
    };
  }, [ocr.running, ocr.starting, ocr.error, ocr.readCount, ocr.progress, ocr.supported, ocrTargets.length, ocrNothing, t, tn]);

  const toggleThumbs = useCallback(() => {
    anchorRef.current = scroll.anchorNow();
    setThumbsOpen((open) => !open);
  }, [scroll]);

  const toggleChrome = useCallback(() => setChromeVisible((visible) => !visible), []);

  // The rail, the Delete key and the button that floats over a selection all ask for the same thing, so
  // the item is looked up across the pages that are loaded instead of tracking where it was picked.
  const deleteSelected = useCallback(() => {
    const id = draw.selectedId;
    if (!id) return false;
    for (const [page, list] of Object.entries(ink.layers)) {
      if ((list || []).some((item) => item.id === id)) {
        ink.updatePage(Number(page), (items) => items.filter((item) => item.id !== id), { kind: 'delete' });
        draw.clearSelection();
        return true;
      }
    }
    return false;
  }, [draw, ink]);

  usePdfKeyboard(
    {
      next: () => goToPage(clampPage(currentPage + 1, total)),
      previous: () => goToPage(clampPage(currentPage - 1, total)),
      scrollForward: () => scroll.scrollByViewport(1),
      scrollBackward: () => scroll.scrollByViewport(-1),
      first: () => goToPage(1),
      last: () => goToPage(total),
      zoomIn,
      zoomOut,
      actualSize,
      fitWidth,
      fitPage,
      fullscreen: () => onFullscreenToggle?.(),
      search: toggleSearch,
      thumbnails: toggleThumbs,
      chrome: toggleChrome,
      undo: () => ink.undo(),
      redo: () => ink.redo(),
      tool: (name) => draw.setTool(name),
      calculator: () => onCalculatorToggle?.(),
      deleteSelected,
      escape: () => {
        if (searchOpen) {
          setSearchOpen(false);
          searchInputRef.current?.blur();
          return;
        }
        if (draw.selectedId) draw.clearSelection();
      },
    },
    { enabled: Boolean(blob) && !error, dir, sheetOnly: Boolean(boardOpen) }
  );

  useEffect(() => {
    if (!scrollNode) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      (event.deltaY < 0 ? zoomIn : zoomOut)();
    };
    scrollNode.addEventListener('wheel', onWheel, { passive: false });
    return () => scrollNode.removeEventListener('wheel', onWheel);
  }, [scrollNode, zoomIn, zoomOut]);

  // Two fingers that land together zoom the page. The stack is scaled as a picture while the fingers move —
  // repainting every page at every step would stutter on a board — and the real zoom is applied once they
  // lift. A second finger that arrives later is a second writer, not a pinch, and is left to the ink layer.
  const pinchZoomRef = useRef(null);
  pinchZoomRef.current = (ratio) => {
    anchorRef.current = scroll.anchorNow();
    zoom.setScale(zoom.scale * ratio);
  };
  // Two fingers that slide sideways together turn the page like a book, and two fingers that tap and lift
  // at once undo the last thing written. Both are read by the same listener as the pinch below.
  const turnRef = useRef(null);
  turnRef.current = (delta) => goToPage(Math.min(total, Math.max(1, currentPage + delta)));
  const undoRef = useRef(null);
  undoRef.current = () => ink?.undo?.();
  useEffect(() => {
    if (!scrollNode) return undefined;
    const touches = new Map();
    let pinch = null;
    let tap = null;
    const stackNode = () => scrollNode.querySelector('.pdf__stack');
    const finish = (apply) => {
      const node = stackNode();
      if (node) {
        node.style.transform = '';
        node.style.transformOrigin = '';
      }
      const ratio = pinch?.ratio || 1;
      const swipe = pinch?.swipe || null;
      pinch = null;
      pinchState.active = false;
      if (!apply) return;
      if (swipe) {
        const rtl = document.documentElement.dir === 'rtl';
        // Like a book: in Arabic the next page comes from the left, in English from the right.
        const next = rtl ? swipe.dx > 0 : swipe.dx < 0;
        turnRef.current?.(next ? 1 : -1);
        return;
      }
      if (Math.abs(ratio - 1) > 0.02) pinchZoomRef.current?.(ratio);
    };
    const down = (event) => {
      if (event.pointerType !== 'touch') return;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY, t: event.timeStamp, x0: event.clientX, y0: event.clientY });
      if (touches.size === 2) {
        const [p, q] = [...touches.values()];
        tap = Math.abs(p.t - q.t) < 200 ? { start: event.timeStamp } : null;
      } else if (touches.size > 2) {
        tap = null;
      }
      // A third point is a whole hand, not two fingers: the zoom that started is dropped untouched.
      if (pinch && touches.size > 2) {
        finish(false);
        return;
      }
      if (touches.size !== 2 || pinch) return;
      const [a, b] = [...touches.values()];
      if (Math.abs(a.t - b.t) > 350) return;
      // Two points a palm's width apart or less are one hand on an infrared board, which reports a palm as
      // a cluster of touches. The ink layer wipes with it; only fingers spread wider than a hand zoom.
      if (Math.hypot(a.x - b.x, a.y - b.y) < 150) return;
      const rect = scrollNode.getBoundingClientRect();
      pinch = {
        ids: [...touches.keys()],
        start: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        ratio: 1,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        swipe: null,
      };
      pinchState.active = true;
      cancelInkGestures();
      event.stopPropagation();
      const node = stackNode();
      if (node) {
        const ox = (a.x + b.x) / 2 - rect.left + scrollNode.scrollLeft;
        const oy = (a.y + b.y) / 2 - rect.top + scrollNode.scrollTop;
        node.style.transformOrigin = `${ox}px ${oy}px`;
      }
    };
    const move = (event) => {
      const known = touches.get(event.pointerId);
      if (!known) return;
      known.x = event.clientX;
      known.y = event.clientY;
      if (tap && Math.hypot(known.x - known.x0, known.y - known.y0) > 30) tap = null;
      if (!pinch) return;
      event.stopPropagation();
      const [a, b] = pinch.ids.map((id) => touches.get(id));
      if (!a || !b) return;
      const ratio = Math.hypot(a.x - b.x, a.y - b.y) / pinch.start;
      // Both fingers travelling the same way with their spread unchanged is a swipe, not a zoom.
      const dx = (a.x + b.x) / 2 - pinch.mid.x;
      const dy = (a.y + b.y) / 2 - pinch.mid.y;
      if (Math.abs(dx) > 110 && Math.abs(dx) > Math.abs(dy) * 1.6 && Math.abs(ratio - 1) < 0.18) {
        pinch.swipe = { dx };
        pinch.ratio = 1;
        const node = stackNode();
        if (node) node.style.transform = `translateX(${Math.max(-80, Math.min(80, dx / 3))}px)`;
        return;
      }
      pinch.swipe = null;
      const limited = Math.max(0.25 / Math.max(0.05, zoom.scale), Math.min(5 / Math.max(0.05, zoom.scale), ratio));
      pinch.ratio = limited;
      const node = stackNode();
      if (node) node.style.transform = `scale(${limited})`;
    };
    const up = (event) => {
      if (!touches.has(event.pointerId)) return;
      touches.delete(event.pointerId);
      if (touches.size === 0 && tap) {
        const quick = event.type === 'pointerup' && event.timeStamp - tap.start < 350;
        tap = null;
        if (quick) {
          if (pinch) finish(false);
          setTimeout(() => undoRef.current?.(), 0);
          return;
        }
      }
      if (pinch && pinch.ids.includes(event.pointerId)) {
        event.stopPropagation();
        finish(event.type === 'pointerup');
      }
    };
    scrollNode.addEventListener('pointerdown', down, true);
    scrollNode.addEventListener('pointermove', move, true);
    scrollNode.addEventListener('pointerup', up, true);
    scrollNode.addEventListener('pointercancel', up, true);
    return () => {
      scrollNode.removeEventListener('pointerdown', down, true);
      scrollNode.removeEventListener('pointermove', move, true);
      scrollNode.removeEventListener('pointerup', up, true);
      scrollNode.removeEventListener('pointercancel', up, true);
      if (pinch) finish(false);
    };
  }, [scrollNode, zoom.scale]);

  if (!blob) {
    return (
      <div className="pdf__viewer">
        <div className="pdf__empty">
          <EmptyState
            icon="filePlus"
            title={t('ws.empty.title')}
            action={
              <Button to="/open" variant="primary" icon="filePlus">
                {t('ws.empty.cta')}
              </Button>
            }
          >
            {t('ws.empty.body')}
          </EmptyState>
        </div>
      </div>
    );
  }

  if (error || status === DOC_STATUS.PASSWORD) {
    const needsPassword = status === DOC_STATUS.PASSWORD;
    const wrong = error?.code === DOC_ERROR.WRONG_PASSWORD;
    return (
      <div className="pdf__viewer">
        <div className="pdf__notice">
          {needsPassword ? (
            <Notice tone="warn" title={t('pdf.password.title')}>
              <p>{error?.attempted && wrong ? t('pdf.password.wrong') : t('pdf.password.body')}</p>
              <form
                className="pdf__password"
                onSubmit={(event) => {
                  event.preventDefault();
                  reader.providePassword(passwordDraft);
                }}
              >
                <label className="pdf__field">
                  <span className="sr-only">{t('pdf.password.label')}</span>
                  <input
                    className="pdf__input"
                    type="password"
                    value={passwordDraft}
                    autoComplete="off"
                    aria-invalid={error?.attempted && wrong ? 'true' : undefined}
                    onChange={(event) => setPasswordDraft(event.target.value)}
                  />
                </label>
                <Button variant="primary" icon="check" type="submit" disabled={passwordDraft.length === 0}>
                  {t('pdf.password.open')}
                </Button>
              </form>
            </Notice>
          ) : (
            <Notice tone="error" title={error?.code === DOC_ERROR.CORRUPTED ? t('pdf.error.corrupt') : t('pdf.error.unsupported')}>
              <p className="pdf__error-detail">{error?.message || t('pdf.error.unknown')}</p>
              <div className="pdf__group">
                <Button variant="outline" icon="refresh" onClick={reader.reload}>
                  {t('common.retry')}
                </Button>
                <Button variant="ghost" icon="filePlus" to="/open">
                  {t('ws.empty.cta')}
                </Button>
              </div>
            </Notice>
          )}
        </div>
      </div>
    );
  }

  const measureLabel =
    reader.metricsSource === 'idb'
      ? t('pdf.status.cached')
      : reader.metricsComplete
        ? `${tn(reader.measureMs)} ms`
        : `${tn(known.length)} / ${tn(numPages || 0)}`;

  return (
    <div className={`pdf__viewer${chromeSlot ? ' pdf__viewer--xo' : ''}`} data-file={fileName || undefined}>
      {chromeSlot
        ? createPortal(
            <ViewerControls
              zoom={{ percent: zoom.percent, fitMode: zoom.fitMode, zoomIn, zoomOut, fitWidth, fitPage }}
              currentPage={currentPage}
              numPages={total}
              onPage={goToPage}
              thumbsOpen={thumbsOpen}
              onToggleThumbs={toggleThumbs}
              searchOpen={searchOpen}
              onToggleSearch={toggleSearch}
              ocr={ocrView}
              onRunOcr={runOcr}
              onAddBlank={order.ready && !boardOpen ? addBlankPage : null}
              busy={known.length === 0 || !order.ready}
            />,
            chromeSlot
          )
        : null}
      {chromeSlot && textOpen ? (
        <div className="xo-text" role="dialog" aria-label={t('xo.text.title')}>
          <div className="xo-text__head">
            <strong>
              {t('xo.text.title')} · {t('ws.page.label')} {tn(currentPage)}
            </strong>
            <div className="xo-text__actions">
              <Button variant="ghost" icon="copy" disabled={!pageText} onClick={copyText}>
                {copied ? t('xo.text.copied') : t('xo.text.copy')}
              </Button>
              {typeof navigator !== 'undefined' && navigator.share ? (
                <Button variant="ghost" icon="share" disabled={!pageText} onClick={shareText}>
                  {t('xo.share')}
                </Button>
              ) : null}
              <Button variant="ghost" icon="close" onClick={() => setTextOpen(false)} aria-label={t('common.close')} />
            </div>
          </div>
          {ocr.running ? (
            <p className="xo-text__status" aria-live="polite">
              {ocrView.message} {tn(ocrView.progress.done)} / {tn(ocrView.progress.total)}
              <Button variant="ghost" icon="close" onClick={cancelOcr}>
                {t('pdf.ocr.cancel')}
              </Button>
            </p>
          ) : null}
          {pageText ? (
            <pre className="xo-text__body" dir="auto">{pageText}</pre>
          ) : (
            <p className="xo-text__empty">
              {pageWaiting ? t('xo.text.waiting') : !Number.isFinite(textPage) ? t('xo.text.blank') : ocr.error ? t('pdf.ocr.failed') : t('xo.text.none')}
            </p>
          )}
          {ocr.error?.message && !pageText ? <p className="xo-text__hint" dir="ltr">{String(ocr.error.message).slice(0, 160)}</p> : null}
          {!ocr.running && scanTargets.length > 0 ? (
            <p className="xo-text__hint">
              <Button variant="ghost" icon="search" onClick={readAll}>
                {t('xo.text.readAll')}
              </Button>
            </p>
          ) : null}
          {!ocr.running && ocr.readCount > 0 ? <p className="xo-text__hint">{t('xo.text.searchHint')}</p> : null}
        </div>
      ) : null}
      {chromeSlot && (searchOpen || (ocrView.message && (ocrView.running || ocrView.tone || ocrNothing) && !textOpen)) ? (
        <div className="xo-sub">
          {searchOpen ? <PDFSearch ref={searchInputRef} search={search} onClose={toggleSearch} /> : null}
          {ocrView.message && (ocrView.running || ocrView.tone || ocrNothing) && !textOpen ? (
            <p className={`xo-sub__msg${ocrView.tone === 'warn' ? ' is-warn' : ''}`} aria-live="polite">
              {ocrView.message}
              {ocrView.running ? ` ${tn(ocrView.progress.done)} / ${tn(ocrView.progress.total)}` : ''}
              {ocrView.running ? (
                <Button variant="ghost" icon="close" onClick={cancelOcr} aria-label={t('pdf.ocr.cancel')} />
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
      {chromeSlot ? null : <PDFToolbar
        zoom={{ scale: zoom.scale, percent: zoom.percent, fitMode: zoom.fitMode, zoomIn, zoomOut, fitWidth, fitPage, actualSize }}
        search={search}
        searchInputRef={searchInputRef}
        searchOpen={searchOpen}
        onToggleSearch={toggleSearch}
        thumbsOpen={thumbsOpen}
        onToggleThumbs={toggleThumbs}
        ocr={ocrView}
        onRunOcr={runOcr}
        onCancelOcr={cancelOcr}
        chromeVisible={chromeVisible}
        onToggleChrome={toggleChrome}
        currentPage={currentPage}
        numPages={total}
        onPage={goToPage}
        status={{ version, loadMs: reader.loadMs, measureLabel, paintMs: paint.ms, capped: paint.capped }}
        busy={known.length === 0 || !order.ready}
      />}

      <div className="pdf__stage">
        {thumbsOpen ? (
          <PageThumbnails
            doc={doc}
            sheets={sheetList}
            metrics={ordered}
            assetUrls={assetUrls}
            currentPage={currentPage}
            onSelect={goToPage}
            limiter={limiterRef.current}
            width={128}
            canArrange={order.ready && !boardOpen}
            arranged={order.arranged}
            onMove={order.move}
            onRotate={order.rotate}
            onDuplicate={order.duplicate}
            onRemove={order.remove}
            onReset={order.reset}
            onAddBlank={addBlankPage}
            onAddImage={addPicturePage}
            onAddPdf={addPdfPages}
            selectedIndices={order.selectedIndices}
            onToggleSelect={order.toggleSelect}
            onSelectAll={order.selectAll}
            onSelectNone={order.selectNone}
            onCutSelected={order.cutSelected}
            onPasteClipboard={order.pasteClipboard}
            clipboardEmpty={!order.clipboard}
            onSplitSheet={order.splitSheet}
            onUndo={order.undo}
            onRedo={order.redo}
            canUndo={order.canUndo}
            canRedo={order.canRedo}
          />
        ) : null}

        <div className="pdf__scroll" ref={setScrollNode} tabIndex={0} aria-label={t('pdf.scroll.label')} data-active-page={currentPage}>
          {status === DOC_STATUS.LOADING || status === DOC_STATUS.MEASURING ? (
            <p className="pdf__busy">
              {status === DOC_STATUS.LOADING
                ? t('pdf.loading')
                : t('pdf.measuring', { pages: `${tn(known.length)} / ${tn(numPages || 0)}` })}
            </p>
          ) : null}

          <div className="pdf__stack" style={{ height: `${Math.round(layout.total)}px` }}>
            {Array.from({ length: Math.max(0, range.end - range.start + 1) }, (_, offset) => {
              const slot = range.start + offset;
              const metric = known[slot - 1];
              const sheet = sheetList[slot - 1];
              const sourceMetric = sheet ? order.metricOf(sheet, metrics) : null;
              if (!metric || !sheet || !sourceMetric) return null;
              const kind = sheetKind(sheet);
              return (
                <div className="pdf__slot" key={slot} style={{ top: `${Math.round(layout.offsets[slot - 1])}px` }}>
                  <PdfPageCanvas
                    doc={doc}
                    pageNumber={sheet.source}
                    metric={metric}
                    rotation={sheet.rotation}
                    scale={zoom.scale}
                    dpr={dpr}
                    limiter={limiterRef.current}
                    maxDevicePixels={DEFAULT_MAX_DEVICE_PIXELS}
                    matches={kind === 'file' ? search.matchesForPage(sheet.source) : undefined}
                    kind={kind}
                    assetUrl={sheet.assetId ? assetUrls[sheet.assetId] || null : null}
                    activeMatch={activeMatch}
                    ariaLabel={t('pdf.page.aria', { page: tn(slot), total: tn(total) })}
                    waitingLabel={t('pdf.page.painting')}
                    errorLabel={t('pdf.page.failed')}
                    retryLabel={t('common.retry')}
                    onPainted={handlePainted}
                    onCanvasReady={handleCanvasReady}
                    overlay={
                      <AnnotationLayer
                        pageNumber={sheet.source}
                        metric={sourceMetric}
                        rotation={sheet.rotation}
                        scale={zoom.scale}
                        ink={ink}
                        draw={draw}
                        labels={inkLabels}
                      />
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {ink.saveFailure ? (
        <div className="pdf__notice">
          <Notice tone="warn" title={t('ink.save.failed')}>
            <div className="pdf__group">
              <span>{t('ink.save.body', { page: tn(ink.saveFailure.pageNumber) })}</span>
              <Button variant="outline" icon="refresh" onClick={ink.retrySave}>
                {t('common.retry')}
              </Button>
            </div>
          </Notice>
        </div>
      ) : null}

      {!chromeVisible && !chromeSlot ? (
        <Button
          className="pdf__reveal"
          variant="outline"
          icon="chevronDown"
          onClick={toggleChrome}
          title={t('pdf.chrome.show')}
          aria-label={t('pdf.chrome.show')}
        >
          {t('pdf.chrome.show')}
        </Button>
      ) : null}
    </div>
  );
}
