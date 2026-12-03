import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import Notice from '../../components/ui/Notice';
import { useApp } from '../../app/providers/SettingsProvider';
import { activate, readLicense } from '../../services/license/license';
import { checkForUpdate } from '../../services/update/updateCheck';

// The seller's WhatsApp (01101267185, Egypt): the lock screen opens a chat with the device id already typed.
const SELLER_WHATSAPP = '201101267185';

const LicenseContext = createContext({ license: null, refresh: () => {} });

export function useLicense() {
  return useContext(LicenseContext);
}

// The device id, a copy button and the box the code is pasted into. The same panel is the lock screen when
// the trial is over and a section of Settings while it is still running.
export function ActivationPanel({ license, onActivated }) {
  const { t } = useApp();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(license?.deviceId || '');
      setResult('copied');
    } catch {
      setResult(null);
    }
  };

  const submit = async () => {
    setBusy(true);
    const ok = await activate(code);
    setBusy(false);
    setResult(ok ? 'ok' : 'bad');
    if (ok) onActivated?.();
  };

  if (license?.state === 'licensed') {
    return <Notice tone="info">{t('license.licensed')}</Notice>;
  }

  return (
    <div className="lic__panel">
      <div className="lic__device">
        <span className="lic__label">{t('license.deviceId')}</span>
        <code className="lic__id" dir="ltr">
          {license?.deviceId || '…'}
        </code>
        <Button variant="outline" onClick={copy}>
          {t('license.copy')}
        </Button>
      </div>
      <p className="lic__hint">{t('license.howTo')}</p>
      {license?.deviceId ? (
        <Button
          variant="outline"
          icon="arrowRight"
          href={`https://wa.me/${SELLER_WHATSAPP}?text=${encodeURIComponent(t('license.whatsappText', { id: license.deviceId }))}`}
          target="_blank"
          rel="noreferrer"
        >
          {t('license.whatsapp')}
        </Button>
      ) : null}
      <textarea
        className="lic__code"
        dir="ltr"
        rows={3}
        value={code}
        onChange={(event) => {
          setCode(event.target.value);
          setResult(null);
        }}
        placeholder="YAS-…"
        spellCheck={false}
      />
      <Button variant="primary" icon="key" onClick={submit} disabled={busy || code.trim().length < 8}>
        {t('license.activate')}
      </Button>
      {result === 'bad' ? <Notice tone="error">{t('license.bad')}</Notice> : null}
      {result === 'copied' ? <Notice tone="info">{t('license.copied')}</Notice> : null}
    </div>
  );
}

// Wraps the whole app: during the trial a slim bar counts the days down; once it is over the studio is
// replaced by the activation screen until a valid code is entered. A development build is never locked.
export default function LicenseGate({ children }) {
  const { t } = useApp();
  const [license, setLicense] = useState(null);
  const [update, setUpdate] = useState(null);

  // A newer release on GitHub shows as a thin bar with a download link; checked once a day when online.
  useEffect(() => {
    let alive = true;
    const run = () =>
      checkForUpdate(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0').then((found) => {
        if (alive) setUpdate(found);
      });
    run();
    window.addEventListener('online', run);
    return () => {
      alive = false;
      window.removeEventListener('online', run);
    };
  }, []);

  const refresh = useCallback(() => {
    readLicense()
      .then(setLicense)
      .catch(() => setLicense({ state: 'trial', daysLeft: 0, msLeft: 0, deviceId: null }));
  }, []);

  useEffect(() => {
    refresh();
    // A board left on overnight still locks when the trial runs out.
    const id = setInterval(refresh, 15 * 60 * 1000);
    // Coming back to the studio (a board woken from sleep, another app closed) reads it again at once.
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  // The trial never ends in front of a class. A studio that opens after the trial is over is locked at
  // once; one that runs out while the teacher is inside a lesson stays open until they leave the lesson
  // (back to the home screen, the library or Settings), and locks there.
  const { pathname } = useLocation();
  const inLesson = pathname.startsWith('/workspace');
  const firstReadRef = useRef(null);
  if (license && firstReadRef.current === null) firstReadRef.current = license.state;
  const expired = license?.state === 'expired' && !import.meta.env.DEV;
  const locked = expired && (firstReadRef.current === 'expired' || !inLesson);
  const lastDay = license?.state === 'trial' && license.msLeft < 24 * 60 * 60 * 1000;
  const graceful = expired && !locked;

  return (
    <LicenseContext.Provider value={{ license, refresh }}>
      {graceful ? (
        <div className="lic__bar lic__bar--urgent" role="alert">
          <Icon name="key" size={16} />
          <span>{t('license.endedInLesson')}</span>
        </div>
      ) : license?.state === 'trial' ? (
        <div className={`lic__bar${lastDay ? ' lic__bar--urgent' : ''}`} role={lastDay ? 'alert' : 'status'}>
          <Icon name="key" size={16} />
          <span>{lastDay ? t('license.lastDay') : t('license.trialLeft', { n: license.daysLeft })}</span>
          <a href="/settings#license" className="lic__bar-link">
            {t('license.activate')}
          </a>
        </div>
      ) : null}
      {update && !locked ? (
        <div className="lic__bar lic__bar--update" role="status" data-testid="update-bar">
          <Icon name="download" size={16} />
          <span>{t('update.available', { v: update.version })}</span>
          <a href={update.url} target="_blank" rel="noreferrer" className="lic__bar-link">
            {t('update.download')}
          </a>
          <button type="button" className="lic__bar-close" aria-label={t('common.close')} onClick={() => setUpdate(null)}>
            ×
          </button>
        </div>
      ) : null}
      {locked ? (
        <main className="lic__lock">
          <div className="lic__card">
            <h1>
              <Icon name="key" size={26} /> {t('license.expiredTitle')}
            </h1>
            <p>{t('license.expiredBody')}</p>
            <ActivationPanel license={license} onActivated={refresh} />
          </div>
        </main>
      ) : (
        children
      )}
    </LicenseContext.Provider>
  );
}
