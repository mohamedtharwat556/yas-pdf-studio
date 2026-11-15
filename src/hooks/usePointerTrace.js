import { useCallback, useEffect, useRef, useState } from 'react';

const PALETTE = ['#0f4c81', '#b02020', '#1c7c4c', '#8a5a06', '#5b3a8a', '#0d7a7a'];
const STATS_FLUSH_MS = 120;

const EMPTY_STATS = {
  active: 0,
  maxConcurrent: 0,
  samples: 0,
  coalescedSamples: 0,
  types: [],
  events: [],
  pressureMin: null,
  pressureMax: null,
  coarseSeen: false,
  touchEvents: 0,
};

function freshCounters() {
  return { ...EMPTY_STATS, types: new Set(), events: new Set() };
}

function strokeWidthFor(event) {
  const width = Math.max(event.width || 0, 0) * 0.3;
  const pressure = Number.isFinite(event.pressure) ? event.pressure : 0.3;
  return Math.max(1.5, width + 2 + pressure * 8);
}

export default function usePointerTrace() {
  const canvasRef = useRef(null);
  const activeRef = useRef(new Map());
  const strokesRef = useRef([]);
  const countersRef = useRef(freshCounters());
  const flushTimerRef = useRef(0);
  const lastFlushRef = useRef(0);
  const [stats, setStats] = useState(EMPTY_STATS);

  const context = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return null;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    return ctx;
  }, []);

  const repaint = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = context();
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const stroke of strokesRef.current) {
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.globalAlpha = stroke.alpha;
      for (let index = 1; index < stroke.points.length; index += 1) {
        const from = stroke.points[index - 1];
        const to = stroke.points[index];
        ctx.beginPath();
        ctx.lineWidth = (from.w + to.w) / 2;
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
      }
      if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke.points[0].x, stroke.points[0].y, stroke.points[0].w / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }, [context]);

  const flush = useCallback(() => {
    const raw = countersRef.current;
    lastFlushRef.current = Date.now();
    setStats({
      active: raw.active,
      maxConcurrent: raw.maxConcurrent,
      samples: raw.samples,
      coalescedSamples: raw.coalescedSamples,
      types: [...raw.types],
      events: [...raw.events],
      pressureMin: raw.pressureMin,
      pressureMax: raw.pressureMax,
      coarseSeen: raw.coarseSeen,
      touchEvents: raw.touchEvents,
    });
  }, []);

  const scheduleFlush = useCallback(() => {
    const elapsed = Date.now() - lastFlushRef.current;
    if (elapsed >= STATS_FLUSH_MS) {
      flush();
      return;
    }
    if (flushTimerRef.current) return;
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = 0;
      flush();
    }, STATS_FLUSH_MS - elapsed);
  }, [flush]);

  const sizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      repaint();
    }
  }, [repaint]);

  useEffect(() => {
    sizeCanvas();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sizeCanvas) : null;
    if (observer && canvasRef.current) observer.observe(canvasRef.current);
    window.addEventListener('resize', sizeCanvas);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', sizeCanvas);
      clearTimeout(flushTimerRef.current);
    };
  }, [sizeCanvas]);

  const record = useCallback((event) => {
    const raw = countersRef.current;
    raw.events.add(event.type);
    raw.types.add(event.pointerType);
    if (event.pointerType === 'touch' || event.pointerType === 'pen') raw.coarseSeen = true;
    if (Number.isFinite(event.pressure)) {
      raw.pressureMin = raw.pressureMin === null ? event.pressure : Math.min(raw.pressureMin, event.pressure);
      raw.pressureMax = raw.pressureMax === null ? event.pressure : Math.max(raw.pressureMax, event.pressure);
    }
  }, []);

  const appendPoint = useCallback((stroke, event) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const point = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      w: strokeWidthFor(event),
    };
    const previous = stroke.points[stroke.points.length - 1];
    stroke.points.push(point);
    countersRef.current.samples += 1;

    const ctx = context();
    if (!ctx) return;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.globalAlpha = stroke.alpha;
    if (previous) {
      ctx.beginPath();
      ctx.lineWidth = (previous.w + point.w) / 2;
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(point.x, point.y, point.w / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }, [context]);

  const onPointerDown = useCallback(
    (event) => {
      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        /* capture is refused for pointers that already ended */
      }
      const stroke = {
        color: PALETTE[strokesRef.current.length % PALETTE.length],
        alpha: event.pointerType === 'pen' ? 1 : 0.9,
        points: [],
      };
      activeRef.current.set(event.pointerId, stroke);
      strokesRef.current.push(stroke);
      countersRef.current.active = activeRef.current.size;
      countersRef.current.maxConcurrent = Math.max(countersRef.current.maxConcurrent, activeRef.current.size);
      record(event);
      appendPoint(stroke, event);
      scheduleFlush();
    },
    [appendPoint, record, scheduleFlush]
  );

  const onPointerMove = useCallback(
    (event) => {
      const stroke = activeRef.current.get(event.pointerId);
      if (!stroke) return;
      event.preventDefault();
      const coalesced = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : null;
      if (coalesced && coalesced.length > 1) {
        countersRef.current.coalescedSamples += coalesced.length;
        for (const sample of coalesced) appendPoint(stroke, sample);
      } else {
        appendPoint(stroke, event);
      }
      record(event);
      scheduleFlush();
    },
    [appendPoint, record, scheduleFlush]
  );

  const endPointer = useCallback(
    (event) => {
      if (!activeRef.current.has(event.pointerId)) return;
      record(event);
      activeRef.current.delete(event.pointerId);
      countersRef.current.active = activeRef.current.size;
      flush();
    },
    [flush, record]
  );

  const onTouchStart = useCallback(
    (event) => {
      countersRef.current.touchEvents += 1;
      countersRef.current.events.add(event.type);
      scheduleFlush();
    },
    [scheduleFlush]
  );

  const clear = useCallback(() => {
    activeRef.current.clear();
    strokesRef.current = [];
    countersRef.current = freshCounters();
    const canvas = canvasRef.current;
    const ctx = context();
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    flush();
  }, [context, flush]);

  return {
    canvasRef,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endPointer,
      onPointerCancel: endPointer,
      onPointerLeave: endPointer,
      onTouchStart,
    },
    stats,
    clear,
    hasOutput: stats.samples > 0,
  };
}
