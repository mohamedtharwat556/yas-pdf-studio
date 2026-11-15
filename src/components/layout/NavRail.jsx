import { memo } from 'react';
import { NavLink } from 'react-router-dom';
import Icon from '../ui/Icon';
import { useApp } from '../../app/providers/SettingsProvider';
import { NAV_GROUPS, NAV_ITEMS } from '../../app/navigation';

function NavRail() {
  const { t } = useApp();
  return (
    <nav className="shell__rail" aria-label={t('nav.menu')}>
      {NAV_GROUPS.map((group) => (
        <div className="shell__rail-group" key={group.id}>
          <span className="shell__rail-label">{t(group.labelKey)}</span>
          {NAV_ITEMS.filter((item) => item.group === group.id).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              aria-label={t(item.key)}
              className={({ isActive }) => `btn btn--ghost ${isActive ? 'btn--active' : ''}`}
              style={{ justifyContent: 'flex-start', width: '100%' }}
            >
              <Icon name={item.icon} size={24} />
              <span className="nav-label">{t(item.key)}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );
}

export default memo(NavRail);
