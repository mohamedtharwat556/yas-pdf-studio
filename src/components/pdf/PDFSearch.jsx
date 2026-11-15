import { forwardRef, memo, useEffect } from 'react';
import Button from '../ui/Button';
import { useApp } from '../../app/providers/SettingsProvider';
import { SEARCH_STATUS } from '../../engines/pdf';

const DEBOUNCE_MS = 450;
const MIN_QUERY = 2;

const PDFSearch = forwardRef(function PDFSearch({ search, onClose }, ref) {
  const { t, tn } = useApp();
  const {
    query,
    setQuery,
    run,
    cancel,
    clear,
    next,
    previous,
    running,
    matchCount,
    activeIndex,
    status,
    scanned,
    total,
    truncated,
    ran,
  } = search;

  const inputRef = ref;

  useEffect(() => {
    const term = String(query || '').trim();
    if (term.length < MIN_QUERY) {
      cancel();
      return undefined;
    }
    const timer = setTimeout(() => run(term), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, run, cancel]);

  const submit = (event) => {
    event.preventDefault();
    const term = String(query).trim();
    if (term.length < MIN_QUERY) return;
    run(term);
  };

  const message = (() => {
    if (running) return t('pdf.search.scanning', { scanned: tn(scanned), total: tn(total) });
    if (status === SEARCH_STATUS.NO_TEXT_LAYER) return t('pdf.search.noText');
    if (status === SEARCH_STATUS.FAILED) return t('pdf.search.failed');
    if (!ran || String(query).trim().length < MIN_QUERY) return t('pdf.search.hint');
    if (matchCount === 0) return t('pdf.search.none');
    if (truncated) return t('pdf.search.truncated', { count: tn(matchCount) });
    return t('pdf.search.found', { count: tn(matchCount) });
  })();

  const messageTone =
    status === SEARCH_STATUS.NO_TEXT_LAYER || status === SEARCH_STATUS.FAILED ? 'pdf__msg--warn' : '';

  return (
    <form className="pdf__search" onSubmit={submit} role="search">
      <label className="pdf__field">
        <span className="sr-only">{t('pdf.search.label')}</span>
        <input
          ref={inputRef}
          className="pdf__input"
          type="search"
          value={query}
          placeholder={t('pdf.search.placeholder')}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && matchCount > 0) {
              event.preventDefault();
              (event.shiftKey ? previous : next)();
            }
            if (event.key === 'Escape') onClose?.();
          }}
        />
      </label>

      <span className={`pdf__search-msg ${messageTone}`} aria-live="polite">
        {message}
      </span>

      {matchCount > 0 && !running ? (
        <span className="pdf__search-pager">
          <span className="pdf__search-count">
            {tn(activeIndex + 1)} / {tn(matchCount)}
          </span>
          <Button variant="ghost" icon="chevronUp" onClick={previous} title={t('pdf.search.prev')} aria-label={t('pdf.search.prev')} />
          <Button variant="ghost" icon="chevronDown" onClick={next} title={t('pdf.search.next')} aria-label={t('pdf.search.next')} />
        </span>
      ) : null}

      {running ? (
        <Button variant="ghost" icon="close" onClick={cancel} title={t('pdf.search.cancel')} aria-label={t('pdf.search.cancel')} />
      ) : null}

      {query ? (
        <Button variant="ghost" icon="refresh" onClick={clear} title={t('pdf.search.clear')} aria-label={t('pdf.search.clear')} />
      ) : null}

      <Button variant="ghost" icon="close" onClick={onClose} title={t('common.close')} aria-label={t('common.close')} />
    </form>
  );
});

export default memo(PDFSearch);
