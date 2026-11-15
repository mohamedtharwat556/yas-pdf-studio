import { useCallback, useEffect, useState } from 'react';
import { FIT_MODES, clampZoom, fitScale, stepZoom } from '../engines/pdf';

const DEFAULT_GAP = 14;

function scaleFor({ mode, metrics, pageRef, containerWidth, containerHeight, gap }) {
  if (mode === FIT_MODES.exact) return null;
  const index = Math.max(0, Math.min(metrics.length - 1, (pageRef?.current || 1) - 1));
  const metric = metrics[index] || metrics[0];
  if (!metric || !containerWidth || !containerHeight) return null;
  return fitScale({
    mode,
    pageWidth: metric.width,
    pageHeight: metric.height,
    containerWidth,
    containerHeight,
    gap,
  });
}

export default function usePdfZoom({ metrics, pageRef, containerWidth, containerHeight, gap = DEFAULT_GAP }) {
  const [scale, setScaleState] = useState(1);
  const [fitMode, setFitMode] = useState(FIT_MODES.width);

  const fitTo = useCallback(
    (mode) => {
      setFitMode(mode);
      if (mode === FIT_MODES.exact) return;
      const next = scaleFor({ mode, metrics, pageRef, containerWidth, containerHeight, gap });
      if (next !== null) setScaleState(next);
    },
    [containerHeight, containerWidth, gap, metrics, pageRef]
  );

  // A chosen fit mode keeps following the container: rotating a board or leaving fullscreen must refit.
  useEffect(() => {
    const next = scaleFor({ mode: fitMode, metrics, pageRef, containerWidth, containerHeight, gap });
    if (next !== null) setScaleState(next);
    // metrics is intentionally re-read rather than depended on: page-to-page size changes keep the zoom.
  }, [fitMode, containerWidth, containerHeight, gap, metrics, pageRef]);

  const setScale = useCallback((value, { mode = FIT_MODES.exact } = {}) => {
    setFitMode(mode);
    setScaleState(clampZoom(value));
  }, []);

  const zoomBy = useCallback((direction) => {
    setFitMode(FIT_MODES.exact);
    setScaleState((current) => stepZoom(current, direction));
  }, []);

  const reset = useCallback(() => setScale(1), [setScale]);

  return {
    scale,
    fitMode,
    percent: Math.round(clampZoom(scale) * 100),
    zoomIn: () => zoomBy(1),
    zoomOut: () => zoomBy(-1),
    fitWidth: () => fitTo(FIT_MODES.width),
    fitPage: () => fitTo(FIT_MODES.page),
    actualSize: () => setScale(1),
    setScale,
    reset,
  };
}
