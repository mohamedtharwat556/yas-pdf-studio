import { useCallback, useRef, useState } from 'react';
import { PALM_ERASE_LEVELS } from '../../services/db/settings';

// A pad to try the board's touch before a lesson: put a finger, the pen or the flat of the hand on it and it
// says what the studio thinks touched it, using exactly the rules the page uses. Under the verdict, one small
// line shows what the board itself reported (type, buttons, size, how many points, whether it cancelled), so
// a photo of this pad is enough to tell why the back of a pen or a palm misbehaves on a new board.
const PALM_CLUSTER_PX = 150;

function sizeOf(event) {
  return Math.max(Number(event.width) || 0, Number(event.height) || 0);
}

function verdict(event, settings, cluster) {
  const size = sizeOf(event);
  if (event.pointerType === 'mouse') return 'mouse';
  if (cluster) return 'palm';
  const back = event.button === 5 || (event.buttons & 32) === 32;
  if (back) return 'back';
  const palmLimit = PALM_ERASE_LEVELS[settings.palmSensitivity] || PALM_ERASE_LEVELS.balanced;
  const bySize = settings.penTipDetect === 'size' && Number(settings.penTipSize) > 0 && event.pointerType === 'touch';
  const limit = bySize ? Math.max(palmLimit, Number(settings.penTipSize) * 2.4) : palmLimit;
  const wide = event.pointerType === 'touch' && (Number(event.width) || 0) >= limit && (Number(event.height) || 0) >= limit;
  if (wide) return 'palm';
  if (bySize && size >= Number(settings.penTipSize)) return 'back';
  // With the pen measured by size, a narrow touch is the pen's tip (a finger looks the same and writes too).
  if (event.pointerType === 'pen' || bySize) return 'tip';
  return 'finger';
}

export default function TouchTester({ t, settings }) {
  const [reading, setReading] = useState(null);
  const [biggest, setBiggest] = useState(0);
  const [raw, setRaw] = useState('');
  const pointsRef = useRef(new Map());
  const maxPointsRef = useRef(0);
  const cancelledRef = useRef(false);

  const clustered = () => {
    const list = [...pointsRef.current.values()].filter((p) => p.type === 'touch');
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y) <= PALM_CLUSTER_PX) return true;
      }
    }
    return false;
  };

  const read = useCallback(
    (event) => {
      if (!pointsRef.current.has(event.pointerId)) return;
      pointsRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY, type: event.pointerType });
      maxPointsRef.current = Math.max(maxPointsRef.current, pointsRef.current.size);
      const size = Math.round(sizeOf(event));
      setBiggest((prev) => Math.max(prev, size));
      setReading({ kind: verdict(event, settings, clustered()), size, touch: event.pointerType === 'touch' });
      setRaw(
        `${event.pointerType} · button ${event.button} · buttons ${event.buttons} · ${Math.round(event.width || 0)}×${Math.round(event.height || 0)} · ` +
          `pressure ${Number(event.pressure || 0).toFixed(2)} · points ${maxPointsRef.current}${cancelledRef.current ? ' · CANCEL' : ''}`
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings]
  );

  const lift = (event, cancelled) => {
    pointsRef.current.delete(event.pointerId);
    if (cancelled) {
      cancelledRef.current = true;
      setRaw((line) => (line.includes('CANCEL') ? line : `${line} · CANCEL`));
    }
  };

  // Only a finger can show this: a pen tip is one point on every board, and a mouse has no size at all.
  const noSize = reading?.touch && biggest <= 1 && maxPointsRef.current < 2;

  return (
    <div className="touchtest">
      <div
        className={`touchtest__pad touchtest__pad--${reading?.kind || 'idle'}`}
        data-testid="touch-tester"
        style={{ touchAction: 'none' }}
        onPointerDown={(event) => {
          if (pointsRef.current.size === 0) {
            setBiggest(0);
            maxPointsRef.current = 0;
            cancelledRef.current = false;
          }
          pointsRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY, type: event.pointerType });
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // The pointer already left; the reading simply stops.
          }
          read(event);
        }}
        onPointerMove={read}
        onPointerUp={(event) => lift(event, false)}
        onPointerCancel={(event) => lift(event, true)}
      >
        <strong>{reading ? t(`touchtest.kind.${reading.kind}`) : t('touchtest.idle')}</strong>
        {reading ? <span>{t('touchtest.size', { n: biggest })}</span> : null}
        {raw ? (
          <span className="touchtest__raw" dir="ltr">
            {raw}
          </span>
        ) : null}
      </div>
      {noSize ? <p className="field__hint touchtest__warn">{t('touchtest.noSize')}</p> : null}
    </div>
  );
}
