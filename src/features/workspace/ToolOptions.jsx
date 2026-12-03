import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import Icon from '../../components/ui/Icon';
import EraserControls from './EraserControls';
import { useApp } from '../../app/providers/SettingsProvider';

// The settings of the tool in hand, opened right beside it the moment it is picked: colour, the back of the
// pen and thickness for a pen, size and palm wipe for the eraser. The teacher never has to scroll the rail
// to find them, and the panel gets out of the way as soon as the pen touches the page.
export const TOOLS_WITH_OPTIONS = ['pen', 'highlighter', 'line', 'rectangle', 'ellipse', 'arrow', 'text', 'eraser'];
const BACK_TOOLS = ['pen', 'highlighter', 'line', 'rectangle', 'ellipse', 'arrow'];

function Swatches({ palette, current, onPick, label }) {
  return (
    <div className="ws__swatches" role="group" aria-label={label}>
      {palette.map((color) => (
        <button
          key={color}
          type="button"
          className={`ws__swatch${current === color ? ' ws__swatch--on' : ''}`}
          style={{ backgroundColor: color }}
          aria-pressed={current === color ? 'true' : 'false'}
          title={`${label} · ${color}`}
          onClick={() => onPick(color)}
        >
          <span className="sr-only">{color}</span>
        </button>
      ))}
    </div>
  );
}

export default function ToolOptions({ tool, anchor, draw, onClose }) {
  const { t, dir } = useApp();
  const ref = useRef(null);

  // A press anywhere else closes the panel without swallowing it, so the stroke that starts on the page is
  // drawn with the settings just chosen. Escape closes it too.
  useEffect(() => {
    const onDown = (event) => {
      if (ref.current?.contains(event.target)) return;
      if (event.target.closest?.('.ws__rail-btn')) return;
      onClose();
    };
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  if (!anchor || !TOOLS_WITH_OPTIONS.includes(tool)) return null;

  const rtl = (dir || document.documentElement.dir) === 'rtl';
  // Beside the button when there is room below it, pulled up when there is not, and never taller than the
  // space left — on a 540-pixel board the panel scrolls inside itself instead of running off the screen.
  const top = Math.max(8, Math.min(anchor.top, window.innerHeight - 430));
  const maxHeight = Math.max(160, window.innerHeight - top - 8);
  const style = rtl
    ? { top, maxHeight, right: Math.max(8, window.innerWidth - anchor.left + 8) }
    : { top, maxHeight, left: Math.max(8, anchor.right + 8) };
  const { style: penStyle, palette, widths, penBackAction } = draw;

  return createPortal(
    <div className="ws__tool-pop" ref={ref} style={style} role="dialog" aria-label={t(`ws.tool.${tool}`)} dir={rtl ? 'rtl' : 'ltr'}>
      <div className="ws__tool-pop-head">
        <strong>{t(`ws.tool.${tool}`)}</strong>
        <button type="button" className="ws__tool-pop-close" onClick={onClose} aria-label={t('common.close')}>
          <Icon name="close" size={18} />
        </button>
      </div>

      {tool === 'eraser' ? (
        <EraserControls draw={draw} labelClass="ws__quick-label" />
      ) : (
        <>
          <span className="ws__quick-label">{t('ws.tools.frontColor')}</span>
          <Swatches palette={palette} current={penStyle.color} onPick={(color) => draw.updateStyle({ color })} label={t('ws.tools.frontColor')} />

          {tool !== 'text' ? (
            <>
              <span className="ws__quick-label">{t('ws.tools.width')}</span>
              <div className="ws__widths ws__widths--row" role="group" aria-label={t('ws.tools.width')}>
                {widths.map((width) => (
                  <button
                    key={width}
                    type="button"
                    className="ws__width"
                    aria-pressed={penStyle.width === width ? 'true' : 'false'}
                    title={`${t('ws.tools.width')} · ${width}`}
                    onClick={() => draw.updateStyle({ width })}
                  >
                    <span
                      className="ws__width-dot"
                      style={{ backgroundColor: penStyle.color, blockSize: `${Math.max(3, Math.min(16, width + 1))}px` }}
                    />
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {BACK_TOOLS.includes(tool) ? (
            <div className="ws__back-box">
              <button
                type="button"
                className="ws__flip"
                aria-pressed={draw.manualBack ? 'true' : 'false'}
                onClick={draw.toggleManualBack}
                style={{ '--flip-color': draw.manualBack ? penStyle.altColor : penStyle.color }}
              >
                <span className="ws__flip-dot" aria-hidden="true" />
                {draw.manualBack ? t('ws.flip.on') : t('ws.flip.off')}
              </button>
              <span className="ws__quick-label">{t('ws.tools.backColor')}</span>
              <Swatches palette={palette} current={penStyle.altColor} onPick={(color) => draw.updateStyle({ altColor: color })} label={t('ws.tools.backColor')} />
              <span className="ws__pop-note">
                {penBackAction === 'color' ? t('ws.flip.hint') : t('ws.flip.hintAction')}{' '}
                <Link to="/settings#pen" onClick={onClose}>
                  {t('ws.flip.calibrate')}
                </Link>
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>,
    document.body
  );
}
