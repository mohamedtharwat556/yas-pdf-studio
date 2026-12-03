import { useApp } from '../../app/providers/SettingsProvider';
import { ERASER_SIZE_KEYS, ERASER_SIZES } from '../../services/db/settings';

// The eraser's size and the palm wipe sit beside the colours, not three screens deep in Settings: a teacher
// who wants to take out one letter, or wipe half the board with the back of the hand, decides that in the
// middle of the lesson. The rings are drawn at their real proportions so the choice reads at a glance.
export default function EraserControls({ draw, enabled = true, labelClass = 'ws__sidebar-label' }) {
  const { t } = useApp();
  return (
    <>
      <span className={labelClass}>{t('ws.eraser.size')}</span>
      <div className="ws__erasers" role="group" aria-label={t('ws.eraser.size')}>
        {ERASER_SIZE_KEYS.map((key) => {
          const ring = Math.round(6 + (ERASER_SIZES[key] / ERASER_SIZES.xlarge) * 22);
          return (
            <button
              key={key}
              type="button"
              className="ws__eraser-size"
              aria-pressed={draw.eraserSize === key ? 'true' : 'false'}
              disabled={!enabled}
              title={t(`ws.eraser.${key}`)}
              onClick={() => draw.setEraserSize(key)}
            >
              <span className="ws__eraser-ring" style={{ inlineSize: `${ring}px`, blockSize: `${ring}px` }} />
              <span className="sr-only">{t(`ws.eraser.${key}`)}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="ws__palm-toggle"
        aria-pressed={draw.palmErase ? 'true' : 'false'}
        disabled={!enabled}
        title={t('settings.palmEraseHint')}
        onClick={draw.togglePalm}
      >
        <span className="ws__palm-dot" aria-hidden="true" />
        {t('ws.eraser.palm')}
      </button>
      <button
        type="button"
        className="ws__palm-toggle"
        aria-pressed={draw.shapeAssist ? 'true' : 'false'}
        disabled={!enabled}
        title={t('ws.shapes.hint')}
        onClick={draw.toggleShapeAssist}
      >
        <span className="ws__palm-dot" aria-hidden="true" />
        {t('ws.shapes.label')}
      </button>
    </>
  );
}
