import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// A menu that drops from the button that opened it, the way every PDF reader does it. It closes on a press
// anywhere else or on Escape, and it is kept inside the screen on both sides.
export default function Popover({ anchor, onClose, children, className = '', width = 280 }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const w = Math.min(width, vw - 16);
    const rtl = document.documentElement.dir === 'rtl';
    let left = rtl ? rect.right - w : rect.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const top = rect.bottom + 6;
    setPos({ left, top, width: w, maxHeight: Math.max(160, window.innerHeight - top - 12) });
  }, [anchor, width]);

  useEffect(() => {
    const onDown = (event) => {
      if (ref.current?.contains(event.target)) return;
      if (anchor?.contains(event.target)) return;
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
  }, [anchor, onClose]);

  if (!anchor || !pos) return null;
  return createPortal(
    <div ref={ref} className={`xo-pop ${className}`} style={pos} dir={document.documentElement.dir}>
      {children}
    </div>,
    document.body
  );
}

// A button that answers the moment the finger or pen lifts, instead of waiting for the browser's click,
// which some boards delay or drop when the touch moves a little. A keyboard still works through click.
export function TapButton({ onTap, disabled, className = '', children, ...rest }) {
  const downRef = useRef(false);
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      onPointerDown={(event) => {
        if (event.button > 0) return;
        downRef.current = true;
      }}
      onPointerLeave={() => {
        downRef.current = false;
      }}
      onPointerUp={(event) => {
        if (!downRef.current) return;
        downRef.current = false;
        event.preventDefault();
        if (!disabled) onTap?.(event);
      }}
      onClick={(event) => {
        if (event.detail === 0 && !disabled) onTap?.(event);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
