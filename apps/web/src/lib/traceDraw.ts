/**
 * Trace drawing functions for bedside monitor waveforms.
 * Feature: bedside-monitor
 */

import type { TraceFrame, TraceSegment, TraceEngine } from './traceEngine';
import type { TraceKind } from './waveforms';
import { phaseAdvance, ecgShape, plethShape, capnoShape, traceBaseline } from './waveforms';

export interface TraceDrawContext {
  canvas?: { width: number; height: number };
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  strokeStyle: string;
  fillStyle: string;
  lineWidth: number;
}

export interface TraceRowLayout {
  kind: TraceKind;
  windowS: number;
  colour: string;
  y: number;
  height: number;
}

export interface TraceLayout {
  width: number;
  height: number;
  background: string;
  rows: TraceRowLayout[];
  mode: 'sweep' | 'strip';
}

// Trace window constants (UI constants)
export const TRACE_WINDOW_ECG_S = 6;
export const TRACE_WINDOW_PLETH_S = 6;
export const TRACE_WINDOW_CAPNO_S = 12;
export const TRACE_WINDOW_ECG_PLAY_S = 4;
export const TRACE_WINDOW_PLETH_PLAY_S = 4;

const SWEEP_ERASE_GAP_FRACTION = 0.04; // 4% erase gap ahead of pen

/**
 * Compute trace value at a given Trace_Clock time using segments.
 * null = gap. Uses the segment in effect at t; rate <= 0 gives the baseline; non-finite rate or level gives null.
 * Requirement 3.4, 3.5
 */
export function traceValueAt(
  segments: readonly TraceSegment[],
  kind: TraceKind,
  tS: number
): number | null {
  if (segments.length === 0) return null;

  // Find the segment in effect at time tS
  let effectiveSegment: TraceSegment | null = null;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].startClockS <= tS) {
      effectiveSegment = segments[i];
      break;
    }
  }

  if (!effectiveSegment) return null;

  const dtS = tS - effectiveSegment.startClockS;

  if (kind === 'ecg') {
    const rate = effectiveSegment.heartRate;
    if (!isFinite(rate)) return null;
    if (rate <= 0) return traceBaseline('ecg');

    const step = phaseAdvance(effectiveSegment.cardiacPhase0, dtS, rate);
    return ecgShape(step.phase);
  } else if (kind === 'pleth') {
    const rate = effectiveSegment.heartRate;
    if (!isFinite(rate)) return null;
    if (rate <= 0) return traceBaseline('pleth');

    const step = phaseAdvance(effectiveSegment.cardiacPhase0, dtS, rate);
    return plethShape(step.phase);
  } else if (kind === 'capno') {
    const rate = effectiveSegment.respiratoryRate;
    const etco2 = effectiveSegment.etco2Displayed;

    if (!isFinite(rate)) return null;
    if (rate <= 0) return traceBaseline('capno');

    const step = phaseAdvance(effectiveSegment.respiratoryPhase0, dtS, rate);
    return capnoShape(step.phase, etco2);
  }

  return null;
}

/**
 * Draw all traces into the canvas context.
 * null frame clears to background and strokes nothing.
 * One point per device-pixel column.
 * A null value ends the sub-path, next finite value starts with moveTo.
 * Sweep: x = ((t mod W) / W) · width with 4% erase gap ahead of pen.
 * Strip: x = ((t − (clock − W)) / W) · width.
 * Never fillText.
 * Requirements 2.7, 3.1, 3.2, 3.3, 3.4, 5.2
 */
export function drawTraces(ctx: TraceDrawContext, frame: TraceFrame | null, layout: TraceLayout): void {
  const { width, height, background, rows, mode } = layout;

  // Clear entire canvas to background
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  // If no frame, stroke nothing (Req 2.7)
  if (frame === null) {
    return;
  }

  const { clockS, segments } = frame;

  // Draw each row
  for (const row of rows) {
    const { kind, windowS, colour, y: rowY, height: rowHeight } = row;

    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;

    // Determine time range
    let tStart: number;
    let tEnd: number;

    if (mode === 'sweep') {
      tStart = clockS - windowS;
      tEnd = clockS;
    } else {
      // strip mode
      tStart = clockS - windowS;
      tEnd = clockS;
    }

    // One point per device-pixel column
    const numPoints = width;
    ctx.beginPath();
    let pathStarted = false;
    let prevX: number | null = null;

    for (let i = 0; i < numPoints; i++) {
      const t = tStart + (i / numPoints) * windowS;

      // In sweep mode, clear the erase gap ahead of the pen
      if (mode === 'sweep') {
        const normalizedT = ((t % windowS) + windowS) % windowS;
        const normalizedClock = ((clockS % windowS) + windowS) % windowS;
        const gapStart = normalizedClock;
        const gapEnd = (normalizedClock + SWEEP_ERASE_GAP_FRACTION * windowS) % windowS;

        // Check if this point is in the gap (handle wraparound)
        const inGap =
          gapStart < gapEnd
            ? normalizedT >= gapStart && normalizedT < gapEnd
            : normalizedT >= gapStart || normalizedT < gapEnd;

        if (inGap) {
          // Erase this column
          ctx.fillStyle = background;
          const x = (((t % windowS) / windowS) * width);
          ctx.fillRect(x, rowY, 2, rowHeight);
          pathStarted = false;
          prevX = null;
          continue;
        }
      }

      const value = traceValueAt(segments, kind, t);

      let x: number;
      if (mode === 'sweep') {
        x = (((t % windowS) / windowS) * width);
      } else {
        x = ((t - tStart) / windowS) * width;
      }

      if (value === null) {
        // End sub-path (Req 3.4)
        pathStarted = false;
        prevX = null;
      } else {
        // Map value to y coordinate
        // Assume value range is normalized; map to row
        let mappedY: number;
        if (kind === 'ecg') {
          // ECG is [-1, 1], center it
          mappedY = rowY + rowHeight / 2 - value * (rowHeight / 2) * 0.9;
        } else if (kind === 'pleth' || kind === 'capno') {
          // [0, 1], invert so 1 is at top
          mappedY = rowY + rowHeight * (1 - value * 0.9);
        } else {
          mappedY = rowY + rowHeight / 2;
        }

        // In sweep mode, detect wrap: if x is less than prevX, we've wrapped around
        if (mode === 'sweep' && prevX !== null && x < prevX) {
          // Start a new sub-path at the wrap
          pathStarted = false;
        }

        if (!pathStarted) {
          ctx.moveTo(x, mappedY);
          pathStarted = true;
        } else {
          ctx.lineTo(x, mappedY);
        }

        prevX = x;
      }
    }

    ctx.stroke();
  }
}

/**
 * Determine if the canvas should be redrawn.
 * In strip mode, redraw only on sampleSeq change (Req 3.3).
 */
export function shouldRedraw(prevSeq: number | null, frame: TraceFrame | null, mode: 'sweep' | 'strip'): boolean {
  if (frame === null) return true; // Always redraw to clear
  if (prevSeq === null) return true; // Initial draw
  if (mode === 'strip') {
    return frame.sampleSeq !== prevSeq;
  }
  return true; // In sweep mode, always redraw on animation frame
}

/**
 * Determine if animation frames should be requested.
 * Requirements 2.11: no frames while paused, held or unmounted.
 */
export function shouldAnimate(engine: TraceEngine | undefined, nowMs: number, mounted: boolean): boolean {
  if (!mounted || !engine) return false;
  const advancingUntil = engine.advancingUntilMs(nowMs);
  if (advancingUntil === null) return false;
  return advancingUntil > nowMs;
}
