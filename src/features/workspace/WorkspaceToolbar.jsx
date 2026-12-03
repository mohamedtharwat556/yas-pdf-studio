import { memo } from 'react';
import Button from '../../components/ui/Button';
import StatusPill from '../../components/ui/StatusPill';
import { useApp } from '../../app/providers/SettingsProvider';
import { STATUS } from '../../services/diagnostics/status';
import { formatBytes } from '../../utils/format';

function recordClock(startedAt) {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function WorkspaceToolbar({
  document,
  info,
  fullscreen,
  exportState,
  canPrint,
  calcOpen,
  classOpen,
  recording,
  canRecord,
  focusMode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onToggleCalc,
  onToggleClass,
  onToggleRecording,
  onToggleFocus,
  onExport,
  onPrint,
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
          {exportState?.busy && exportState?.action !== 'print' ? t('ws.export.busy') : t('ws.export')}
        </Button>
        {/* Printing sits beside Export because both hand the teacher the same file: one on paper the second
            it is pressed, one in the downloads folder. It is offered only where a PDF can actually be
            printed, which a tablet's WebView cannot do. */}
        <Button
          variant="outline"
          icon="printer"
          onClick={onPrint}
          disabled={!document || !canPrint || exportState?.busy}
          title={canPrint ? t('ws.print.tip') : t('ws.print.unavailable')}
        >
          {exportState?.busy && exportState?.action === 'print' ? t('ws.print.busy') : t('ws.print')}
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
        <Button
          variant={classOpen ? 'primary' : 'outline'}
          icon="timer"
          onClick={onToggleClass}
          aria-pressed={classOpen}
          title={t('class.tip')}
        >
          {t('class.title')}
        </Button>
        <Button
          variant={recording ? 'danger' : 'outline'}
          icon={recording ? 'stop' : 'record'}
          onClick={onToggleRecording}
          disabled={!document || !canRecord}
          aria-pressed={Boolean(recording)}
          title={canRecord ? t('record.tip') : t('record.unsupported')}
          className={recording ? 'ws__rec-live' : undefined}
        >
          {recording ? `${t('record.stop')} ${recordClock(recording.startedAt)}` : t('record.start')}
        </Button>
      </div>

      <div className="ws__group" style={{ marginInlineStart: 'auto' }}>
        {/* Focus mode is the one button a lesson starts with: it takes the rail, the bars and the switches
            off the screen and hands the page everything, leaving a single handle at the side to call the
            tools back. It sits here rather than beside fullscreen because it is about the workspace, not
            about the browser window. */}
        <Button
          variant={focusMode ? 'primary' : 'outline'}
          icon="focus"
          onClick={onToggleFocus}
          aria-pressed={focusMode}
          title={t('ws.focus.tip')}
        >
          {focusMode ? t('ws.focus.exit') : t('ws.focus.enter')}
        </Button>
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
