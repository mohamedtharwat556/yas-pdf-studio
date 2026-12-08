import { memo, useEffect, useState } from 'react';
import Icon from '../ui/Icon';
import { TapButton } from '../ui/Popover';
import { useApp } from '../../app/providers/SettingsProvider';
import { FIT_MODES, parsePageInput } from '../../engines/pdf';

// What a reader shows in its title bar: pages, search, reading the text, the page number and the zoom.
// Every button is an icon of the same size, so the bar reads the same in Arabic and English.
function ViewerControls({ zoom, currentPage, numPages, onPage, thumbsOpen, onToggleThumbs, searchOpen, onToggleSearch, ocr, onRunOcr, busy, onAddBlank }) {
  const { t, dir } = useApp();
  const [draft, setDraft] = useState(String(currentPage));
  useEffect(() => setDraft(String(currentPage)), [currentPage]);
  const rtl = dir === 'rtl';
  const commit = () => {
    const parsed = parsePageInput(draft, numPages);
    if (parsed === null) setDraft(String(currentPage));
    else onPage(parsed);
  };
  const fitPage = zoom.fitMode === FIT_MODES.page;

  return (
    <div className="xo-vc">
      <TapButton className={`xo-icon${thumbsOpen ? ' is-on' : ''}`} onTap={onToggleThumbs} title={t('xo.pages')} aria-label={t('xo.pages')} aria-pressed={thumbsOpen}>
        <Icon name="pages" size={24} />
      </TapButton>
      <TapButton className={`xo-icon${searchOpen ? ' is-on' : ''}`} onTap={onToggleSearch} title={t('xo.search')} aria-label={t('xo.search')} aria-pressed={searchOpen}>
        <Icon name="search" size={24} />
      </TapButton>
      <TapButton
        className={`xo-icon${ocr.running ? ' is-on' : ''}`}
        onTap={onRunOcr}
        disabled={!ocr.available || ocr.running}
        title={ocr.available ? t('xo.ocr') : t('pdf.ocr.unsupported')}
        aria-label={t('xo.ocr')}
      >
        <Icon name="typography" size={24} />
      </TapButton>

      <TapButton className="xo-icon" disabled={busy || !onAddBlank} onTap={onAddBlank} title={t('xo.addPage')} aria-label={t('xo.addPage')}>
        <Icon name="filePlus" size={24} />
      </TapButton>

      <span className="xo-vc__sep" />

      <TapButton className="xo-icon" disabled={busy || currentPage <= 1} onTap={() => onPage(currentPage - 1)} aria-label={t('ws.page.previous')} title={t('ws.page.previous')}>
        <Icon name={rtl ? 'chevronRight' : 'chevronLeft'} size={26} />
      </TapButton>
      <form
        className="xo-page"
        onSubmit={(event) => {
          event.preventDefault();
          commit();
        }}
      >
        <input
          inputMode="numeric"
          value={draft}
          disabled={busy || !numPages}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onFocus={(event) => event.target.select()}
          aria-label={t('pdf.nav.goto')}
        />
        <span>/ {numPages || '—'}</span>
      </form>
      <TapButton className="xo-icon" disabled={busy || currentPage >= numPages} onTap={() => onPage(currentPage + 1)} aria-label={t('ws.page.next')} title={t('ws.page.next')}>
        <Icon name={rtl ? 'chevronLeft' : 'chevronRight'} size={26} />
      </TapButton>

      <span className="xo-vc__sep" />

      <TapButton className="xo-icon" disabled={busy} onTap={zoom.zoomOut} aria-label={t('ws.view.zoomOut')} title={t('ws.view.zoomOut')}>
        <Icon name="zoomOut" size={24} />
      </TapButton>
      <TapButton className="xo-zoom" disabled={busy} onTap={fitPage ? zoom.fitWidth : zoom.fitPage} title={fitPage ? t('xo.fitWidth') : t('xo.fit')}>
        {zoom.percent}%
      </TapButton>
      <TapButton className="xo-icon" disabled={busy} onTap={zoom.zoomIn} aria-label={t('ws.view.zoomIn')} title={t('ws.view.zoomIn')}>
        <Icon name="zoomIn" size={24} />
      </TapButton>
    </div>
  );
}

export default memo(ViewerControls);
