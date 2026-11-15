import { useState, useCallback, useMemo } from 'react';
import { useApp } from '../../app/providers/SettingsProvider';
import Icon from '../ui/Icon';

function ExportDialog({ open, onClose, onExport, documentName, pageCount, isExporting }) {
  const { t } = useApp();
  const [format, setFormat] = useState('pdf-ink');
  const [quality, setQuality] = useState(0.8);
  const [pageRange, setPageRange] = useState('all');
  const [fromPage, setFromPage] = useState(1);
  const [toPage, setToPage] = useState(pageCount);

  const formats = useMemo(
    () => [
      { id: 'pdf-ink', label: t('export.format.pdf.ink'), icon: 'filePlus', tip: t('export.format.pdf.ink.tip') },
      { id: 'pdf-clean', label: t('export.format.pdf.clean'), icon: 'filePlus', tip: t('export.format.pdf.clean.tip') },
      { id: 'png', label: t('export.format.png'), icon: 'picture', tip: t('export.format.png.tip') },
      { id: 'jpg', label: t('export.format.jpg'), icon: 'picture', tip: t('export.format.jpg.tip') },
      { id: 'lesson', label: t('export.format.lesson'), icon: 'copy', tip: t('export.format.lesson.tip') },
    ],
    [t]
  );

  const handleExport = useCallback(() => {
    const config = {
      format,
      quality,
      pageRange: pageRange === 'all' ? null : { from: fromPage, to: toPage },
    };
    onExport(config);
  }, [format, quality, pageRange, fromPage, toPage, onExport]);

  const handlePageRangeChange = useCallback((e) => {
    setPageRange(e.target.value);
  }, []);

  if (!open) return null;

  return (
    <div className="export-dialog-overlay" onClick={onClose}>
      <div className="export-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="export-dialog__header">
          <h2>{t('export.title')}</h2>
          <button
            type="button"
            className="export-dialog__close"
            onClick={onClose}
            aria-label={t('common.close')}
            disabled={isExporting}
          >
            <Icon name="close" size={20} />
          </button>
        </div>

        <div className="export-dialog__body">
          {/* Format selection */}
          <fieldset className="export-dialog__section">
            <legend>{t('export.format')}</legend>
            <div className="export-dialog__options">
              {formats.map((fmt) => (
                <label key={fmt.id} className="export-dialog__option">
                  <input
                    type="radio"
                    name="format"
                    value={fmt.id}
                    checked={format === fmt.id}
                    onChange={(e) => setFormat(e.target.value)}
                    disabled={isExporting}
                  />
                  <span className="export-dialog__option-label">
                    <Icon name={fmt.icon} size={16} />
                    {fmt.label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Quality slider (for JPG/PNG) */}
          {(format === 'jpg' || format === 'png') && (
            <fieldset className="export-dialog__section">
              <legend>{t('export.quality')}</legend>
              <div className="export-dialog__slider">
                <input
                  type="range"
                  min="0.1"
                  max="1"
                  step="0.1"
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  disabled={isExporting}
                  aria-label={t('export.quality')}
                />
                <span className="export-dialog__slider-value">{Math.round(quality * 100)}%</span>
              </div>
            </fieldset>
          )}

          {/* Page range */}
          {(format === 'png' || format === 'jpg') && (
            <fieldset className="export-dialog__section">
              <legend>{t('export.pages')}</legend>
              <div className="export-dialog__range">
                <label>
                  <input
                    type="radio"
                    name="pageRange"
                    value="all"
                    checked={pageRange === 'all'}
                    onChange={handlePageRangeChange}
                    disabled={isExporting}
                  />
                  {t('export.pages.all')}
                </label>
                <label>
                  <input
                    type="radio"
                    name="pageRange"
                    value="range"
                    checked={pageRange === 'range'}
                    onChange={handlePageRangeChange}
                    disabled={isExporting}
                  />
                  {t('export.pages.range')}
                </label>
                {pageRange === 'range' && (
                  <div className="export-dialog__range-inputs">
                    <input
                      type="number"
                      min="1"
                      max={pageCount}
                      value={fromPage}
                      onChange={(e) => setFromPage(Math.max(1, Math.min(pageCount, Number(e.target.value))))}
                      disabled={isExporting}
                      aria-label={t('export.pages.from')}
                    />
                    <span>–</span>
                    <input
                      type="number"
                      min="1"
                      max={pageCount}
                      value={toPage}
                      onChange={(e) => setToPage(Math.max(fromPage, Math.min(pageCount, Number(e.target.value))))}
                      disabled={isExporting}
                      aria-label={t('export.pages.to')}
                    />
                  </div>
                )}
              </div>
            </fieldset>
          )}
        </div>

        <div className="export-dialog__footer">
          <button
            type="button"
            className="export-dialog__cancel"
            onClick={onClose}
            disabled={isExporting}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="export-dialog__export"
            onClick={handleExport}
            disabled={isExporting}
          >
            {isExporting ? t('export.exporting') : t('export.export')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ExportDialog;
