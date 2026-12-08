import { Suspense } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import BrandMark from '../ui/BrandMark';
import Icon from '../ui/Icon';
import { useApp } from '../../app/providers/SettingsProvider';

// The frame around every screen except the lesson: one blue bar with the name, two tabs and the language.
export default function AppShell() {
  const { t, lang, update } = useApp();
  return (
    <div className="xs">
      <header className="xs__top">
        <NavLink to="/" className="xs__brand">
          <BrandMark size={28} />
          <span>{t('app.name')}</span>
        </NavLink>
        <nav className="xs__tabs" aria-label={t('nav.menu')}>
          <NavLink to="/" end className={({ isActive }) => `xs__tab${isActive ? ' is-on' : ''}`}>
            <Icon name="home" size={22} />
            <span>{t('nav.home')}</span>
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => `xs__tab${isActive ? ' is-on' : ''}`}>
            <Icon name="settings" size={22} />
            <span>{t('nav.settings')}</span>
          </NavLink>
        </nav>
        <button type="button" className="xs__lang" onClick={() => update('language', lang === 'ar' ? 'en' : 'ar')} title={t('settings.language')}>
          <Icon name="globe" size={20} />
          <span>{lang === 'ar' ? 'EN' : 'ع'}</span>
        </button>
      </header>
      <main className="xs__main">
        <Suspense fallback={<div className="xh__empty">…</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
