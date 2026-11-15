import { memo } from 'react';
import { Link } from 'react-router-dom';
import BrandMark from '../ui/BrandMark';
import Icon from '../ui/Icon';
import { useApp } from '../../app/providers/SettingsProvider';

function ConnectivityChip({ online, label }) {
  return (
    <span className={`pill ${online ? 'pill--supported' : 'pill--attention'}`}>
      <Icon name={online ? 'wifi' : 'wifiOff'} size={18} />
      {label}
    </span>
  );
}

function TopBar({ online }) {
  const { t, lang, update } = useApp();
  const nextLanguage = lang === 'ar' ? 'en' : 'ar';
  return (
    <header className="shell__topbar">
      <Link to="/" className="shell__brand" style={{ textDecoration: 'none', color: 'inherit' }}>
        <span className="shell__brand-mark">
          <BrandMark size={24} />
        </span>
        <span className="shell__brand-text">
          <span className="shell__brand-name">{t('app.name')}</span>
          <span className="shell__brand-sub">{t('app.tagline')}</span>
        </span>
      </Link>
      <span className="shell__spacer" />
      <ConnectivityChip online={online} label={online ? t('common.online') : t('common.offline')} />
      <span className="pill pill--unknown">{t('app.phase')}</span>
      <button
        type="button"
        className="btn btn--outline"
        onClick={() => update('language', nextLanguage)}
        title={t('settings.language')}
      >
        <Icon name="globe" size={22} />
        <span>{lang === 'ar' ? 'EN' : 'ع'}</span>
      </button>
    </header>
  );
}

export default memo(TopBar);
