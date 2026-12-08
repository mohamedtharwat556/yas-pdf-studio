import { useCallback, useMemo, useRef, useState } from 'react';
import { isBoardPage } from '../engines/annotation/board.js';
import { createLessonPackage } from '../engines/export/lessonPackage.js';
import { loadAllAnnotationLayers } from '../services/db/annotations.js';
import { readDocumentBlob } from '../services/db/documents.js';
import { exportFileName, saveBlob, shareBlob } from '../services/files/download.js';
import { printBlob } from '../services/files/print.js';

const IDLE = { status: 'idle', action: null, progress: null, result: null, error: null };

// The ink layer lives in two places at once: rows in IndexedDB and pages the teacher has touched this
// session that are still in memory. Export reads both, and the in-memory copy wins, because a stroke
// drawn a second ago is the truth even if its 400 ms save is still queued.
//
// The whiteboard is dropped here rather than left to the exporter's page filter: its strokes belong to a
// surface that has no page in this file, so handing them over would only earn a warning about a page that
// never existed. Dropping them is also the honest answer to the promise the board makes on screen.
async function collectInk(documentId, layers) {
  const rows = await loadAllAnnotationLayers(documentId);
  const pages = new Map(rows.filter((row) => !isBoardPage(row.pageNumber)).map((row) => [row.pageNumber, row.items]));
  for (const [pageNumber, items] of Object.entries(layers || {})) {
    if (isBoardPage(pageNumber)) continue;
    pages.set(Number(pageNumber), Array.isArray(items) ? items : []);
  }
  const items = [];
  for (const [pageNumber, list] of Array.from(pages.entries()).sort((a, b) => a[0] - b[0])) {
    for (const item of list) items.push({ ...item, pageNumber });
  }
  return items;
}

export default function usePdfExport({ documentId, documentName, blob, ink, language, suffix, includeInk = true, pageCount = 0 }) {
  const [state, setState] = useState(IDLE);
  const busyRef = useRef(false);

  // Every export starts the same way — flush the pen, gather the ink from memory and from the database, and
  // find the original bytes — so that shared half lives here and each action only describes what it builds
  // and where the result goes. Printing is the same file with a different destination, so it reuses this
  // whole half rather than growing a second copy of it.
  const perform = useCallback(
    async (build, { deliver = saveBlob, action = 'export' } = {}) => {
      if (!documentId || busyRef.current) return null;
      busyRef.current = true;
      setState({ status: 'busy', action, progress: { done: 0, total: 1 }, result: null, error: null });
      try {
        ink?.flush?.();
        const items = await collectInk(documentId, ink?.layers);
        const source = blob || (await readDocumentBlob(documentId));
        if (!source) {
          // The library row survived but its file bytes did not, so there is nothing to write.
          const missing = new Error('The original file is not in local storage.');
          missing.code = 'noblob';
          throw missing;
        }
        const built = await build({ source, items });
        const handed = await deliver(built.blob, built.filename);
        const next = {
          status: handed ? 'done' : 'blocked',
          action,
          progress: null,
          result: { ...built.result, filename: built.filename, bytes: built.blob.size },
          error: null,
        };
        setState(next);
        return next;
      } catch (error) {
        setState({ status: 'error', action, progress: null, result: null, error: { code: error?.code || 'unknown', message: error?.message || 'Export failed' } });
        return null;
      } finally {
        busyRef.current = false;
      }
    },
    [documentId, blob, ink]
  );

  const run = useCallback(
    () =>
      perform(async ({ source, items }) => {
        // pdf-lib is a few hundred kilobytes and a board only needs it once a teacher presses Export, so the
        // engine is fetched on demand instead of riding along with the workspace.
        const { exportAnnotatedPdf } = await import('../engines/export/pdfExporter.js');
        const out = await exportAnnotatedPdf({
          source,
          items: includeInk ? items : [],
          documentName,
          fallbackLanguage: language === 'ar' ? 'ar-EG' : 'en-US',
          onProgress: (progress) => setState((current) => ({ ...current, progress })),
          includeInk,
        });
        return {
          blob: out.blob,
          filename: exportFileName(documentName, suffix),
          result: { ...out.stats, language: out.language },
        };
      }),
    [perform, documentName, suffix, language, includeInk]
  );

  // The same flattened file as Export, handed to the share sheet so it reaches the class in one step.
  const runShare = useCallback(
    () =>
      perform(
        async ({ source, items }) => {
          const { exportAnnotatedPdf } = await import('../engines/export/pdfExporter.js');
          const out = await exportAnnotatedPdf({
            source,
            items: includeInk ? items : [],
            documentName,
            fallbackLanguage: language === 'ar' ? 'ar-EG' : 'en-US',
            onProgress: (progress) => setState((current) => ({ ...current, progress })),
            includeInk,
          });
          return {
            blob: out.blob,
            filename: exportFileName(documentName, suffix),
            result: { kind: 'share', ...out.stats, language: out.language },
          };
        },
        { deliver: shareBlob, action: 'share' }
      ),
    [perform, documentName, suffix, language, includeInk]
  );

  // Printing is the export that never reaches the disk: the same flattened file is built and then handed to
  // the platform's own print dialog instead of the downloads folder. Sharing the builder is what keeps the
  // sheet on paper and the exported copy the same drawing, and it is why a printed page carries the ink.
  const runPrint = useCallback(
    () =>
      perform(
        async ({ source, items }) => {
          const { exportAnnotatedPdf } = await import('../engines/export/pdfExporter.js');
          const out = await exportAnnotatedPdf({
            source,
            items: includeInk ? items : [],
            documentName,
            fallbackLanguage: language === 'ar' ? 'ar-EG' : 'en-US',
            onProgress: (progress) => setState((current) => ({ ...current, progress })),
            includeInk,
          });
          return {
            blob: out.blob,
            filename: exportFileName(documentName, suffix),
            result: { kind: 'print', ...out.stats, language: out.language },
          };
        },
        { deliver: (out) => printBlob(out), action: 'print' }
      ),
    [perform, documentName, suffix, language, includeInk]
  );

  // A lesson package is the lesson rather than a picture of it: the untouched document, the ink as data and
  // a small manifest, in one file a teacher can carry to another machine and open again here.
  const runLesson = useCallback(
    () =>
      perform(
        async ({ source, items }) => {
          const pkg = await createLessonPackage({
            pdfBlob: source,
            pdfName: exportFileName(documentName, '', 'pdf'),
            ink: items,
            metadata: { pageCount, language: language === 'ar' ? 'ar-EG' : 'en-US' },
          });
          return {
            blob: pkg.blob,
            filename: exportFileName(documentName, suffix, 'zip'),
            result: { kind: 'lesson', inkedPages: pkg.manifest.ink.pages, items: pkg.manifest.ink.items },
          };
        },
        { action: 'lesson' }
      ),
    [perform, documentName, suffix, pageCount, language]
  );

  const dismiss = useCallback(() => setState(IDLE), []);

  return useMemo(
    () => ({ ...state, run, runPrint, runShare, runLesson, dismiss, busy: state.status === 'busy' }),
    [state, run, runPrint, runShare, runLesson, dismiss]
  );
}

// Export current page or range as PNG/JPG images
export async function exportPageImages({ pages = [], format = 'png', scale = 2, quality = 0.8 }) {
  if (!pages || pages.length === 0) return null;
  
  const images = [];
  for (const page of pages) {
    if (!page.canvas) continue;
    
    try {
      // page.canvas is the rendered page element
      const width = Math.round(page.canvas.width * scale);
      const height = Math.round(page.canvas.height * scale);
      
      // Create a new canvas at the scaled size
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      
      // Draw the source canvas at scale
      ctx.scale(scale, scale);
      ctx.drawImage(page.canvas, 0, 0);
      
      // Convert to blob with format/quality
      const blob = await new Promise((resolve) => {
        const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
        canvas.toBlob(resolve, mimeType, format === 'jpg' ? quality : undefined);
      });
      
      if (blob) {
        images.push({
          number: page.number,
          blob,
          filename: `page-${String(page.number).padStart(3, '0')}.${format === 'jpg' ? 'jpg' : 'png'}`,
          width,
          height,
          format,
        });
      }
    } catch (error) {
      // Continue with next page on error
      continue;
    }
  }
  
  return images.length > 0 ? images : null;
}
