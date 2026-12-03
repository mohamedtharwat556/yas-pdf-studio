import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import Notice from '../../components/ui/Notice';
import Segmented from '../../components/ui/Segmented';
import StatusPill from '../../components/ui/StatusPill';
import Switch from '../../components/ui/Switch';
import { useApp } from '../../app/providers/SettingsProvider';
import useLibraryStats from '../../hooks/useLibraryStats';
import useShellStatus from '../../hooks/useShellStatus';
import { clearDocuments } from '../../services/db/documents';
import { readPersistenceStatus, readStorageEstimate } from '../../services/offline/shellStatus';
import { getInstallStatusSnapshot } from '../../services/offline/installStatus';
import { deviceSummary, readDeviceProfile } from '../../services/device/deviceProfile';
import { STATUS } from '../../services/diagnostics/status';
import { statusLabel } from '../../utils/statusLabel';
import { ENGINES } from '../../engines';
import { DEFAULT_SETTINGS, ERASER_SIZE_KEYS, FINGER_MODES, PALM_ERASE_LEVEL_KEYS, PEN_BACK_ACTIONS, PEN_TIP_DETECTS } from '../../services/db/settings';
import PenCalibration from './PenCalibration';
import TouchTester from './TouchTester';
import BackupSection from './BackupSection';
import { resetGuide } from '../home/FirstRunGuide';
import { useNavigate } from 'react-router-dom';
import { ActivationPanel, useLicense } from '../license/LicenseGate';
import { formatBytes, formatNumber } from '../../utils/format';
import { LANGUAGES } from '../../utils/i18n/dictionary';

const TOUCH_OPTIONS = ['compact', 'comfortable', 'large', 'xl'];
const TEXT_OPTIONS = ['small', 'normal', 'large', 'xlarge'];

function SettingBlock({ title, hint, children }) {
  return (
    <div className="field">
      <span className="field__label">{title}</span>
      {children}
      {hint ? <span className="field__hint">{hint}</span> : null}
    </div>
  );
}

function LicenseSection() {
  const { t } = useApp();
  const { license, refresh } = useLicense();
  return (
    <section className="card" id="license">
      <div className="card__title">
        <span className="card__icon">
          <Icon name="key" size={22} />
        </span>
        <h2>{t('license.title')}</h2>
      </div>
      {license?.state === 'trial' ? <p>{t('license.trialLeft', { n: license.daysLeft })}</p> : null}
      <ActivationPanel license={license} onActivated={refresh} />
    </section>
  );
}

function SettingsScreen() {
  const { t, locale, settings, update } = useApp();
  const library = useLibraryStats();
  const { shell, installApp } = useShellStatus();
  const [estimate, setEstimate] = useState(null);
  const [persist, setPersist] = useState(null);
  const [profile, setProfile] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const navigate = useNavigate();

  // Back to how the studio came: every preference except the language the teacher reads it in, so the
  // screen does not switch language under their finger. Documents, ink and the licence are not settings
  // and are left alone.
  const resetAll = useCallback(async () => {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      if (key === 'language') continue;
      await update(key, value);
    }
    setConfirmReset(false);
  }, [update]);

  const device = useMemo(() => deviceSummary(profile || {}, locale), [profile, locale]);

  const install = getInstallStatusSnapshot();
  // Same verdict as the diagnostics screen: a missing grant is board-dependent, not a missing API.
  const persistStatus = persist === true ? STATUS.SUPPORTED : persist === false ? STATUS.NEEDS_TESTING : STATUS.UNSUPPORTED;

  const refreshStorage = useCallback(async () => {
    setEstimate(await readStorageEstimate());
    setPersist(await readPersistenceStatus());
  }, []);

  useEffect(() => {
    refreshStorage();
  }, [refreshStorage]);

  // The device profile is read once per visit: a board does not change its operating system or lose disk
  // space while the settings screen is open, and the reader is a round trip to the main process.
  useEffect(() => {
    let alive = true;
    readDeviceProfile().then((value) => {
      if (alive) setProfile(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  const clearLibrary = useCallback(async () => {
    await clearDocuments();
    setConfirmClear(false);
    await library.refresh();
    await refreshStorage();
  }, [library, refreshStorage]);

  const cached = Boolean(shell?.precache?.found && shell.precache.entries > 0);

  return (
    <div className="screen screen--narrow">
      <header className="screen__head">
        <h1>{t('settings.title')}</h1>
        <p>{t('settings.body')}</p>
      </header>

      <section className="card">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="typography" size={22} />
          </span>
          <h2>{t('settings.appearance')}</h2>
        </div>

        <SettingBlock title={t('settings.language')}>
          <Segmented
            ariaLabel={t('settings.language')}
            value={settings.language}
            onChange={(value) => update('language', value)}
            options={Object.entries(LANGUAGES).map(([value, meta]) => ({ value, label: meta.label }))}
          />
        </SettingBlock>

        <SettingBlock title={t('settings.touch')} hint={t('settings.touchHint')}>
          <Segmented
            ariaLabel={t('settings.touch')}
            value={settings.touchTarget}
            onChange={(value) => update('touchTarget', value)}
            options={TOUCH_OPTIONS.map((value) => ({ value, label: t(`touch.${value}`) }))}
          />
        </SettingBlock>

        <SettingBlock title={t('settings.text')} hint={t('settings.textHint')}>
          <Segmented
            ariaLabel={t('settings.text')}
            value={settings.textScale}
            onChange={(value) => update('textScale', value)}
            options={TEXT_OPTIONS.map((value) => ({ value, label: t(`text.${value}`) }))}
          />
        </SettingBlock>

        <Switch
          checked={settings.highContrast}
          onChange={(value) => update('highContrast', value)}
          label={t('settings.contrast')}
          hint={t('settings.contrastHint')}
        />

      </section>

      {/* The pen and the palm are two different things on a board, so they are set in two places: the
          back of the pen writes or erases on purpose, the palm wipes as the hand rests. */}
      <section className="card" id="pen">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="pen" size={22} />
          </span>
          <h2>{t('settings.penCard')}</h2>
        </div>

        <SettingBlock title={t('settings.penBack')} hint={t('settings.penBackHint')}>
          <Segmented
            ariaLabel={t('settings.penBack')}
            value={settings.penBackAction}
            onChange={(value) => update('penBackAction', value)}
            options={PEN_BACK_ACTIONS.map((value) => ({ value, label: t(`penback.${value}`) }))}
          />
        </SettingBlock>

        <SettingBlock title={t('settings.penTip')} hint={t('settings.penTipHint')}>
          <Segmented
            ariaLabel={t('settings.penTip')}
            value={settings.penTipDetect === 'size' ? 'size' : 'button'}
            onChange={(value) => update('penTipDetect', value)}
            options={PEN_TIP_DETECTS.map((value) => ({ value, label: t(`pentip.${value}`) }))}
          />
          {settings.penTipDetect === 'size' ? (
            <PenCalibration
              t={t}
              current={Number(settings.penTipSize) || 0}
              onSave={(size) => update('penTipSize', size)}
            />
          ) : null}
        </SettingBlock>
        <SettingBlock
          title={t('settings.finger')}
          hint={settings.penTipDetect === 'size' ? t('settings.fingerLocked') : t('settings.fingerHint')}
        >
          <Segmented
            ariaLabel={t('settings.finger')}
            value={settings.penTipDetect === 'size' ? 'write' : settings.fingerMode === 'pan' ? 'pan' : 'write'}
            onChange={(value) => update('fingerMode', value)}
            options={FINGER_MODES.map((value) => ({ value, label: t(`finger.${value}`), disabled: settings.penTipDetect === 'size' && value === 'pan' }))}
          />
        </SettingBlock>

        <Switch
          checked={settings.shapeAssist === true}
          onChange={(value) => update('shapeAssist', value)}
          label={t('settings.shapeAssist')}
          hint={t('settings.shapeAssistHint')}
        />
        <Notice tone="info">{t('settings.penManualHint')}</Notice>
      </section>

      <section className="card" id="eraser">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="eraser" size={22} />
          </span>
          <h2>{t('settings.eraserCard')}</h2>
        </div>

        <SettingBlock title={t('ws.eraser.size')} hint={t('settings.eraserHint')}>
          <Segmented
            ariaLabel={t('ws.eraser.size')}
            value={settings.eraserSize || 'medium'}
            onChange={(value) => update('eraserSize', value)}
            options={ERASER_SIZE_KEYS.map((value) => ({ value, label: t(`ws.eraser.${value}`) }))}
          />
        </SettingBlock>

        <Switch
          checked={settings.palmErase === true}
          onChange={(value) => update('palmErase', value)}
          label={t('settings.palmErase')}
          hint={t('settings.palmEraseHint')}
        />

        {settings.palmErase === true ? (
          <SettingBlock title={t('settings.palmSensitivity')} hint={t('settings.palmSensitivityHint')}>
            <Segmented
              ariaLabel={t('settings.palmSensitivity')}
              value={settings.palmSensitivity}
              onChange={(value) => update('palmSensitivity', value)}
              options={PALM_ERASE_LEVEL_KEYS.map((value) => ({ value, label: t(`palm.${value}`) }))}
            />
          </SettingBlock>
        ) : null}

        <SettingBlock title={t('touchtest.title')} hint={t('touchtest.hint')}>
          <TouchTester t={t} settings={settings} />
        </SettingBlock>
      </section>

      <BackupSection t={t} onRestored={() => library.refresh?.()} />

      <section className="card">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="undo" size={22} />
          </span>
          <h2>{t('settings.reset')}</h2>
        </div>
        <p className="field__hint">{t('settings.resetHint')}</p>
        {confirmReset ? (
          <div className="row">
            <Button variant="danger" onClick={resetAll}>
              {t('settings.resetConfirm')}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmReset(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        ) : (
          <div className="row">
            <Button variant="outline" icon="undo" onClick={() => setConfirmReset(true)}>
              {t('settings.reset')}
            </Button>
            <Button
              variant="ghost"
              icon="help"
              onClick={() => {
                resetGuide();
                navigate('/');
              }}
            >
              {t('settings.showGuide')}
            </Button>
          </div>
        )}
      </section>

      <LicenseSection />

      {/* Storage, the device report, offline status and version numbers are for whoever looks after the
          board, not for the lesson. They stay one tap away, folded under "Advanced", together with the
          full diagnostics report. */}
      <details className="card settings__advanced">
        <summary className="settings__advanced-summary">
          <Icon name="settings" size={22} />
          <span>{t('settings.advanced')}</span>
        </summary>
        <p className="field__hint">{t('settings.advancedHint')}</p>
        <div className="screen__actions">
          <Button to="/diagnostics" variant="outline" icon="monitor">
            {t('nav.diagnostics')}
          </Button>
        </div>

      <section className="card">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="database" size={22} />
          </span>
          <h2>{t('settings.library')}</h2>
        </div>
        <div className="row">
          <span className="pill pill--unknown">
            {t('settings.libraryDocs')}: {library.error ? '—' : `${formatNumber(library.count, locale)} · ${formatBytes(library.bytes, locale)}`}
          </span>
          <span className="pill pill--unknown">
            {t('settings.librarySize')}: {estimate ? `${formatBytes(estimate.usage, locale)} / ${formatBytes(estimate.quota, locale)}` : '—'}
          </span>
          <span className="pill pill--unknown">
            {t('settings.deviceDiskFree')}: {device.disk || '—'}
          </span>
        </div>
        {library.error ? <Notice tone="error">{library.error}</Notice> : null}
        <div className="row">
          {confirmClear ? (
            <>
              <span style={{ fontWeight: 600 }}>{t('settings.clearConfirm')}</span>
              <Button variant="danger" icon="trash" onClick={clearLibrary}>
                {t('settings.clearLibrary')}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmClear(false)}>
                {t('common.cancel')}
              </Button>
            </>
          ) : (
            <Button variant="danger" icon="trash" onClick={() => setConfirmClear(true)} disabled={!library.count}>
              {t('settings.clearLibrary')}
            </Button>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="monitor" size={22} />
          </span>
          <h2>{t('settings.device')}</h2>
        </div>
        <ul className="list">
          <li className="list__row">
            <strong style={{ flex: '1 1 160px' }}>{t('diag.device.os')}</strong>
            <span className="card__meta" style={{ flex: '2 1 320px' }}>
              {device.os || '—'}
              {device.osNote ? ` · ${device.osNote}` : ''}
            </span>
          </li>
          <li className="list__row">
            <strong style={{ flex: '1 1 160px' }}>{t('diag.device.cpu')}</strong>
            <span className="card__meta" style={{ flex: '2 1 320px' }}>
              {device.cpu || '—'}
            </span>
          </li>
          <li className="list__row">
            <strong style={{ flex: '1 1 160px' }}>{t('diag.device.memory')}</strong>
            <span className="card__meta" style={{ flex: '2 1 320px' }}>
              {device.memory || '—'}
            </span>
          </li>
          <li className="list__row">
            <strong style={{ flex: '1 1 160px' }}>{t('diag.device.disk')}</strong>
            <span className="card__meta" style={{ flex: '2 1 320px' }}>
              {device.disk ? `${device.disk}${device.diskPath ? ` · ${device.diskPath}` : ''}` : '—'}
            </span>
          </li>
        </ul>
        <span className="field__hint">{t('settings.deviceHint')}</span>
      </section>

      <section className="card">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="download" size={22} />
          </span>
          <h2>{t('settings.platform')}</h2>
        </div>

        <div className="stack">
          <div className="row">
            <span style={{ minWidth: '220px' }}>{t('settings.offline')}</span>
            <StatusPill status={cached ? STATUS.SUPPORTED : STATUS.NEEDS_TESTING} label={cached ? t('home.status.shellReady') : t('home.status.shellNotYet')} />
            <span className="card__meta">{shell?.precache?.found ? `${shell.precache.entries} entries` : '—'}</span>
          </div>

          <div className="row">
            <span style={{ minWidth: '220px' }}>{t('settings.install')}</span>
            <StatusPill status={install.status} label={statusLabel(t, install.status)} />
            <span className="card__meta">{install.detail}</span>
          </div>

          <div className="row">
            <span style={{ minWidth: '220px' }}>{t('diag.storage.persist')}</span>
            <StatusPill
              status={persistStatus}
              label={statusLabel(t, persistStatus)}
            />
            <span className="card__meta">{persist === null ? 'StorageManager.persisted() unavailable' : `persisted(): ${String(persist)}`}</span>
          </div>

          <span className="field__hint">{t('settings.installHint')}</span>

          <div className="screen__actions">
            {install.canPrompt ? (
              <Button variant="primary" icon="download" onClick={installApp}>
                {t('settings.install')}
              </Button>
            ) : null}
            <Button variant="outline" icon="refresh" onClick={() => window.location.reload()}>
              {t('settings.reinstall')}
            </Button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="info" size={22} />
          </span>
          <h2>{t('settings.about')}</h2>
        </div>
        <div className="row">
          <span className="pill pill--unknown">
            {t('settings.phase')}: {t('app.phase')}
          </span>
          <span className="pill pill--unknown">
            {t('settings.build')}: v{__APP_VERSION__}
          </span>
        </div>
        <span className="field__label">{t('settings.renderers')}</span>
        <ul className="list">
          {ENGINES.map((engine) => (
            <li className="list__row" key={engine.id}>
              <strong style={{ flex: '1 1 160px' }}>{engine.label}</strong>
              <StatusPill status={engine.available ? STATUS.SUPPORTED : STATUS.UNSUPPORTED} label={engine.phase} />
              <span className="card__meta" style={{ flex: '1 1 240px' }}>
                {engine.note}
              </span>
            </li>
          ))}
        </ul>
        <p>{t('settings.renderersValue')}</p>
      </section>
      </details>
    </div>
  );
}

export default memo(SettingsScreen);
