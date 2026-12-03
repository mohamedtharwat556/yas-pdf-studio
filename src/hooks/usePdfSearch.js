import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SEARCH_STATUS, createSearchSession, groupMatchesByPage, prepareQuery, searchDocument } from '../engines/pdf';
import { loadOcrMapForDocument } from '../services/db/ocrText';

const EMPTY = [];

const IDLE_STATE = {
  status: null,
  matches: [],
  index: -1,
  scanned: 0,
  total: 0,
  truncated: false,
  ran: false,
};

export default function usePdfSearch({ doc, numPages = 0, documentId = null } = {}) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState(IDLE_STATE);
  const [running, setRunning] = useState(false);
  const sessionRef = useRef(null);
  const tokenRef = useRef(0);

  useEffect(() => {
    sessionRef.current = doc ? createSearchSession(doc) : null;
    tokenRef.current += 1;
    setRunning(false);
    setState(IDLE_STATE);
    return () => {
      tokenRef.current += 1;
    };
  }, [doc]);

  const cancel = useCallback(() => {
    tokenRef.current += 1;
    setRunning(false);
  }, []);

  const clear = useCallback(() => {
    cancel();
    setQuery('');
    setState(IDLE_STATE);
  }, [cancel]);

  const run = useCallback(
    async (text) => {
      const term = String(text ?? '').trim();
      // A term of nothing but tatweel, harakat or separators folds away to an empty query — which is what
      // copy-pasting out of a justified Arabic line produces. Scanning the document for it reads every page
      // to find nothing, so it is refused here instead.
      if (!doc || term.length < 2 || !prepareQuery(term)) {
        tokenRef.current += 1;
        setRunning(false);
        setState(IDLE_STATE);
        return null;
      }
      const token = ++tokenRef.current;
      const shouldStop = () => token !== tokenRef.current;
      setRunning(true);
      setState((current) => ({ ...current, status: null, matches: [], index: -1, scanned: 0, total: numPages, truncated: false }));

      let result = null;
      try {
        // Recognised text is read fresh for every run: a page is searched against what the store holds
        // for it, so a scan that was read a moment ago is found by the very next search.
        let ocrPages = null;
        if (documentId) {
          try {
            ocrPages = await loadOcrMapForDocument(documentId);
          } catch {
            ocrPages = null;
          }
        }
        if (token !== tokenRef.current) return null;
        result = await searchDocument({
          doc,
          query: term,
          session: sessionRef.current,
          shouldStop,
          ocrPages,
          onProgress: ({ scanned, total, found }) => {
            if (token !== tokenRef.current) return;
            setState((current) => ({ ...current, scanned, total, matchesFound: found }));
          },
        });
      } catch {
        result = { status: SEARCH_STATUS.FAILED, matches: [], pagesWithText: 0, pagesWithoutText: 0, scanned: 0, truncated: false };
      }

      if (token !== tokenRef.current) return null;
      setRunning(false);
      if (!result) return null;
      setState({
        status: result.status,
        matches: result.matches,
        index: result.matches.length ? 0 : -1,
        scanned: result.scanned,
        total: numPages,
        truncated: result.truncated,
        pagesWithText: result.pagesWithText,
        pagesWithoutText: result.pagesWithoutText,
        ran: true,
      });
      return result;
    },
    [doc, numPages, documentId]
  );

  const step = useCallback((direction) => {
    setState((current) => {
      if (!current.matches.length) return current;
      const count = current.matches.length;
      const next = (current.index + direction + count + 1) % count;
      return { ...current, index: next };
    });
  }, []);

  const byPage = useMemo(() => groupMatchesByPage(state.matches), [state.matches]);

  const activeMatch = state.index >= 0 ? state.matches[state.index] || null : null;

  return {
    query,
    setQuery,
    run,
    cancel,
    clear,
    next: () => step(1),
    previous: () => step(-1),
    running,
    status: state.status,
    matches: state.matches,
    matchCount: state.matches.length,
    activeIndex: state.index,
    activeMatch,
    scanned: state.scanned,
    total: state.total,
    truncated: state.truncated,
    ran: state.ran,
    pagesWithText: state.pagesWithText || 0,
    matchesForPage: (pageNumber) => byPage.get(pageNumber) || EMPTY,
  };
}
