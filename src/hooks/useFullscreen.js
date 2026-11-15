import { useCallback, useEffect, useState } from 'react';

export default function useFullscreen(targetRef) {
  const [active, setActive] = useState(() => Boolean(document.fullscreenElement));
  const [error, setError] = useState(null);

  const supported =
    typeof document !== 'undefined' &&
    (typeof document.documentElement?.requestFullscreen === 'function' ||
      typeof document.documentElement?.webkitRequestFullscreen === 'function');

  useEffect(() => {
    const onChange = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);

  const enter = useCallback(async () => {
    const node = targetRef?.current;
    if (!node) return false;
    setError(null);
    try {
      if (typeof node.requestFullscreen === 'function') {
        await node.requestFullscreen({ navigationUI: 'hide' });
      } else if (typeof node.webkitRequestFullscreen === 'function') {
        node.webkitRequestFullscreen();
      } else {
        setError('unavailable');
        return false;
      }
      setActive(Boolean(document.fullscreenElement));
      return true;
    } catch (reason) {
      setError(reason?.message || 'blocked');
      return false;
    }
  }, [targetRef]);

  const exit = useCallback(async () => {
    setError(null);
    try {
      if (typeof document.exitFullscreen === 'function') {
        await document.exitFullscreen();
      } else if (typeof document.webkitExitFullscreen === 'function') {
        document.webkitExitFullscreen();
      }
    } catch (reason) {
      setError(reason?.message || 'blocked');
    } finally {
      setActive(Boolean(document.fullscreenElement));
    }
  }, []);

  const toggle = useCallback(() => (active ? exit() : enter()), [active, enter, exit]);

  return { active, supported, error, enter, exit, toggle };
}
