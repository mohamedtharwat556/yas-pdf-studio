import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { captureAnchor, dominantPage, scrollForAnchor, scrollForPage, visibleRange } from '../engines/pdf';

export default function usePdfScroll({ container, layout, viewportHeight = 0, overscanPages = 2 }) {
  const [scrollTop, setScrollTop] = useState(0);
  const frameRef = useRef(0);

  const measure = useCallback(() => {
    if (!container) return;
    setScrollTop((current) => (current === container.scrollTop ? current : container.scrollTop));
  }, [container]);

  useEffect(() => {
    if (!container) return undefined;

    const onScroll = () => {
      if (frameRef.current) return;
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = 0;
        measure();
      });
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    measure();
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    };
  }, [container, measure]);

  // A shorter layout can clamp the browser's offset without firing a scroll event.
  useEffect(() => {
    if (container) setScrollTop(container.scrollTop);
  }, [container, layout]);

  const range = useMemo(
    () => visibleRange(layout, scrollTop, viewportHeight, overscanPages),
    [layout, scrollTop, viewportHeight, overscanPages]
  );

  const currentPage = useMemo(() => dominantPage(layout, scrollTop, viewportHeight), [layout, scrollTop, viewportHeight]);

  const scrollTo = useCallback(
    (top, behavior = 'auto') => {
      if (!container) return;
      container.scrollTo({ top: Math.max(0, top), behavior });
      // The browser clamps an instant jump to the scrollable range, so the clamped value is the truth.
      const applied = behavior === 'auto' ? container.scrollTop : top;
      setScrollTop((current) => (current === applied ? current : applied));
    },
    [container]
  );

  const scrollToPage = useCallback(
    (pageNumber, { center = false } = {}) => {
      scrollTo(scrollForPage(layout, pageNumber, { center, viewportHeight }));
    },
    [layout, scrollTo, viewportHeight]
  );

  // A zoomed page is taller than the viewport, so PageDown has to step the viewport rather than the page.
  const scrollByViewport = useCallback(
    (direction) => {
      if (!container) return;
      const top = container.scrollTop + direction * Math.max(1, viewportHeight * 0.9);
      const max = Math.max(0, container.scrollHeight - container.clientHeight);
      scrollTo(Math.min(max, Math.max(0, top)));
    },
    [container, scrollTo, viewportHeight]
  );

  const anchorNow = useCallback(() => captureAnchor(layout, scrollTop, viewportHeight), [layout, scrollTop, viewportHeight]);

  const applyAnchor = useCallback(
    (anchor) => {
      if (!anchor) return;
      scrollTo(scrollForAnchor(layout, anchor));
    },
    [layout, scrollTo]
  );

  return useMemo(
    () => ({ scrollTop, range, currentPage, scrollTo, scrollToPage, scrollByViewport, anchorNow, applyAnchor, measure }),
    [scrollTop, range, currentPage, scrollTo, scrollToPage, scrollByViewport, anchorNow, applyAnchor, measure]
  );
}
