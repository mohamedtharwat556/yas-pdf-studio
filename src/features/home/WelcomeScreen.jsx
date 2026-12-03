import { memo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import { useApp } from '../../app/providers/SettingsProvider';
import useResumeTarget from '../../hooks/useResumeTarget';
import FirstRunGuide, { guideSeen } from './FirstRunGuide';
import { createBlankBoard } from '../../services/files/pdfFiles';

const TILES = [
  { to: '/open', icon: 'filePlus', titleKey: 'home.tile.open.title', descKey: 'home.tile.open.desc' },
  { to: '/recent', icon: 'clock', titleKey: 'home.tile.recent.title', descKey: 'home.tile.recent.desc' },
  { to: '/workspace', icon: 'pen', titleKey: 'home.tile.workspace.title', descKey: 'home.tile.workspace.desc' },
  { to: '/settings', icon: 'settings', titleKey: 'home.tile.settings.title', descKey: 'home.tile.settings.desc' },
];

function WelcomeScreen() {
  const { t, tn } = useApp();
  const resume = useResumeTarget();
  const navigate = useNavigate();
  const [making, setMaking] = useState(false);
  const [showGuide, setShowGuide] = useState(() => !guideSeen());

  const openBlankBoard = async () => {
    setMaking(true);
    try {
      const record = await createBlankBoard(t('home.board.name'));
      navigate(`/workspace/${record.id}`);
    } catch {
      setMaking(false);
    }
  };

  return (
    <div className="screen">
      {showGuide ? <FirstRunGuide t={t} onDone={() => setShowGuide(false)} /> : null}
      <section className="home-hero">
        <h1 className="text-balance">{t('home.title')}</h1>
        <p className="text-balance">{t('home.body')}</p>
        <div className="home-hero__actions">
          <Button to="/open" variant="primary" size="wide" icon="filePlus">
            {t('home.cta.open')}
          </Button>
          <Button to="/recent" variant="outline" size="wide" icon="clock">
            {t('home.cta.recent')}
          </Button>
          <Button variant="outline" size="wide" icon="board" onClick={openBlankBoard} disabled={making} data-testid="blank-board">
            {t('home.cta.board')}
          </Button>
        </div>
      </section>

      {/* Offered before anything else: a teacher who closed the studio mid-lesson wants that sheet
          back, not a menu. The card only exists while the document it points at is still stored. */}
      {resume.target ? (
        <section className="card" aria-label={t('home.resume.title')}>
          <div className="card__title">
            <span className="card__icon">
              <Icon name="clock" size={22} />
            </span>
            <div className="stack" style={{ gap: 2, minWidth: 0 }}>
              <h2>{t('home.resume.title')}</h2>
              <span className="card__meta">{resume.target.document.name}</span>
            </div>
          </div>
          <p>{t('home.resume.body', { page: tn(resume.target.page) })}</p>
          <div className="screen__actions">
            <Button to={`/workspace/${resume.target.document.id}`} variant="primary" size="wide" icon="pen">
              {t('home.resume.action')}
            </Button>
          </div>
        </section>
      ) : null}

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

    </div>
  );
}

export default memo(WelcomeScreen);
