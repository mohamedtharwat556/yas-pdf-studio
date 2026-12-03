import { useCallback, useRef, useState } from 'react';
import { PALM_ERASE_LEVELS } from '../../services/db/settings';

// A pad to try the board's touch before a lesson: put a finger, the pen or the flat of the hand on it and it
// says what the studio thinks touched it, using exactly the thresholds the page uses. When the palm does
// not erase on a board, this is where the teacher sees why — the board reports every contact as a point.
function sizeOf(event) {
  return Math.max(Number(event.width) || 0, Number(event.height) || 0);
}

function verdict(event, settings) {
  const size = sizeOf(event);
  if (event.pointerType === 'mouse') return 'mouse';
  const back = event.button === 5 || (event.buttons & 32) === 32;
  if (back) return 'back';
  const palmLimit = PALM_ERASE_LEVELS[settings.palmSensitivity] || PALM_ERASE_LEVELS.balanced;
  const bySize = settings.penTipDetect === 'size' && Number(settings.penTipSize) > 0 && event.pointerType === 'touch';
  const limit = bySize ? Math.max(palmLimit, Number(settings.penTipSize) * 1.8) : palmLimit;
  const wide = event.pointerType === 'touch' && (Number(event.width) || 0) >= limit && (Number(event.height) || 0) >= limit;
  if (wide) return settings.palmErase === true ? 'palm' : 'palmOff';
  if (bySize && size >= Number(settings.penTipSize)) return 'back';
  // With the pen measured by size, a narrow touch is the pen's tip (a finger looks the same and writes too).
  if (event.pointerType === 'pen' || bySize) return 'tip';
  return 'finger';
}

export default function TouchTester({ t, settings }) {
  const [reading, setReading] = useState(null);
  const [biggest, setBiggest] = useState(0);
  const downRef = useRef(false);

  const read = useCallback(
    (event) => {
      if (!downRef.current) return;
      const size = Math.round(sizeOf(event));
      setBiggest((prev) => Math.max(prev, size));
      setReading({ kind: verdict(event, settings), size, touch: event.pointerType === 'touch' });
    },
    [settings]
  );

  // Only a finger can show this: a pen tip is one point on every board, and a mouse has no size at all.
  const noSize = reading?.touch && biggest <= 1;

  return (
    <div className="touchtest">
      <div
        className={`touchtest__pad touchtest__pad--${reading?.kind || 'idle'}`}
        data-testid="touch-tester"
        onPointerDown={(event) => {
          downRef.current = true;
          setBiggest(0);
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // The pointer already left; the reading simply stops.
          }
          read(event);
        }}
        onPointerMove={read}
        onPointerUp={() => {
          downRef.current = false;
        }}
        onPointerCancel={() => {
          downRef.current = false;
        }}
      >
        <strong>{reading ? t(`touchtest.kind.${reading.kind}`) : t('touchtest.idle')}</strong>
        {reading ? <span>{t('touchtest.size', { n: biggest })}</span> : null}
      </div>
      {noSize ? <p className="field__hint touchtest__warn">{t('touchtest.noSize')}</p> : null}
    </div>
  );
}
