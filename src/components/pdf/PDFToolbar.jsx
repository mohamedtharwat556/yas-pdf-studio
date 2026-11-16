import { memo } from 'react';
import Button from '../ui/Button';
import PageNavigation from './PageNavigation';
import ZoomControls from './ZoomControls';
import PDFSearch from './PDFSearch';
import { useApp } from '../../app/providers/SettingsProvider';

function PDFToolbar({
  zoom,
  search,
  searchInputRef,
  searchOpen,
  onToggleSearch,
  thumbsOpen,
  onToggleThumbs,
  ocr,
  onRunOcr,
  onCancelOcr,
  chromeVisible,
  onToggleChrome,
  currentPage,
  numPages,
  onPage,
  status,
  busy,
}) {
  const { t, tn } = useApp();

  return (
    <div className={`pdf__toolbar ${chromeVisible ? '' : 'pdf__toolbar--hidden'}`}>
      {searchOpen ? (
        <PDFSearch ref={searchInputRef} search={search} onClose={onToggleSearch} />
      ) : (
        <div className="pdf__group">
          <Button variant="outline" icon="grid" onClick={onToggleSearch} title={t('pdf.search.tip')}>
            {t('pdf.search.label')}
          </Button>
          <Button variant={thumbsOpen ? 'primary' : 'ghost'} icon="layers" onClick={onToggleThumbs} title={t('pdf.thumbs.tip')}>
            {t('pdf.thumbs.label')}
          </Button>
          <Button
            variant={ocr.running ? 'primary' : 'ghost'}
            icon="typography"
            onClick={onRunOcr}
            disabled={!ocr.available || ocr.running || ocr.pending === 0}
            title={ocr.available ? t('pdf.ocr.tip') : t('pdf.ocr.unsupported')}
          >
            {t('pdf.ocr.label')}
          </Button>
        </div>
      )}

      <PageNavigation currentPage={currentPage} numPages={numPages} onPage={onPage} disabled={busy} />

      <div className="pdf__group pdf__group--end">
        <ZoomControls
          scale={zoom.scale}
          percent={zoom.percent}
          fitMode={zoom.fitMode}
          onZoomIn={zoom.zoomIn}
          onZoomOut={zoom.zoomOut}
          onFitWidth={zoom.fitWidth}
          onFitPage={zoom.fitPage}
          onActualSize={zoom.actualSize}
          disabled={busy}
        />
        <Button
          variant="ghost"
          icon={chromeVisible ? 'chevronUp' : 'chevronDown'}
          onClick={onToggleChrome}
          title={chromeVisible ? t('pdf.chrome.hide') : t('pdf.chrome.show')}
          aria-pressed={chromeVisible}
        />
      </div>

      {chromeVisible && ocr.message ? (
        <p className={`pdf__status pdf__status--ocr ${ocr.tone === 'warn' ? 'pdf__status-warn' : ''}`} aria-live="polite">
          <span>{ocr.message}</span>
          {ocr.running ? (
            <>
              <span className="dot-sep" />
              <span>
                {tn(ocr.progress.done)} / {tn(ocr.progress.total)}
              </span>
              <Button
                variant="ghost"
                icon="close"
                onClick={onCancelOcr}
                title={t('pdf.ocr.cancel')}
                aria-label={t('pdf.ocr.cancel')}
              />
            </>
          ) : null}
        </p>
      ) : null}

      {chromeVisible && status ? (
        <p className="pdf__status">
          <span>PDF.js {status.version || '—'}</span>
          <span className="dot-sep" />
          <span>
            {t('pdf.status.pages')}: {numPages ? tn(numPages) : '—'}
          </span>
          <span className="dot-sep" />
          <span>
            {t('pdf.status.open')}: {status.loadMs ? `${tn(status.loadMs)} ms` : '—'}
          </span>
          <span className="dot-sep" />
          <span>
            {t('pdf.status.measure')}: {status.measureLabel}
          </span>
          <span className="dot-sep" />
          <span>
            {t('pdf.status.paint')}: {status.paintMs ? `${tn(status.paintMs)} ms` : '—'}
          </span>
          {status.capped ? (
            <>
              <span className="dot-sep" />
              <span className="pdf__status-warn">{t('pdf.status.capped')}</span>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

export default memo(PDFToolbar);
