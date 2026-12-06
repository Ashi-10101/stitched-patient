/**
 * Trace drawing functions for bedside monitor waveforms.
 * Feature: bedside-monitor
 */

import type { TraceFrame, TraceSegment, TraceEngine } from './traceEngine';
import type { TraceKind } from './waveforms';
import { phaseAdvance, ecgShape, plethShape, capnoShape, traceBaseline, TRACE_PEAK_PHASES } from './waveforms';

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
 * Share of the row height that the trace spans. The rest is an equal margin
 * above and below, so the 2 px line at a Pleth or Capno baseline is not cut
 * by the row edge.
 */
export const TRACE_ROW_FILL = 0.9;

/** Canvas y of a trace value: ECG in [-1, 1] about the row middle, Pleth and Capno in [0, 1] from the bottom margin up. */
export function traceRowY(kind: TraceKind, value: number, rowY: number, rowHeight: number): number {
  if (kind === 'ecg') return rowY + rowHeight / 2 - value * (rowHeight / 2) * TRACE_ROW_FILL;
  return rowY + rowHeight * ((1 + TRACE_ROW_FILL) / 2 - value * TRACE_ROW_FILL);
}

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
  const segment = segmentAt(segments, tS);
  if (segment === null) return null;

  const rate = rateOf(kind, segment);
  if (!isFinite(rate)) return null;
  if (rate <= 0) return traceBaseline(kind);

  const step = phaseAdvance(phase0Of(kind, segment), tS - segment.startClockS, rate);
  return shapeAt(kind, step.phase, segment);
}

/**
 * Value drawn for the device-pixel column that covers [tS, tS + spanS): the
 * value at tS, except that when a TRACE_PEAK_PHASES entry falls inside the
 * column, the value at that phase replaces it if it lies farther from the
 * baseline. One sample per column would otherwise step over a narrow peak such
 * as the R wave, and its drawn height would change from beat to beat with the
 * column width and the heart rate. Gaps and baselines are those of traceValueAt.
 */
export function traceColumnValue(
  segments: readonly TraceSegment[],
  kind: TraceKind,
  tS: number,
  spanS: number
): number | null {
  const value = traceValueAt(segments, kind, tS);
  if (value === null) return null;

  const peaks = TRACE_PEAK_PHASES[kind];
  const segment = segmentAt(segments, tS);
  if (peaks.length === 0 || segment === null || !(spanS > 0)) return value;

  const rate = rateOf(kind, segment);
  if (!isFinite(rate) || rate <= 0) return value;

  const start = phaseAdvance(phase0Of(kind, segment), tS - segment.startClockS, rate).phase;
  const span = (spanS * rate) / 60;
  const baseline = traceBaseline(kind);
  let best = value;
  for (const peak of peaks) {
    const ahead = (((peak - start) % 1) + 1) % 1;
    if (ahead >= span) continue;
    const atPeak = shapeAt(kind, peak, segment);
    if (atPeak !== null && Math.abs(atPeak - baseline) > Math.abs(best - baseline)) best = atPeak;
  }
  return best;
}

/** The segment in effect at tS: the last one that starts at or before tS. */
function segmentAt(segments: readonly TraceSegment[], tS: number): TraceSegment | null {
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].startClockS <= tS) return segments[i];
  }
  return null;
}

function rateOf(kind: TraceKind, segment: TraceSegment): number {
  return kind === 'capno' ? segment.respiratoryRate : segment.heartRate;
}

function phase0Of(kind: TraceKind, segment: TraceSegment): number {
  return kind === 'capno' ? segment.respiratoryPhase0 : segment.cardiacPhase0;
}

function shapeAt(kind: TraceKind, phase: number, segment: TraceSegment): number | null {
  if (kind === 'ecg') return ecgShape(phase);
  if (kind === 'pleth') return plethShape(phase);
  return capnoShape(phase, segment.etco2Displayed);
}

/**
 * Draw all traces into the canvas context.
 * null frame clears to background and strokes nothing.
 * One point per device-pixel column, at traceColumnValue for the time the column covers.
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

      const value = traceColumnValue(segments, kind, t, windowS / numPoints);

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
        const mappedY = traceRowY(kind, value, rowY, rowHeight);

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
