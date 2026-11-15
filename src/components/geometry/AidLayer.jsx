import { useEffect, useRef, useState } from 'react';
import { PROTRACTOR_RADIUS_PT, RULER_CM, cmToPt, protractorMarks, rulerTicks } from '../../engines/geometry/overlays.js';

const RULER_BAND = 13;
const HANDLE_PX = 11;
const ROTATE_OFFSET = 26;

// The aid is drawn in page points, not screen pixels, so its centimetres are the centimetres of the sheet:
// at any zoom the ruler grows with the page and still measures the same thing.
function RulerShape({ length }) {
  const ticks = rulerTicks(RULER_CM);
  return (
    <g>
      <rect className="ink__aid-body" x={0} y={-RULER_BAND} width={length} height={RULER_BAND * 2} rx={2} />
      {ticks.map((tick) => (
        <g key={tick.mm}>
          <line
            className={`ink__aid-tick${tick.major ? ' ink__aid-tick--major' : ''}${tick.medium ? ' ink__aid-tick--medium' : ''}`}
            x1={tick.at}
            y1={-RULER_BAND}
            x2={tick.at}
            y2={-RULER_BAND + (tick.major ? 11 : tick.medium ? 8 : 5)}
          />
          {tick.major && tick.at > 0 && tick.at < length ? (
            <text className="ink__aid-label" x={tick.at} y={4} textAnchor="middle">
              {tick.label}
            </text>
          ) : null}
        </g>
      ))}
      <text className="ink__aid-label" x={length - 6} y={4} textAnchor="end">
        cm
      </text>
    </g>
  );
}

function ProtractorShape({ radius }) {
  const { marks } = protractorMarks(radius);
  return (
    <g>
      <path className="ink__aid-body" d={`M ${-radius} 0 A ${radius} ${radius} 0 0 1 ${radius} 0 Z`} />
      <line className="ink__aid-tick ink__aid-tick--major" x1={-radius} y1={0} x2={radius} y2={0} />
      {marks.map((mark) => (
        <g key={mark.degrees}>
          <line className={`ink__aid-tick${mark.major ? ' ink__aid-tick--major' : ''}`} x1={mark.from.x} y1={mark.from.y} x2={mark.to.x} y2={mark.to.y} />
          {mark.label ? (
            <text className="ink__aid-label" x={mark.label.at.x} y={mark.label.at.y + 3} textAnchor="middle">
              {mark.label.text}
            </text>
          ) : null}
        </g>
      ))}
      <circle className="ink__aid-pivot" cx={0} cy={0} r={2.5} />
    </g>
  );
}

export default function AidLayer({ aid, pageNumber, unit, toUser, onChange, onDismiss, interactive }) {
  const gestureRef = useRef(null);
  const cleanupRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  // A gesture that ends because the component went away must not leave listeners on the document.
  useEffect(() => () => cleanupRef.current?.(), []);

  if (!aid || aid.pageNumber !== pageNumber) return null;

  const end = () => {
    gestureRef.current = null;
    cleanupRef.current?.();
    cleanupRef.current = null;
    setDragging(false);
  };

  const start = (kind) => (event) => {
    // The aid answers for itself: a teacher who drags the ruler must not draw a pen stroke underneath it.
    event.stopPropagation();
    event.preventDefault();
    const point = toUser(event);
    if (!point) return;
    const gesture = { kind, start: point, origin: { x: aid.x, y: aid.y, angle: aid.angle } };
    gestureRef.current = gesture;
    setDragging(true);
    // The sheet's own svg sits under the pointer, so the rest of the gesture is followed on the document
    // rather than on this group: pointer capture is a hint a browser can decline, and a ruler that stops
    // moving halfway across the page is worse than one that never looked draggable.
    const move = (moveEvent) => {
      const current = gestureRef.current;
      if (!current) return;
      const at = toUser(moveEvent);
      if (!at) return;
      if (current.kind === 'move') {
        onChange({ x: current.origin.x + (at.x - current.start.x), y: current.origin.y + (at.y - current.start.y) });
        return;
      }
      const dx = at.x - current.origin.x;
      const dy = at.y - current.origin.y;
      if (Math.hypot(dx, dy) < 4) return;
      onChange({ angle: Math.atan2(dy, dx) });
    };
    const off = () => end();
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', off);
    document.addEventListener('pointercancel', off);
    cleanupRef.current = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', off);
      document.removeEventListener('pointercancel', off);
    };
  };

  const length = cmToPt(RULER_CM);
  const reach = unit(HANDLE_PX);
  const isProtractor = aid.kind === 'protractor';
  const radius = isProtractor ? PROTRACTOR_RADIUS_PT : length;
  const handleX = isProtractor ? radius * 0.55 : length + ROTATE_OFFSET;
  const grab = isProtractor
    ? { x: -radius - reach, y: -radius - reach, width: radius * 2 + reach * 2, height: radius + reach * 2 }
    : { x: -reach, y: -RULER_BAND - reach, width: length + reach * 2 + ROTATE_OFFSET, height: RULER_BAND * 2 + reach * 2 };

  return (
    <g
      className={`ink__aid ink__aid--${aid.kind}${interactive ? '' : ' ink__aid--static'}${dragging ? ' ink__aid--dragging' : ''}`}
      transform={`translate(${aid.x} ${aid.y}) rotate(${(aid.angle * 180) / Math.PI})`}
      onPointerDown={interactive ? start('move') : undefined}
      onDoubleClick={
        interactive
          ? (event) => {
              // A double tap is how a physical protractor gets swept off the board.
              event.stopPropagation();
              onDismiss();
            }
          : undefined
      }
    >
      {isProtractor ? <ProtractorShape radius={radius} /> : <RulerShape length={length} />}
      <rect className="ink__aid-grab" x={grab.x} y={grab.y} width={grab.width} height={grab.height} />
      <g className="ink__aid-rotator" onPointerDown={start('rotate')}>
        <line x1={handleX - (isProtractor ? 18 : ROTATE_OFFSET)} y1={0} x2={handleX} y2={0} vectorEffect="non-scaling-stroke" />
        <circle className="ink__aid-handle" cx={handleX} cy={0} r={reach} vectorEffect="non-scaling-stroke" />
      </g>
    </g>
  );
}
