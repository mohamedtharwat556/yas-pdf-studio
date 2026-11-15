import { useCallback, useEffect, useRef, useState } from 'react';

export default function useElementSize(target) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const frameRef = useRef(0);

  const measure = useCallback(() => {
    if (!target) return;
    const next = { width: target.clientWidth, height: target.clientHeight };
    setSize((current) => (current.width === next.width && current.height === next.height ? current : next));
  }, [target]);

  useEffect(() => {
    if (!target) return undefined;
    measure();

    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => {
        if (frameRef.current) return;
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = 0;
          measure();
        });
      });
      observer.observe(target);
    } else {
      window.addEventListener('resize', measure);
    }

    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      if (observer) observer.disconnect();
      else window.removeEventListener('resize', measure);
    };
  }, [target, measure]);

  return { ...size, measure };
}
