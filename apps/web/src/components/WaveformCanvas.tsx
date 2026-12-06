/**
 * WaveformCanvas: one `<canvas aria-hidden="true">` for bedside monitor traces.
 * Feature: bedside-monitor
 *
 * The markup depends only on the layout props (Req 3.8): the `width` and
 * `height` attributes come from `widthCss` and `heightCss`, and the element is
 * `width: 100%` of its container, so it never forces a horizontal scroll
 * (Req 5.10). The container width and `devicePixelRatio` are read in effects
 * only. The canvas is drawn in device pixels: the row geometry is scaled by
 * the same ratio, so on a dpr 2 screen the rows still fill the whole height.
 */

'use client';

import { useEffect, useRef, useState } from 'react';
import type { TraceEngine } from '@/lib/traceEngine';
import type { TraceDrawContext, TraceLayout, TraceRowLayout } from '@/lib/traceDraw';
import { drawTraces, shouldRedraw, shouldAnimate } from '@/lib/traceDraw';
import { MONITOR_BG } from '@/lib/monitorTheme';

export interface WaveformCanvasProps {
  engine?: TraceEngine;
  /** Row geometry in CSS px. Pass a module constant so the drawing loop does not restart on every render. */
  rows: readonly TraceRowLayout[];
  /** Initial width in CSS px, used until the container width is known. */
  widthCss: number;
  heightCss: number;
  reducedMotion: boolean;
}

/** Wraps a 2D context so it matches `TraceDrawContext`. */
function drawContextFor(ctx: CanvasRenderingContext2D, width: number, height: number): TraceDrawContext {
  return {
    canvas: { width, height },
    clearRect: ctx.clearRect.bind(ctx),
    fillRect: ctx.fillRect.bind(ctx),
    beginPath: ctx.beginPath.bind(ctx),
    moveTo: ctx.moveTo.bind(ctx),
    lineTo: ctx.lineTo.bind(ctx),
    stroke: ctx.stroke.bind(ctx),
    get strokeStyle() {
      return ctx.strokeStyle as string;
    },
    set strokeStyle(value: string) {
      ctx.strokeStyle = value;
    },
    get fillStyle() {
      return ctx.fillStyle as string;
    },
    set fillStyle(value: string) {
      ctx.fillStyle = value;
    },
    get lineWidth() {
      return ctx.lineWidth;
    },
    set lineWidth(value: number) {
      ctx.lineWidth = value;
    },
  };
}

export function WaveformCanvas({ engine, rows, widthCss, heightCss, reducedMotion }: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Measured CSS width and device-pixel ratio; both are set in effects only.
  const [cssWidth, setCssWidth] = useState(widthCss);
  const [dpr, setDpr] = useState(1);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => {
      const w = canvas.clientWidth;
      setCssWidth(w > 0 ? w : widthCss);
      setDpr(window.devicePixelRatio || 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [widthCss]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const pxWidth = Math.max(1, Math.round(cssWidth * dpr));
    const pxHeight = Math.max(1, Math.round(heightCss * dpr));
    if (canvas.width !== pxWidth) canvas.width = pxWidth;
    if (canvas.height !== pxHeight) canvas.height = pxHeight;

    // Draw nothing when getContext('2d') is null (Req 2.11).
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Round joins: with the default miter join, the tip of a one-column R wave
    // overshoots by up to 10 line widths, more on some beats than others.
    // Set after the size, because setting the size resets the context state.
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const mode: TraceLayout['mode'] = reducedMotion ? 'strip' : 'sweep';
    const layout: TraceLayout = {
      width: pxWidth,
      height: pxHeight,
      background: MONITOR_BG,
      rows: rows.map((row) => ({ ...row, y: row.y * dpr, height: row.height * dpr })),
      mode,
    };
    const drawContext = drawContextFor(ctx, pxWidth, pxHeight);

    // A new size, mode or engine starts from a full redraw.
    let prevSeq: number | null = null;
    let raf: number | null = null;
    let alive = true;

    const draw = () => {
      raf = null;
      if (!alive) return;
      const now = performance.now();
      const frame = engine?.frame(now) ?? null;
      // In strip mode only a new sample redraws (Req 3.3).
      if (shouldRedraw(prevSeq, frame, mode)) {
        drawTraces(drawContext, frame, layout);
        if (frame !== null) prevSeq = frame.sampleSeq;
      }
      // Frames run only while the clock advances (Req 2.11); strip mode waits for the next notification.
      if (mode === 'sweep' && shouldAnimate(engine, now, alive)) {
        raf = requestAnimationFrame(draw);
      }
    };

    const unsubscribe = engine?.subscribe(() => {
      if (raf === null) draw();
    });
    draw();

    return () => {
      alive = false;
      if (raf !== null) cancelAnimationFrame(raf);
      unsubscribe?.();
    };
  }, [engine, rows, cssWidth, heightCss, dpr, reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      width={widthCss}
      height={heightCss}
      className="block w-full"
      style={{ height: `${heightCss}px` }}
    />
  );
}
