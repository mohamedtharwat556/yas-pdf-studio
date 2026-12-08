import { memo, useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Icon from '../../components/ui/Icon';
import Popover, { TapButton } from '../../components/ui/Popover';
import { useApp } from '../../app/providers/SettingsProvider';
import { ANY_ACCEPT, openPickedFile } from '../../services/files/openAny';

function recordClock(startedAt) {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function MenuItem({ icon, label, onTap, disabled, danger }) {
  return (
    <TapButton className={`xo-menu__item${danger ? ' is-danger' : ''}`} disabled={disabled} onTap={onTap}>
      <Icon name={icon} size={22} />
      <span>{label}</span>
    </TapButton>
  );
}

// The blue title bar of the lesson: back, the file's name, the page and zoom controls the viewer puts into
// the slot in the middle, undo and redo, and one "more" menu for everything else.
function WorkspaceHeader({
  document,
  setSlot,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onExit,
  onExport,
  onPrint,
  onShare,
  canPrint,
  exportBusy,
  recording,
  canRecord,
  onToggleRecording,
  onToggleClass,
  fullscreen,
}) {
  const { t, dir } = useApp();
  const navigate = useNavigate();
  const [menu, setMenu] = useState(null);
  const fileRef = useRef(null);
  const openPicked = async (file) => {
    if (!file) return;
    try {
      const id = await openPickedFile(file);
      navigate(`/workspace/${id}`);
    } catch {
      navigate('/');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const close = useCallback(() => setMenu(null), []);
  const run = (action) => () => {
    setMenu(null);
    action?.();
  };

  return (
    <header className="xo-top">
      <TapButton className="xo-icon" onTap={onExit} aria-label={t('nav.home')} title={t('nav.home')}>
        <Icon name={dir === 'rtl' ? 'arrowRight' : 'arrowLeft'} size={26} />
      </TapButton>
      <div className="xo-top__title" title={document?.name || ''}>
        {document?.name || t('common.notLoaded')}
      </div>

      <div className="xo-top__slot" ref={setSlot} />

      {recording ? (
        <TapButton className="xo-rec" onTap={onToggleRecording}>
          <Icon name="stop" size={20} /> {recordClock(recording.startedAt)}
        </TapButton>
      ) : null}
      <TapButton className="xo-icon" disabled={!canUndo} onTap={onUndo} aria-label={t('ws.tool.undo')} title={t('ws.tool.undo')}>
        <Icon name="undo" size={26} />
      </TapButton>
      <TapButton className="xo-icon" disabled={!canRedo} onTap={onRedo} aria-label={t('ws.tool.redo')} title={t('ws.tool.redo')}>
        <Icon name="redo" size={26} />
      </TapButton>
      <TapButton
        className="xo-icon"
        aria-label={t('xo.more')}
        title={t('xo.more')}
        aria-expanded={Boolean(menu)}
        onTap={(event) => {
          const anchor = event.currentTarget;
          setMenu((current) => (current ? null : anchor));
        }}
      >
        <Icon name="more" size={26} />
      </TapButton>

      <input ref={fileRef} type="file" accept={ANY_ACCEPT} hidden onChange={(event) => openPicked(event.target.files?.[0])} />
      {menu ? (
        <Popover anchor={menu} onClose={close} width={290} className="xo-menu">
          <MenuItem icon="filePlus" label={t('nav.open')} onTap={run(() => fileRef.current?.click())} />
          <MenuItem icon="clock" label={t('xo.recent')} onTap={run(() => navigate('/'))} />
          <MenuItem icon="share" label={t('xo.share')} disabled={!document || exportBusy} onTap={run(onShare)} />
          <MenuItem icon="download" label={t('ws.export')} disabled={!document || exportBusy} onTap={run(onExport)} />
          <MenuItem icon="printer" label={t('ws.print')} disabled={!document || !canPrint || exportBusy} onTap={run(onPrint)} />
          <div className="xo-menu__sep" />
          <MenuItem
            icon={recording ? 'stop' : 'record'}
            label={recording ? t('record.stop') : t('record.start')}
            disabled={!document || !canRecord}
            danger={Boolean(recording)}
            onTap={run(onToggleRecording)}
          />
          <MenuItem icon="timer" label={t('class.title')} onTap={run(onToggleClass)} />
          {fullscreen.supported ? (
            <MenuItem
              icon={fullscreen.active ? 'minimize' : 'maximize'}
              label={fullscreen.active ? t('xo.fullscreenExit') : t('xo.fullscreen')}
              onTap={run(fullscreen.toggle)}
            />
          ) : null}
          <div className="xo-menu__sep" />
          <MenuItem icon="settings" label={t('xo.settings')} onTap={run(() => navigate('/settings'))} />
        </Popover>
      ) : null}
    </header>
  );
}

export default memo(WorkspaceHeader);
