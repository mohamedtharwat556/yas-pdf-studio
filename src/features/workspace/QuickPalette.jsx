import { useEffect, useRef, useState } from 'react';
import Icon from '../../components/ui/Icon';
import { useApp } from '../../app/providers/SettingsProvider';

// Colour and thickness are the two things a teacher changes mid-sentence, and once the rail becomes a
// wrapped strip on a phone they are a scroll away from the writing hand. This switch parks the same
// choices in the corner of the sheet beside the calculator's, so the change is one tap from where the
// hand already is, on any screen size.
function QuickPalette({ draw }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const { style, palette, widths } = draw;

  // A tap anywhere else dismisses the panel, and the dismiss swallows that tap so closing it does not also
  // put a mark on the page. Escape does the same for a keyboard.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (rootRef.current?.contains(event.target)) return;
      setOpen(false);
      // Let a toolbar button receive the same press that dismissed the palette. Only swallow presses on the
      // page itself, where passing through would start an unintended stroke under the closing gesture.
      if (event.target.closest?.('button, a, input, select, textarea, [role="button"], [role="link"]')) return;
      event.stopPropagation();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="ws__quick" ref={rootRef}>
      {open ? (
        <div className="ws__quick-panel" role="group" aria-label={t('ws.quick.tip')}>
          <span className="ws__quick-label">{t('ws.tools.color')}</span>
          <div className="ws__swatches" role="group" aria-label={t('ws.tools.color')}>
            {palette.map((color) => (
              <button
                key={color}
                type="button"
                className={`ws__swatch${style.color === color ? ' ws__swatch--on' : ''}`}
                style={{ backgroundColor: color }}
                aria-pressed={style.color === color ? 'true' : 'false'}
                title={color}
                onClick={() => draw.updateStyle({ color })}
              >
                <span className="sr-only">{color}</span>
              </button>
            ))}
          </div>
          <span className="ws__quick-label">{t('ws.tools.width')}</span>
          <div className="ws__widths" role="group" aria-label={t('ws.tools.width')}>
            {widths.map((width) => (
              <button
                key={width}
                type="button"
                className="ws__width"
                aria-pressed={style.width === width ? 'true' : 'false'}
                title={`${t('ws.tools.width')} · ${width}`}
                onClick={() => draw.updateStyle({ width })}
              >
                <span
                  className="ws__width-dot"
                  style={{ backgroundColor: style.color, blockSize: `${Math.max(3, Math.min(16, width + 1))}px` }}
                />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <button
        type="button"
        className="ws__fab"
        onClick={() => setOpen((value) => !value)}
        aria-label={t('ws.quick.tip')}
        aria-expanded={open}
        aria-pressed={open}
        title={t('ws.quick.tip')}
      >
        <span className="ws__quick-dot" style={{ backgroundColor: style.color }} aria-hidden="true" />
        <Icon name="palette" size={22} />
      </button>
    </div>
  );
}

export default QuickPalette;
