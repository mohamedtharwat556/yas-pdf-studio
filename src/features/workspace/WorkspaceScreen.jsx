import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import PDFViewer from '../../components/pdf/PDFViewer';
import ExportDialog from '../../components/pdf/ExportDialog';
import Notice from '../../components/ui/Notice';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import ToolsSidebar from './ToolsSidebar';
import QuickPalette from './QuickPalette';
import ScientificPanel from './ScientificPanel';
import WhiteboardSurface from './WhiteboardSurface';
import WorkspaceToolbar from './WorkspaceToolbar';
import useAnnotations from '../../hooks/useAnnotations';
import useDrawingTool from '../../hooks/useDrawingTool';
import useFullscreen from '../../hooks/useFullscreen';
import usePdfExport from '../../hooks/usePdfExport';
import { useApp } from '../../app/providers/SettingsProvider';
import { createTextLine, createPlotItem } from '../../engines/annotation/pageInsert';
import { getDocument, touchDocument } from '../../services/db/documents';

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

  const openFile = useCallback(() => navigate('/open'), [navigate]);
  const exit = useCallback(() => {
    if (fullscreen.active) fullscreen.exit();
    navigate('/');
  }, [fullscreen, navigate]);

  const toggleCalc = useCallback(() => setCalcOpen((open) => !open), []);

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
      const key = code === 'passwordRequired' ? 'ws.export.encrypted' : code === 'noblob' ? 'ws.export.noblob' : 'ws.export.failed';
      return (
        <Notice tone="error" title={t(key)}>
          {code === 'noblob' ? null : exporter.error?.message || null}
        </Notice>
      );
    }
    const result = exporter.result || {};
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

  return (
    <div className="ws" ref={rootRef}>
      <WorkspaceToolbar
        document={document}
        info={info}
        fullscreen={fullscreen}
        exportState={exporter}
        calcOpen={calcOpen}
        canUndo={Boolean(document) && ink.canUndo}
        canRedo={Boolean(document) && ink.canRedo}
        onUndo={ink.undo}
        onRedo={ink.redo}
        onToggleCalc={toggleCalc}
        onExport={openExportDialog}
        onOpenFile={openFile}
        onExit={exit}
      />
      {exporter.status !== 'idle' && exporter.status !== 'busy' ? (
        <div className="ws__export" style={{ padding: '0 var(--space-4) var(--space-3)' }}>
          <div className="stack" style={{ gap: 'var(--space-2)' }}>
            {exportNotice}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="ghost" icon="close" onClick={exporter.dismiss} aria-label={t('common.close')} />
            </div>
          </div>
        </div>
      ) : null}
      {error ? (
        <div style={{ padding: 'var(--space-4)' }}>
          <Notice tone="error" title={t(error.key)}>
            {error.body || null}
          </Notice>
        </div>
      ) : null}
      <div className={calcOpen ? 'ws__body ws__body--calc' : 'ws__body'}>
        <ToolsSidebar
          draw={draw}
          enabled={Boolean(document && blob)}
          boardOpen={boardOpen}
          onToggleBoard={toggleBoard}
        />
        <ScientificPanel
          open={calcOpen}
          onClose={() => setCalcOpen(false)}
          tab={calcTab}
          setTab={setCalcTab}
          viewport={blob ? viewport : null}
          onInsert={insertLine}
          onInsertPlot={insertPlot}
        />
        <div className="ws__canvas-area">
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
            />
          )}
          {boardOpen && !loading ? <WhiteboardSurface ink={ink} draw={draw} onExit={toggleBoard} /> : null}
          {document ? (
            <>
              <QuickPalette draw={draw} />
              <button
                type="button"
                className="ws__fab"
                onClick={toggleCalc}
                aria-label={t('calc.title')}
                aria-pressed={calcOpen}
                title={t('calc.tip')}
              >
                <Icon name="calculator" size={22} />
              </button>
            </>
          ) : null}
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
