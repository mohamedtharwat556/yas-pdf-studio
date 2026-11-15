import { useCallback, useEffect, useRef, useState } from 'react';
import { DOC_ERROR, closeDocument, loadDocument, readDocumentInfo, readPageMetrics } from '../engines/pdf';
import { updateDocumentMeta } from '../services/db/documents';
import { loadPageMetrics, savePageMetrics } from '../services/db/pages';

export const DOC_STATUS = {
  EMPTY: 'empty',
  LOADING: 'loading',
  MEASURING: 'measuring',
  READY: 'ready',
  PASSWORD: 'password',
  ERROR: 'error',
};

const FLUSH_MS = 140;

function blank() {
  return {
    status: DOC_STATUS.EMPTY,
    info: null,
    metrics: [],
    metricsComplete: false,
    metricsSource: null,
    error: null,
    loadMs: 0,
    measureMs: 0,
  };
}

export default function usePdfDocument({ documentId = null, blob = null } = {}) {
  const [state, setState] = useState(blank);
  const [doc, setDoc] = useState(null);
  const [password, setPassword] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const docRef = useRef(null);

  const patch = useCallback((next) => setState((current) => ({ ...current, ...next })), []);

  useEffect(() => {
    if (!blob) {
      setState(blank());
      return undefined;
    }

    let disposed = false;
    const abort = new AbortController();
    const startedAt = performance.now();
    setState({ ...blank(), status: DOC_STATUS.LOADING });

    const finish = (next) => {
      if (!disposed) patch(next);
    };

    (async () => {
      let loaded = null;
      try {
        loaded = await loadDocument({ source: blob, password, signal: abort.signal });
      } catch (error) {
        if (disposed || error?.code === DOC_ERROR.CANCELLED) return;
        const code = error?.code || DOC_ERROR.UNKNOWN;
        const needsPassword = code === DOC_ERROR.PASSWORD_REQUIRED || code === DOC_ERROR.WRONG_PASSWORD;
        setState({
          ...blank(),
          status: needsPassword ? DOC_STATUS.PASSWORD : DOC_STATUS.ERROR,
          error: { code, message: error?.message || 'PDF could not be opened.', attempted: Boolean(password) },
        });
        return;
      }

      const loadMs = Math.round(performance.now() - startedAt);
      docRef.current = loaded;
      setDoc(loaded);

      if (disposed) {
        await closeDocument(loaded);
        return;
      }

      const info = await readDocumentInfo(loaded);
      const collected = new Array(info.numPages).fill(null);

      let source = null;
      try {
        const cached = documentId ? await loadPageMetrics(documentId) : [];
        if (cached.length === info.numPages && cached.every((row) => row && Number.isFinite(row.width))) {
          cached.forEach((row, index) => {
            collected[index] = row;
          });
          source = 'idb';
        }
      } catch {
        source = null;
      }

      patch({
        status: source === 'idb' ? DOC_STATUS.READY : DOC_STATUS.MEASURING,
        info,
        metrics: collected.slice(),
        metricsComplete: source === 'idb',
        metricsSource: source,
        loadMs,
      });

      if (documentId) {
        updateDocumentMeta(documentId, {
          numPages: info.numPages,
          fingerprint: info.fingerprint,
          title: info.title,
          author: info.author,
          producer: info.producer,
          creator: info.creator,
          requiresPassword: Boolean(info.encrypted),
          metricsCached: source === 'idb',
        }).catch(() => null);
      }

      if (source === 'idb') return;

      let lastFlush = performance.now();
      const measureStart = performance.now();
      const { metrics } = await readPageMetrics(loaded, {
        onPage: (pageNumber, metric) => {
          collected[pageNumber - 1] = metric;
          const now = performance.now();
          if (now - lastFlush >= FLUSH_MS) {
            lastFlush = now;
            patch({ metrics: collected.slice() });
          }
        },
        shouldStop: () => disposed,
      });
      if (disposed) return;

      patch({
        status: DOC_STATUS.READY,
        metrics: metrics.slice(),
        metricsComplete: true,
        metricsSource: 'pdfjs',
        measureMs: Math.round(performance.now() - measureStart),
      });

      if (documentId) {
        savePageMetrics(documentId, metrics)
          .then(() => updateDocumentMeta(documentId, { metricsCached: true }))
          .catch(() => null);
      }
    })().catch((error) => {
      if (disposed) return;
      setState({
        ...blank(),
        status: DOC_STATUS.ERROR,
        error: { code: DOC_ERROR.UNKNOWN, message: String(error?.message || error) },
      });
    });

    return () => {
      disposed = true;
      abort.abort();
      const current = docRef.current;
      docRef.current = null;
      setDoc(null);
      if (current) closeDocument(current);
    };
  }, [blob, documentId, password, attempt, patch]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const providePassword = useCallback((value) => {
    setPassword(value || null);
    setAttempt((current) => current + 1);
  }, []);

  return { ...state, doc, reload, providePassword, passwordRequested: Boolean(password) };
}
