import { memo, useCallback, useEffect, useState } from 'react';
import Button from '../ui/Button';
import { useApp } from '../../app/providers/SettingsProvider';
import { parsePageInput } from '../../engines/pdf';

function PageNavigation({ currentPage, numPages, onPage, disabled = false }) {
  const { t, tn } = useApp();
  const [draft, setDraft] = useState(String(currentPage));
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setDraft(String(currentPage));
    setInvalid(false);
  }, [currentPage]);

  const commit = useCallback(
    (value) => {
      const parsed = parsePageInput(value, numPages);
      if (parsed === null) {
        setInvalid(true);
        setDraft(String(currentPage));
        return;
      }
      setInvalid(false);
      onPage(parsed);
    },
    [currentPage, numPages, onPage]
  );

  const step = (delta) => () => onPage(Math.min(numPages, Math.max(1, currentPage + delta)));

  return (
    <div className="pdf__nav" role="group" aria-label={t('pdf.nav.label')}>
      <Button
        variant="ghost"
        icon="barFirst"
        disabled={disabled || currentPage <= 1}
        onClick={() => onPage(1)}
        title={t('ws.page.first')}
        aria-label={t('ws.page.first')}
      />
      <Button
        className="pdf__nav-prev"
        variant="ghost"
        icon="chevronLeft"
        disabled={disabled || currentPage <= 1}
        onClick={step(-1)}
        title={t('ws.page.previous')}
        aria-label={t('ws.page.previous')}
      />

      <form
        className="pdf__nav-ind"
        onSubmit={(event) => {
          event.preventDefault();
          commit(draft);
        }}
      >
        <label className="pdf__nav-field">
          <span className="pdf__nav-field-label">{t('ws.page.label')}</span>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            className={`pdf__input ${invalid ? 'pdf__input--invalid' : ''}`}
            value={draft}
            disabled={disabled || !numPages}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={(event) => commit(event.target.value)}
            aria-invalid={invalid ? 'true' : undefined}
            aria-label={t('pdf.nav.goto')}
          />
        </label>
        <span className="pdf__nav-total">
          / {numPages ? tn(numPages) : '—'}
        </span>
      </form>

      <Button
        className="pdf__nav-next"
        variant="ghost"
        icon="chevronRight"
        disabled={disabled || currentPage >= numPages}
        onClick={step(1)}
        title={t('ws.page.next')}
        aria-label={t('ws.page.next')}
      />
      <Button
        variant="ghost"
        icon="barLast"
        disabled={disabled || currentPage >= numPages}
        onClick={() => onPage(numPages)}
        title={t('ws.page.last')}
        aria-label={t('ws.page.last')}
      />
    </div>
  );
}

export default memo(PageNavigation);
