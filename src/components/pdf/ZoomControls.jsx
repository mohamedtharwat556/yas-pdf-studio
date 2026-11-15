import { memo } from 'react';
import Button from '../ui/Button';
import { useApp } from '../../app/providers/SettingsProvider';
import { FIT_MODES } from '../../engines/pdf';

function ZoomControls({ scale, percent, fitMode, onZoomOut, onZoomIn, onFitWidth, onFitPage, onActualSize, disabled = false }) {
  const { t } = useApp();

  return (
    <div className="pdf__zoom" role="group" aria-label={t('pdf.zoom.label')}>
      <Button variant="ghost" icon="zoomOut" disabled={disabled} onClick={onZoomOut} title={t('ws.view.zoomOut')} aria-label={t('ws.view.zoomOut')} />
      <span className="pdf__zoom-value" aria-live="off">
        {percent}%
      </span>
      <Button variant="ghost" icon="zoomIn" disabled={disabled} onClick={onZoomIn} title={t('ws.view.zoomIn')} aria-label={t('ws.view.zoomIn')} />
      <Button
        variant={fitMode === FIT_MODES.width ? 'primary' : 'outline'}
        disabled={disabled}
        onClick={onFitWidth}
        title={t('pdf.zoom.fitWidth.tip')}
      >
        {t('pdf.zoom.fitWidth')}
      </Button>
      <Button
        variant={fitMode === FIT_MODES.page ? 'primary' : 'outline'}
        disabled={disabled}
        onClick={onFitPage}
        title={t('pdf.zoom.fitPage.tip')}
      >
        {t('pdf.zoom.fitPage')}
      </Button>
      <Button
        variant={fitMode === FIT_MODES.exact && Math.abs(scale - 1) < 0.001 ? 'primary' : 'ghost'}
        disabled={disabled}
        onClick={onActualSize}
        title={t('pdf.zoom.actual.tip')}
      >
        {t('pdf.zoom.actual')}
      </Button>
    </div>
  );
}

export default memo(ZoomControls);
