import { memo } from 'react';
import { Link } from 'react-router-dom';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import Notice from '../../components/ui/Notice';
import StatusPill from '../../components/ui/StatusPill';
import { useApp } from '../../app/providers/SettingsProvider';
import useLibraryStats from '../../hooks/useLibraryStats';
import useShellStatus from '../../hooks/useShellStatus';
import useOnlineStatus from '../../hooks/useOnlineStatus';
import { isStandaloneDisplay } from '../../utils/platform';
import { STATUS } from '../../services/diagnostics/status';
import { formatBytes, formatNumber } from '../../utils/format';

const TILES = [
  { to: '/open', icon: 'filePlus', titleKey: 'home.tile.open.title', descKey: 'home.tile.open.desc' },
  { to: '/recent', icon: 'clock', titleKey: 'home.tile.recent.title', descKey: 'home.tile.recent.desc' },
  { to: '/workspace', icon: 'pen', titleKey: 'home.tile.workspace.title', descKey: 'home.tile.workspace.desc' },
  { to: '/settings', icon: 'settings', titleKey: 'home.tile.settings.title', descKey: 'home.tile.settings.desc' },
  { to: '/diagnostics', icon: 'monitor', titleKey: 'home.tile.diagnostics.title', descKey: 'home.tile.diagnostics.desc' },
];

function WelcomeScreen() {
  const { t, locale } = useApp();
  const library = useLibraryStats();
  const { shell } = useShellStatus();
  const online = useOnlineStatus();

  const precache = shell?.precache;
  const cached = Boolean(precache?.found && precache.entries > 0);
  const standalone = isStandaloneDisplay();

  return (
    <div className="screen">
      <section className="home-hero">
        <span className="home-hero__eyebrow">{t('home.eyebrow')}</span>
        <h1 className="text-balance">{t('home.title')}</h1>
        <p className="text-balance">{t('home.body')}</p>
        <div className="home-hero__actions">
          <Button to="/open" variant="primary" size="wide" icon="filePlus">
            {t('home.cta.open')}
          </Button>
          <Button to="/recent" variant="outline" size="wide" icon="clock">
            {t('home.cta.recent')}
          </Button>
          <Button to="/workspace" variant="ghost" size="wide" icon="pen">
            {t('home.cta.workspace')}
          </Button>
        </div>
      </section>

      <section className="home-tiles" aria-label={t('nav.menu')}>
        {TILES.map((tile) => (
          <Link key={tile.to} to={tile.to} className="tile">
            <span className="tile__icon">
              <Icon name={tile.icon} size={26} />
            </span>
            <span className="tile__title">{t(tile.titleKey)}</span>
            <span className="tile__desc">{t(tile.descKey)}</span>
          </Link>
        ))}
      </section>

      <section className="card" aria-label={t('home.status.title')}>
        <div className="card__title">
          <span className="card__icon">
            <Icon name="layers" size={22} />
          </span>
          <h2>{t('home.status.title')}</h2>
        </div>
        <div className="grid-cards">
          <div className="card card--stat">
            <h3>{t('home.status.library')}</h3>
            <span className="stat__value">{library.loading ? '…' : library.error ? '—' : formatNumber(library.count, locale)}</span>
            {library.error ? <span className="card__meta">{library.error}</span> : <span className="card__meta">{formatBytes(library.bytes, locale)}</span>}
          </div>

          <div className="card card--stat">
            <h3>{t('home.status.shell')}</h3>
            <StatusPill
              status={cached ? STATUS.SUPPORTED : STATUS.NEEDS_TESTING}
              label={cached ? t('home.status.shellReady') : t('home.status.shellNotYet')}
            />
            <span className="card__meta">{precache?.found ? `${precache.entries} · ${precache.cacheName}` : '—'}</span>
          </div>

          <div className="card card--stat">
            <h3>{t('home.status.connectivity')}</h3>
            <StatusPill status={online ? STATUS.SUPPORTED : STATUS.NEEDS_TESTING} label={online ? t('common.online') : t('common.offline')} />
            <span className="card__meta">{shell ? `secure context: ${String(shell.secureContext)}` : '—'}</span>
          </div>

          <div className="card card--stat">
            <h3>{t('home.status.device')}</h3>
            <StatusPill
              status={standalone ? STATUS.SUPPORTED : STATUS.UNKNOWN}
              label={standalone ? t('diag.app.standalone') : t('status.needsTesting')}
            />
            <span className="card__meta">{t('home.status.deviceUnknown')}</span>
            <Button to="/diagnostics" variant="outline" icon="monitor">
              {t('nav.diagnostics')}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

export default memo(WelcomeScreen);
