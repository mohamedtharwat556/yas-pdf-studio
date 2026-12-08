import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import PDFViewer from '../../components/pdf/PDFViewer';
import ExportDialog from '../../components/pdf/ExportDialog';
import Notice from '../../components/ui/Notice';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import { TapButton } from '../../components/ui/Popover';
import ScientificPanel from './ScientificPanel';
import ClassTools from './ClassTools';
import WhiteboardSurface from './WhiteboardSurface';
import WorkspaceHeader from './WorkspaceHeader';
import AnnotBar from './AnnotBar';
import useAnnotations from '../../hooks/useAnnotations';
import useDrawingTool from '../../hooks/useDrawingTool';
import useFullscreen from '../../hooks/useFullscreen';
import usePdfExport from '../../hooks/usePdfExport';
import { useApp } from '../../app/providers/SettingsProvider';
import { createTextLine, createPlotItem } from '../../engines/annotation/pageInsert';
import { getDocument, touchDocument } from '../../services/db/documents';
import { saveLastOpenedDocument } from '../../services/db/positions';
import { canPrint } from '../../services/files/print';
import { exportFileName, saveBlob } from '../../services/files/download';
import { recordingSupported, startLessonRecording } from '../../services/media/lessonRecorder';

export default function WorkspaceScreen() {
  const { docId } = useParams();
  const navigate = useNavigate();
  const { t, locale } = useApp();
  const rootRef = useRef(null);
  const fullscreen = useFullscreen(rootRef);
  const [document, setDocument] = useState(null);
  const [blob, setBlob] = useState(null);
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(Boolean(docId));
  const [error, setError] = useState(null);
  const [viewport, setViewport] = useState(null);
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcTab, setCalcTab] = useState('calc');
  const [boardOpen, setBoardOpen] = useState(false);
  const [classOpen, setClassOpen] = useState(false);
  // A recording in progress: the controller that stops it and when it began, for the clock on the button.
  const [recording, setRecording] = useState(null);
  const [recordNotice, setRecordNotice] = useState(null);
  const [, setRecordTick] = useState(0);
  const boardOpenRef = useRef(false);
  const draw = useDrawingTool();
  const ink = useAnnotations({ documentId: docId });

  // Only the id in the address decides when the document is fetched. The translate function gets a new
  // identity every time a setting is written, and reloading on that would unmount the viewer mid-lesson:
  // the zoom, the page the reader had reached and the ink just drawn would all be thrown away because the
  // teacher switched the grid on. The wording is therefore kept as a key and read at render time, which
  // also means a language switch translates the notice that is already on screen.
  useEffect(() => {
    if (!docId) {
      setDocument(null);
      setBlob(null);
      setInfo(null);
      setLoading(false);
      setError(null);
      setViewport(null);
      setBoardOpen(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    // The panel writes into whichever page is on screen, so a new document has to take the old geometry
    // away with it: an answer aimed at page seven of last lesson's sheet belongs nowhere on this one. The
    // board goes with it for the same reason — it is a surface of the document that just left.
    setViewport(null);
    setBoardOpen(false);
    getDocument(docId)
      .then((record) => {
        if (!active) return null;
        if (!record) {
          setDocument(null);
          setBlob(null);
          // An id that is simply not in the library is not a storage failure, and the viewer below
          // already renders the "no document loaded" empty state, so no notice is raised.
          setError(null);
          return null;
        }
        const { blob: stored, ...meta } = record;
        setDocument(meta);
        setBlob(stored || null);
        setError(stored ? null : { key: 'ws.error.noblob', body: meta.name || '' });
        // The home screen offers this document back the next time the studio is opened, so the pointer
        // is written as soon as the record is in hand rather than when the reader scrolls somewhere.
        saveLastOpenedDocument(docId).catch(() => null);
        return touchDocument(docId).catch(() => null);
      })
      .catch((reason) => {
        if (!active) return;
        setError({ key: 'open.error.storage', body: reason?.message || 'Database unavailable.' });
        setDocument(null);
        setBlob(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      setInfo(null);
    };
  }, [docId]);

  const exit = useCallback(() => {
    if (fullscreen.active) fullscreen.exit();
    navigate('/');
  }, [fullscreen, navigate]);

  const toggleCalc = useCallback(() => setCalcOpen((open) => !open), []);
  const toggleClass = useCallback(() => setClassOpen((open) => !open), []);

  useEffect(() => {
    boardOpenRef.current = boardOpen;
  }, [boardOpen]);

  useEffect(() => {
    if (!recording) return undefined;
    const id = setInterval(() => setRecordTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  // Recording follows whatever the class is looking at: the board while it is up, the pages otherwise. The
  // finished video goes out through the same save path as an exported PDF.
  const toggleRecording = useCallback(async () => {
    if (recording) {
      const { controller } = recording;
      setRecording(null);
      const video = await controller.stop();
      const saved = await saveBlob(video, exportFileName(document?.name || 'lesson', t('record.fileSuffix'), controller.extension));
      setRecordNotice(saved ? 'saved' : 'saveFailed');
      return;
    }
    setRecordNotice(null);
    try {
      const controller = await startLessonRecording({
        getRoot: () => rootRef.current?.querySelector(boardOpenRef.current ? '.ws__board-area' : '.pdf__scroll'),
        withVoice: true,
      });
      setRecording({ controller, startedAt: Date.now() });
      if (!controller.voice) setRecordNotice('noVoice');
    } catch {
      setRecordNotice('unsupported');
    }
  }, [document?.name, recording, t]);

  // Leaving the lesson with the recorder running would lose the video, so it is finished and saved first.
  const recordingRef = useRef(null);
  recordingRef.current = recording;
  useEffect(
    () => () => {
      const live = recordingRef.current;
      if (live) live.controller.stop().then((video) => saveBlob(video, exportFileName('lesson', 'recording', live.controller.extension)));
    },
    []
  );

  // The board is a second surface, so it is opened and closed here and nowhere else. Nothing is unmounted
  // on the way in or out: the viewer holds the page, the zoom and the offset, and the board is simply laid
  // over it, which is why "back to the page" is instant and lands exactly where the teacher stopped.
  //
  // A blank sheet with the select tool has nothing to select, so opening the board hands over the pen; an
  // eraser or a shape the teacher deliberately picked is left alone.
  const toggleBoard = useCallback(() => {
    const next = !boardOpen;
    setBoardOpen(next);
    if (next && draw.tool === 'select') draw.setTool('pen');
  }, [boardOpen, draw]);

  // The page's ink is read before anything is written to it. A page the pen never touched has an empty
  // layer in memory and a full one in the database, and committing the empty one would quietly delete
  // whatever the last lesson left on the sheet. The printed text of the page is asked for at the same time,
  // because an answer that lands on top of the question it answers is not usable; a page that will not say
  // what is on it (no text layer, a document that went away) simply loses that preference.
  const insertLine = useCallback(
    (text) => {
      if (!docId || !viewport) return;
      const pageNumber = viewport.pageNumber;
      const boxes = Promise.resolve(viewport.readPrinted?.(pageNumber)).catch(() => []);
      Promise.all([ink.ensureLoaded(pageNumber), boxes])
        .then(([existing, printed]) => {
          const item = createTextLine({
            pageNumber,
            metric: { width: viewport.width, height: viewport.height },
            text,
            style: draw.styleFor('text'),
            existing,
            printed: Array.isArray(printed) ? printed : [],
          });
          if (item) ink.updatePage(pageNumber, (list) => [...list, item], { kind: 'add' });
        })
        .catch(() => null);
    },
    [docId, draw, ink, viewport],
  );

  // A graph is placed by the same rule as a written answer — under the last ink, past the printed boxes —
  // and sampled once here so the curve committed to the page is the curve the panel previewed.
  const insertPlot = useCallback(
    ({ source, domain, angleMode, fitRange }) => {
      if (!docId || !viewport) return;
      const pageNumber = viewport.pageNumber;
      const boxes = Promise.resolve(viewport.readPrinted?.(pageNumber)).catch(() => []);
      Promise.all([ink.ensureLoaded(pageNumber), boxes])
        .then(([existing, printed]) => {
          const item = createPlotItem({
            pageNumber,
            metric: { width: viewport.width, height: viewport.height },
            source,
            domain,
            angleMode,
            fitRange,
            style: draw.styleFor('plot'),
            existing,
            printed: Array.isArray(printed) ? printed : [],
          });
          if (item) ink.updatePage(pageNumber, (list) => [...list, item], { kind: 'add' });
        })
        .catch(() => null);
    },
    [docId, draw, ink, viewport],
  );

  const exporter = usePdfExport({
    documentId: docId,
    documentName: document?.name,
    blob,
    ink,
    language: locale,
    suffix: t('ws.export.suffix'),
    includeInk: true,
    pageCount: info?.numPages || 0,
  });

  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [renderedPages, setRenderedPages] = useState([]);

  const openExportDialog = useCallback(() => {
    if (!document) return;
    setExportDialogOpen(true);
  }, [document]);

  const closeExportDialog = useCallback(() => {
    setExportDialogOpen(false);
  }, []);

  // Dispatch the right action based on the format chosen in ExportDialog
  const handleExportConfig = useCallback(
    async ({ format, quality, pageRange }) => {
      setExportDialogOpen(false);
      
      if (format === 'pdf-ink' || format === 'pdf-clean') {
        if (format === 'pdf-clean') {
          const { exportAnnotatedPdf } = await import('../../engines/export/pdfExporter.js');
          const { readDocumentBlob } = await import('../../services/db/documents.js');
          const { exportFileName, saveBlob } = await import('../../services/files/download.js');
          const source = blob || (await readDocumentBlob(docId));
          if (!source) return;
          const result = await exportAnnotatedPdf({ source, items: [], documentName: document?.name, fallbackLanguage: locale === 'ar' ? 'ar-EG' : 'en-US', includeInk: false });
          await saveBlob(result.blob, exportFileName(document?.name, t('ws.export.suffix')));
        } else {
          exporter.run();
        }
      } else if (format === 'png' || format === 'jpg') {
        // PNG/JPG export with canvas access
        const { exportPageImages } = await import('../../hooks/usePdfExport.js');
        const { saveBlob } = await import('../../services/files/download.js');
        
        // Filter pages by range if specified
        let pagesToExport = renderedPages;
        if (pageRange && pageRange.from && pageRange.to) {
          pagesToExport = renderedPages.filter(
            p => p.number >= pageRange.from && p.number <= pageRange.to
          );
        }
        
        if (pagesToExport.length === 0) {
          console.warn('No pages available for export');
          return;
        }
        
        const images = await exportPageImages({
          pages: pagesToExport,
          format,
          scale: 2,
          quality: quality || 0.8,
        });
        
        if (images && images.length > 0) {
          const baseName = document?.name?.replace(/\.pdf$/i, '') || 'document';
          for (const img of images) {
            await saveBlob(img.blob, `${baseName}-${img.filename}`);
          }
        }
      } else if (format === 'lesson') {
        // The package is written by the same hook that writes the flattened file: it needs the same ink and
        // the same original bytes, and it reports progress into the same notice the toolbar already shows.
        exporter.runLesson();
      }
    },
    [exporter, blob, docId, document, locale, t, renderedPages],
  );

  const exportNotice = useMemo(() => {
    if (exporter.status === 'idle' || exporter.status === 'busy') return null;
    if (exporter.status === 'error') {
      const code = exporter.error?.code;
      // A print that could not start is a different sentence from a file that could not be written, so the
      // message is chosen by which of the two the teacher asked for rather than by the failure alone.
      const printing = String(code || '').startsWith('print:');
      const key = printing
        ? 'ws.print.failed'
        : code === 'passwordRequired'
          ? 'ws.export.encrypted'
          : code === 'noblob'
            ? 'ws.export.noblob'
            : 'ws.export.failed';
      return (
        <Notice tone="error" title={t(key)}>
          {printing || code === 'noblob' ? null : exporter.error?.message || null}
        </Notice>
      );
    }
    const result = exporter.result || {};
    // A printed sheet is its own confirmation — the platform's dialog is already on screen — and it has no
    // filename to report, so this action raises no notice at all.
    if (result.kind === 'print' || result.kind === 'share') return null;
    // A package has no language to report and no ink it could not paint: it carried the ink as data.
    if (result.kind === 'lesson') {
      return (
        <Notice
          tone={exporter.status === 'blocked' ? 'warn' : 'info'}
          title={t('ws.export.lessonDone', { file: result.filename || '', pages: result.inkedPages ?? 0 })}
        />
      );
    }
    const language = String(result.language || '').startsWith('ar') ? t('ws.export.lang.ar') : t('ws.export.lang.en');
    const body = t('ws.export.done', { file: result.filename || '', pages: result.inkedPages ?? 0, lang: language });
    const skipped = Array.isArray(result.warnings) ? result.warnings.length : 0;
    return (
      <Notice tone={skipped > 0 || exporter.status === 'blocked' ? 'warn' : 'info'} title={body}>
        {skipped > 0 ? t('ws.export.partial', { count: skipped }) : null}
      </Notice>
    );
  }, [exporter.status, exporter.error, exporter.result, t]);

  const [chromeSlot, setChromeSlot] = useState(null);
  // A lesson opens on a clean page: the bars are folded into one small button in the corner, and one
  // tap brings them back. "Hide" at the end of the tool strip folds them again.
  const [barsHidden, setBarsHidden] = useState(true);
  const enabled = Boolean(document && blob);

  return (
    <div className={barsHidden ? 'ws xo xo--hidden' : 'ws xo'} ref={rootRef}>
      {barsHidden ? (
        <div className="xo-fabs">
          <TapButton className="xo-fab" onTap={() => setBarsHidden(false)} aria-label={t('xo.show')} title={t('xo.show')}>
            <span className="xo-fab__dot" style={{ backgroundColor: draw.style.color }} />
            <Icon name="pen" size={26} />
            <span>{t('xo.show')}</span>
          </TapButton>
          <TapButton
            className={`xo-fab xo-fab--round${draw.manualBack ? ' is-on' : ''}`}
            onTap={draw.toggleManualBack}
            aria-label={t('xo.swap')}
            title={t('xo.swap')}
            aria-pressed={draw.manualBack}
          >
            <span className="xo-swap" style={{ backgroundColor: draw.style.altColor }} />
          </TapButton>
          <TapButton
            className="xo-fab xo-fab--round"
            disabled={!document || !ink.canUndo}
            onTap={ink.undo}
            aria-label={t('ws.tool.undo')}
            title={t('ws.tool.undo')}
          >
            <Icon name="undo" size={26} />
          </TapButton>
        </div>
      ) : null}
      <WorkspaceHeader
        document={document}
        setSlot={setChromeSlot}
        canUndo={Boolean(document) && ink.canUndo}
        canRedo={Boolean(document) && ink.canRedo}
        onUndo={ink.undo}
        onRedo={ink.redo}
        onExit={exit}
        onExport={openExportDialog}
        onPrint={exporter.runPrint}
        onShare={exporter.runShare}
        canPrint={canPrint()}
        exportBusy={exporter.busy}
        recording={recording}
        canRecord={recordingSupported()}
        onToggleRecording={toggleRecording}
        onToggleClass={toggleClass}
        fullscreen={fullscreen}
      />
      <AnnotBar
        draw={draw}
        enabled={enabled}
        boardOpen={boardOpen}
        onToggleBoard={toggleBoard}
        calcOpen={calcOpen}
        onToggleCalc={toggleCalc}
        onHide={() => setBarsHidden(true)}
        onClearPage={!boardOpen && viewport ? () => ink.clearPage(viewport.pageNumber) : null}
      />
      {exportNotice || recordNotice || error ? (
        <div className="xo-notices">
          {exportNotice ? (
            <div className="xo-notice">
              {exportNotice}
              <Button variant="ghost" icon="close" onClick={exporter.dismiss} aria-label={t('common.close')} />
            </div>
          ) : null}
          {recordNotice ? (
            <div className="xo-notice">
              <Notice tone={recordNotice === 'saved' ? 'info' : recordNotice === 'noVoice' ? 'warn' : 'error'}>{t(`record.notice.${recordNotice}`)}</Notice>
              <Button variant="ghost" icon="close" onClick={() => setRecordNotice(null)} aria-label={t('common.close')} />
            </div>
          ) : null}
          {error ? (
            <Notice tone="error" title={t(error.key)}>
              {error.body || null}
            </Notice>
          ) : null}
        </div>
      ) : null}
      <div className="xo-body">
        <ClassTools open={classOpen} onClose={() => setClassOpen(false)} />
        <ScientificPanel
          open={calcOpen}
          onClose={() => setCalcOpen(false)}
          tab={calcTab}
          setTab={setCalcTab}
          viewport={blob ? viewport : null}
          onInsert={insertLine}
          onInsertPlot={insertPlot}
        />
        <div className="ws__canvas-area xo-canvas">
          {loading ? (
            <div className="pdf__empty">
              <span className="card__meta">{t('common.running')}</span>
            </div>
          ) : (
            <PDFViewer
              documentId={docId}
              blob={blob}
              fileName={document?.name}
              onInfo={setInfo}
              onViewport={setViewport}
              onFullscreenToggle={fullscreen.toggle}
              onCalculatorToggle={toggleCalc}
              boardOpen={boardOpen}
              draw={draw}
              ink={ink}
              onPagesReady={setRenderedPages}
              chromeSlot={chromeSlot}
            />
          )}
          {boardOpen && !loading ? <WhiteboardSurface ink={ink} draw={draw} onExit={toggleBoard} /> : null}
        </div>
      </div>
      <ExportDialog
        open={exportDialogOpen}
        onClose={closeExportDialog}
        onExport={handleExportConfig}
        documentName={document?.name || ''}
        pageCount={info?.numPages || 0}
        isExporting={exporter.busy}
      />
    </div>
  );
}
