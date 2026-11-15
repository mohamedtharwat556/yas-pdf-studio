import { useCallback, useMemo, useRef, useState } from 'react';
import { isBoardPage } from '../engines/annotation/board.js';
import { loadAllAnnotationLayers } from '../services/db/annotations.js';
import { readDocumentBlob } from '../services/db/documents.js';
import { exportFileName, saveBlob } from '../services/files/download.js';

const IDLE = { status: 'idle', progress: null, result: null, error: null };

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

export default function usePdfExport({ documentId, documentName, blob, ink, language, suffix, includeInk = true }) {
  const [state, setState] = useState(IDLE);
  const busyRef = useRef(false);

  const run = useCallback(async () => {
    if (!documentId || busyRef.current) return null;
    busyRef.current = true;
    setState({ status: 'busy', progress: { done: 0, total: 1 }, result: null, error: null });
    try {
      ink?.flush?.();
      const items = await collectInk(documentId, ink?.layers);
      const source = blob || (await readDocumentBlob(documentId));
      if (!source) {
        // The library row survived but its file bytes did not, so there is nothing to write ink onto.
        const missing = new Error('The original file is not in local storage.');
        missing.code = 'noblob';
        throw missing;
      }
      // pdf-lib is a few hundred kilobytes and a board only needs it once a teacher presses Export, so the
      // engine is fetched on demand instead of riding along with the workspace.
      const { exportAnnotatedPdf } = await import('../engines/export/pdfExporter.js');
      const result = await exportAnnotatedPdf({
        source,
        items: includeInk ? items : [],
        documentName,
        fallbackLanguage: language === 'ar' ? 'ar-EG' : 'en-US',
        onProgress: (progress) => setState((current) => ({ ...current, progress })),
        includeInk,
      });
      const filename = exportFileName(documentName, suffix);
      const saved = saveBlob(result.blob, filename);
      const next = {
        status: saved ? 'done' : 'blocked',
        progress: null,
        result: { ...result.stats, filename, bytes: result.blob.size, language: result.language },
        error: null,
      };
      setState(next);
      return next;
    } catch (error) {
      setState({ status: 'error', progress: null, result: null, error: { code: error?.code || 'unknown', message: error?.message || 'Export failed' } });
      return null;
    } finally {
      busyRef.current = false;
    }
  }, [documentId, documentName, blob, ink, language, suffix, includeInk]);

  const dismiss = useCallback(() => setState(IDLE), []);

  return useMemo(() => ({ ...state, run, dismiss, busy: state.status === 'busy' }), [state, run, dismiss]);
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


// Create a lesson package: metadata + PDF + ink JSON
// Note: Full ZIP compression requires jszip library (optional dependency)
export function createLessonPackage({ pdfBlob, pdfName, ink, metadata = {} }) {
  if (!pdfBlob || !pdfName) return null;
  
  // Create metadata file
  const meta = {
    version: '1.0',
    format: 'yas-lesson-package',
    created: new Date().toISOString(),
    pdfName,
    pdfSize: pdfBlob.size,
    ...metadata,
  };
  
  // Prepare ink data structure
  const inkData = {
    version: '1.0',
    items: Array.isArray(ink) ? ink : [],
    pageCount: metadata.pageCount || 0,
    timestamp: new Date().toISOString(),
  };
  
  // Return package components (ZIP encoding requires jszip library)
  return {
    metadata: meta,
    inkData,
    files: [
      {
        name: 'metadata.json',
        blob: new Blob([JSON.stringify(meta, null, 2)], { type: 'application/json' }),
      },
      {
        name: 'ink.json',
        blob: new Blob([JSON.stringify(inkData, null, 2)], { type: 'application/json' }),
      },
      {
        name: pdfName,
        blob: pdfBlob,
      },
    ],
  };
}

// Legacy: package as separate files (download individually or await ZIP library)
export async function downloadLessonPackageFiles(pkg, documentName) {
  if (!pkg || !pkg.files) return false;
  
  let allDownloaded = true;
  for (const file of pkg.files) {
    const filename = file.name.includes('.') ? file.name : `${documentName}-${file.name}`;
    const saved = saveBlob(file.blob, filename);
    if (!saved) allDownloaded = false;
  }
  
  return allDownloaded;
}
