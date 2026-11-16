import { memo } from 'react';
import Button from '../../components/ui/Button';
import StatusPill from '../../components/ui/StatusPill';
import { useApp } from '../../app/providers/SettingsProvider';
import { STATUS } from '../../services/diagnostics/status';
import { formatBytes } from '../../utils/format';

function WorkspaceToolbar({
  document,
  info,
  fullscreen,
  exportState,
  calcOpen,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onToggleCalc,
  onExport,
  onOpenFile,
  onExit,
}) {
  const { t, locale, tn } = useApp();
  const pages = info?.numPages || document?.numPages || 0;

  return (
    <div className="ws__toolbar">
      <div className="ws__group">
        <Button variant="ghost" icon="arrowLeft" to="/" aria-label={t('nav.home')} />
        <div className="ws__title">
          <span className="ws__title-name">{document?.name || t('common.notLoaded')}</span>
          <span className="ws__title-sub">
            {document
              ? [
                  `${t('ws.localCopy')} ${formatBytes(document.sizeBytes, locale)}`,
                  pages ? `${t('ws.page.label')} ${tn(pages)}` : null,
                  info?.title ? `“${info.title}”` : null,
                  info?.producer ? info.producer : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : t('ws.document')}
          </span>
        </div>
      </div>

      <div className="ws__group">
        {info?.encrypted ? <StatusPill status={STATUS.NEEDS_TESTING} label={t('pdf.info.encrypted')} /> : null}
        {info?.metadataPresent ? <StatusPill status={STATUS.SUPPORTED} label={t('pdf.info.metadata')} /> : null}
        {document && !info ? <StatusPill status={STATUS.UNKNOWN} label={t('pdf.info.pending')} /> : null}
      </div>

      {/* Undo/redo live at the top so a teacher recovering from a slip does not have to reach down to the
          rail. The buttons are the same shape as the action buttons so the eye finds them without reading. */}
      <div className="ws__group">
        <Button variant="outline" icon="undo" onClick={onUndo} disabled={!canUndo} title={t('ws.tool.undo')} aria-label={t('ws.tool.undo')}>
          {t('ws.tool.undo')}
        </Button>
        <Button variant="outline" icon="redo" onClick={onRedo} disabled={!canRedo} title={t('ws.tool.redo')} aria-label={t('ws.tool.redo')}>
          {t('ws.tool.redo')}
        </Button>
      </div>

      <div className="ws__group">
        <Button variant="outline" icon="filePlus" onClick={onOpenFile}>
          {t('nav.open')}
        </Button>
        <Button
          variant="outline"
          icon="download"
          onClick={onExport}
          disabled={!document || exportState?.busy}
          title={t('ws.export.tip')}
        >
          {exportState?.busy ? t('ws.export.busy') : t('ws.export')}
        </Button>
        <Button variant="ghost" icon="clock" to="/recent" aria-label={t('nav.recent')} />
        <Button
          variant={calcOpen ? 'primary' : 'outline'}
          icon="calculator"
          onClick={onToggleCalc}
          disabled={!document}
          aria-pressed={calcOpen}
          title={t('calc.tip')}
        >
          {t('calc.title')}
        </Button>
      </div>

      <div className="ws__group" style={{ marginInlineStart: 'auto' }}>
        {fullscreen.supported ? (
          <Button
            variant={fullscreen.active ? 'primary' : 'outline'}
            icon={fullscreen.active ? 'minimize' : 'maximize'}
            onClick={fullscreen.toggle}
            title={t('pdf.present.tip')}
          >
            {fullscreen.active ? t('ws.present.exit') : t('ws.present.enter')}
          </Button>
        ) : (
          <Button variant="outline" icon="maximize" disabled title={t('ws.present.unavailable')}>
            {t('ws.present.enter')}
          </Button>
        )}
        <Button variant="ghost" icon="close" onClick={onExit} aria-label={t('common.close')} />
      </div>
    </div>
  );
}

export default memo(WorkspaceToolbar);
