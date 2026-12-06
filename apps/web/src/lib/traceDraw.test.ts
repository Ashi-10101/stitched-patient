/**
 * Tests for trace drawing functions (bedside-monitor spec).
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { PBT_PARAMS } from '@/test/pbt';
import { arbTraceSegment } from '@/test/generators';
import type { TraceDrawContext, TraceLayout } from './traceDraw';
import { traceValueAt, traceColumnValue, traceRowY, TRACE_ROW_FILL, drawTraces, shouldRedraw, shouldAnimate } from './traceDraw';
import type { TraceSegment, TraceFrame, TraceEngine } from './traceEngine';
import { phaseAdvance, ecgShape, plethShape, capnoShape, traceBaseline, R_PHASE, TRACE_PEAK_PHASES } from './waveforms';

// Feature: bedside-monitor, Property 6: Gaps only for missing values, baselines at rate zero
// Validates: Requirements 3.4, 3.5
describe('traceDraw property tests', () => {
  it('Property 6: Gaps only for missing values, baselines at rate zero', () => {
    const arbSegments = fc
      .array(arbTraceSegment, { minLength: 1, maxLength: 10 })
      .map(segs => {
        // Sort by startClockS
        const sorted = [...segs].sort((a, b) => a.startClockS - b.startClockS);
        // Ensure no duplicates and phases differ
        return sorted.filter((seg, i, arr) => {
          if (i > 0 && seg.startClockS <= arr[i - 1].startClockS) return false;
          // Ensure phases differ to catch bugs where wrong phase is used
          return Math.abs(seg.cardiacPhase0 - seg.respiratoryPhase0) > 0.01;
        });
      })
      .filter(segs => segs.length > 0);

    fc.assert(
      fc.property(
        arbSegments,
        fc.constantFrom('ecg' as const, 'pleth' as const, 'capno' as const),
        fc.double({ min: 0, max: 1000, noNaN: true }),
        (segments, kind, tS) => {
          const value = traceValueAt(segments, kind, tS);

          // Find the effective segment
          let effectiveSegment: TraceSegment | null = null;
          for (let i = segments.length - 1; i >= 0; i--) {
            if (segments[i].startClockS <= tS) {
              effectiveSegment = segments[i];
              break;
            }
          }

          if (!effectiveSegment) {
            // No segment covers this time
            expect(value).toBeNull();
            return;
          }

          const dtS = tS - effectiveSegment.startClockS;

          if (kind === 'ecg' || kind === 'pleth') {
            const rate = effectiveSegment.heartRate;

            if (!isFinite(rate)) {
              // Non-finite rate gives gap
              expect(value).toBeNull();
            } else if (rate <= 0) {
              // Rate zero gives baseline
              expect(value).toBe(traceBaseline(kind));
            } else {
              // Finite positive rate: compute expected value independently
              const step = phaseAdvance(effectiveSegment.cardiacPhase0, dtS, rate);
              const expectedValue = kind === 'ecg' ? ecgShape(step.phase) : plethShape(step.phase);
              expect(value).toBeCloseTo(expectedValue, 5);
            }
          } else if (kind === 'capno') {
            const rate = effectiveSegment.respiratoryRate;
            const etco2 = effectiveSegment.etco2Displayed;

            if (!isFinite(rate)) {
              // Non-finite rate gives gap
              expect(value).toBeNull();
            } else if (rate <= 0) {
              // Rate zero gives baseline
              expect(value).toBe(traceBaseline(kind));
            } else {
              // Finite positive rate: compute expected value independently
              const step = phaseAdvance(effectiveSegment.respiratoryPhase0, dtS, rate);
              const expectedValue = capnoShape(step.phase, etco2);
              if (expectedValue === null) {
                expect(value).toBeNull();
              } else {
                expect(value).toBeCloseTo(expectedValue, 5);
              }
            }
          }
        }
      ),
      PBT_PARAMS
    );
  });
});

// Unit tests
describe('traceDraw unit tests', () => {
  describe('traceValueAt', () => {
    it('should use cardiacPhase0 for ECG, respiratoryPhase0 for capno', () => {
      const segments: TraceSegment[] = [
        {
          startClockS: 0,
          heartRate: 60,
          respiratoryRate: 12,
          etco2Displayed: 40,
          cardiacPhase0: 0.3,  // R_PHASE
          respiratoryPhase0: 0.5, // Different from cardiacPhase0
        },
      ];

      // ECG at t=0 should use cardiacPhase0 (0.3), which is at R peak
      const ecgValue = traceValueAt(segments, 'ecg', 0);
      expect(ecgValue).not.toBeNull();
      // R peak should be near 1.0
      expect(ecgValue!).toBeGreaterThan(0.9);

      // Capno at t=0 should use respiratoryPhase0 (0.5), which is in the plateau
      const capnoValue = traceValueAt(segments, 'capno', 0);
      expect(capnoValue).not.toBeNull();
      // Plateau should be near the scaled maximum
      expect(capnoValue!).toBeGreaterThan(0.5);
    });
  });

  describe('drawTraces', () => {
    it('should not stroke for a null frame', () => {
      const calls: string[] = [];
      const ctx: TraceDrawContext = {
        clearRect: () => {},
        fillRect: () => {},
        beginPath: () => { calls.push('beginPath'); },
        moveTo: () => { calls.push('moveTo'); },
        lineTo: () => { calls.push('lineTo'); },
        stroke: () => { calls.push('stroke'); },
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
      };

      const layout: TraceLayout = {
        width: 100,
        height: 100,
        background: '#000',
        rows: [{ kind: 'ecg', windowS: 6, colour: '#0f0', y: 0, height: 100 }],
        mode: 'sweep',
      };

      drawTraces(ctx, null, layout);
      
      // Should clear but not draw any path
      expect(calls).not.toContain('beginPath');
      expect(calls).not.toContain('stroke');
    });

    it('should use moveTo after a gap', () => {
      const calls: Array<{ type: string; x?: number; y?: number }> = [];
      const ctx: TraceDrawContext = {
        canvas: { width: 10, height: 10 },
        clearRect: () => {},
        fillRect: () => {},
        beginPath: () => { calls.push({ type: 'beginPath' }); },
        moveTo: (x, y) => { calls.push({ type: 'moveTo', x, y }); },
        lineTo: (x, y) => { calls.push({ type: 'lineTo', x, y }); },
        stroke: () => { calls.push({ type: 'stroke' }); },
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
      };

      // Create segments with a gap (NaN rate in the middle)
      const segments: TraceSegment[] = [
        {
          startClockS: 0,
          heartRate: 60,
          respiratoryRate: 12,
          etco2Displayed: 40,
          cardiacPhase0: 0,
          respiratoryPhase0: 0,
        },
        {
          startClockS: 2,
          heartRate: NaN, // This creates a gap
          respiratoryRate: 12,
          etco2Displayed: 40,
          cardiacPhase0: 0.5,
          respiratoryPhase0: 0.5,
        },
        {
          startClockS: 4,
          heartRate: 60,
          respiratoryRate: 12,
          etco2Displayed: 40,
          cardiacPhase0: 0,
          respiratoryPhase0: 0,
        },
      ];

      const frame: TraceFrame = {
        branchId: 'test',
        clockS: 5,
        segments,
        sampleSeq: 1,
      };

      const layout: TraceLayout = {
        width: 10,
        height: 10,
        background: '#000',
        rows: [{ kind: 'ecg', windowS: 6, colour: '#0f0', y: 0, height: 10 }],
        mode: 'strip',
      };

      drawTraces(ctx, frame, layout);

      // Should have multiple moveTo calls due to the gap
      const moveToCalls = calls.filter(c => c.type === 'moveTo');
      expect(moveToCalls.length).toBeGreaterThan(1);
    });

    it('should draw a flat line at rate 0', () => {
      const yValues: number[] = [];
      const ctx: TraceDrawContext = {
        canvas: { width: 10, height: 10 },
        clearRect: () => {},
        fillRect: () => {},
        beginPath: () => {},
        moveTo: (_, y) => { yValues.push(y); },
        lineTo: (_, y) => { yValues.push(y); },
        stroke: () => {},
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
      };

      const segments: TraceSegment[] = [
        {
          startClockS: 0,
          heartRate: 0, // Zero rate should give baseline
          respiratoryRate: 12,
          etco2Displayed: 40,
          cardiacPhase0: 0,
          respiratoryPhase0: 0,
        },
      ];

      const frame: TraceFrame = {
        branchId: 'test',
        clockS: 5,
        segments,
        sampleSeq: 1,
      };

      const layout: TraceLayout = {
        width: 10,
        height: 10,
        background: '#000',
        rows: [{ kind: 'ecg', windowS: 6, colour: '#0f0', y: 0, height: 10 }],
        mode: 'strip',
      };

      drawTraces(ctx, frame, layout);

      // All y values should be the same (flat line at baseline)
      expect(yValues.length).toBeGreaterThan(0);
      const allSame = yValues.every(y => Math.abs(y - yValues[0]) < 0.1);
      expect(allSame).toBe(true);
    });

    it('should never call fillText', () => {
      let fillTextCalled = false;
      const ctx: any = {
        canvas: { width: 100, height: 100 },
        clearRect: () => {},
        fillRect: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => {},
        fillText: () => { fillTextCalled = true; },
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
      };

      const segments: TraceSegment[] = [
        {
          startClockS: 0,
          heartRate: 60,
          respiratoryRate: 12,
          etco2Displayed: 40,
          cardiacPhase0: 0,
          respiratoryPhase0: 0,
        },
      ];

      const frame: TraceFrame = {
        branchId: 'test',
        clockS: 5,
        segments,
        sampleSeq: 1,
      };

      const layout: TraceLayout = {
        width: 100,
        height: 100,
        background: '#000',
        rows: [{ kind: 'ecg', windowS: 6, colour: '#0f0', y: 0, height: 100 }],
        mode: 'sweep',
      };

      drawTraces(ctx, frame, layout);

      expect(fillTextCalled).toBe(false);
    });
  });

  describe('shouldRedraw', () => {
    it('should redraw once per sampleSeq change in strip mode', () => {
      const frame1: TraceFrame = {
        branchId: 'test',
        clockS: 5,
        segments: [],
        sampleSeq: 1,
      };

      const frame2: TraceFrame = {
        branchId: 'test',
        clockS: 6,
        segments: [],
        sampleSeq: 2,
      };

      expect(shouldRedraw(null, frame1, 'strip')).toBe(true);
      expect(shouldRedraw(1, frame1, 'strip')).toBe(false);
      expect(shouldRedraw(1, frame2, 'strip')).toBe(true);
    });

    it('should always redraw in sweep mode', () => {
      const frame: TraceFrame = {
        branchId: 'test',
        clockS: 5,
        segments: [],
        sampleSeq: 1,
      };

      expect(shouldRedraw(1, frame, 'sweep')).toBe(true);
      expect(shouldRedraw(null, frame, 'sweep')).toBe(true);
    });
  });

  describe('shouldAnimate', () => {
    it('should return false when paused', () => {
      const engine: TraceEngine = {
        advancingUntilMs: () => null,
      } as any;

      expect(shouldAnimate(engine, 1000, true)).toBe(false);
    });

    it('should return false when held', () => {
      const engine: TraceEngine = {
        advancingUntilMs: (nowMs: number) => nowMs - 1, // Already past
      } as any;

      expect(shouldAnimate(engine, 1000, true)).toBe(false);
    });

    it('should return false when unmounted', () => {
      const engine: TraceEngine = {
        advancingUntilMs: (nowMs: number) => nowMs + 1000,
      } as any;

      expect(shouldAnimate(engine, 1000, false)).toBe(false);
    });

    it('should return true when advancing', () => {
      const engine: TraceEngine = {
        advancingUntilMs: (nowMs: number) => nowMs + 1000,
      } as any;

      expect(shouldAnimate(engine, 1000, true)).toBe(true);
    });
  });

  describe('sweep mode wrap handling', () => {
    it('should start a new sub-path at wrap, no lineTo to smaller x', () => {
      const calls: Array<{ type: string; x?: number; y?: number }> = [];
      const ctx: TraceDrawContext = {
        canvas: { width: 100, height: 100 },
        clearRect: () => {},
        fillRect: () => {},
        beginPath: () => { calls.push({ type: 'beginPath' }); },
        moveTo: (x, y) => { calls.push({ type: 'moveTo', x, y }); },
        lineTo: (x, y) => { calls.push({ type: 'lineTo', x, y }); },
        stroke: () => { calls.push({ type: 'stroke' }); },
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
      };

      // Create a scenario where the window wraps: clockS = 7, windowS = 6
      // This means we draw from t=1 to t=7, which wraps at t=6
      const segments: TraceSegment[] = [
        {
          startClockS: 0,
          heartRate: 60,
          respiratoryRate: 12,
          etco2Displayed: 40,
          cardiacPhase0: 0,
          respiratoryPhase0: 0,
        },
      ];

      const frame: TraceFrame = {
        branchId: 'test',
        clockS: 7.3,  // Clock past a window boundary
        segments,
        sampleSeq: 1,
      };

      const layout: TraceLayout = {
        width: 100,
        height: 100,
        background: '#000',
        rows: [{ kind: 'ecg', windowS: 6, colour: '#0f0', y: 0, height: 100 }],
        mode: 'sweep',
      };

      drawTraces(ctx, frame, layout);

      // Filter out moveTo and lineTo calls
      const moves = calls.filter(c => c.type === 'moveTo' || c.type === 'lineTo');
      
      // Check that no lineTo goes to an x smaller than the previous point's x
      for (let i = 1; i < moves.length; i++) {
        if (moves[i].type === 'lineTo' && moves[i - 1].x !== undefined && moves[i].x !== undefined) {
          expect(moves[i].x).toBeGreaterThanOrEqual(moves[i - 1].x!);
        }
      }

      // Should have at least one moveTo after the initial one (at the wrap)
      const moveToCount = moves.filter(c => c.type === 'moveTo').length;
      expect(moveToCount).toBeGreaterThan(1);
    });
  });
});

// Found in the 12-05 walkthrough against the real engine: at 177 bpm the R
// waves on the Monitor_Panel ranged from full height to about half, and on the
// Play_Monitor the Pleth baseline line was cut by the canvas edge.
describe('peak columns and row margins', () => {
  const segment = (heartRate: number, cardiacPhase0: number): TraceSegment => ({
    startClockS: 0,
    heartRate,
    respiratoryRate: 12,
    etco2Displayed: 38,
    cardiacPhase0,
    respiratoryPhase0: 0,
  });

  it('traceColumnValue keeps every ECG peak that falls in the column', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 20, max: 300, noNaN: true }),
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        fc.double({ min: 0, max: 30, noNaN: true }),
        fc.double({ min: 0.0005, max: 0.05, noNaN: true }),
        (rate, phase0, tS, spanS) => {
          const segs = [segment(rate, phase0)];
          const atStart = traceValueAt(segs, 'ecg', tS)!;
          const value = traceColumnValue(segs, 'ecg', tS, spanS)!;
          const start = phaseAdvance(phase0, tS, rate).phase;
          const inColumn = TRACE_PEAK_PHASES.ecg.filter(
            (p) => (((p - start) % 1) + 1) % 1 < (spanS * rate) / 60,
          );

          // Never closer to the baseline than the column's own sample.
          expect(Math.abs(value)).toBeGreaterThanOrEqual(Math.abs(atStart));
          // Either the column's own sample or the value at one of its peaks.
          const candidates = [atStart, ...inColumn.map((p) => ecgShape(p))];
          expect(candidates).toContain(value);
          // The R peak, the largest bump, always wins when it is in the column.
          if (inColumn.includes(R_PHASE)) expect(value).toBe(ecgShape(R_PHASE));
          // No peak in the column: the plain sample.
          if (inColumn.length === 0) expect(value).toBe(atStart);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('traceColumnValue gives the full R height whenever R_PHASE is inside the column', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 20, max: 300, noNaN: true }),
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        fc.double({ min: 0.0005, max: 0.05, noNaN: true }),
        fc.double({ min: 0.01, max: 0.99, noNaN: true }),
        fc.integer({ min: 0, max: 20 }),
        (rate, phase0, spanS, where, beats) => {
          // Column start placed so that R_PHASE sits at `where` of the column.
          const spanPhase = (spanS * rate) / 60;
          const startPhase = (((R_PHASE - where * spanPhase) % 1) + 1) % 1;
          const tS = ((((startPhase - phase0) % 1) + 1) % 1 + beats) * (60 / rate);
          expect(traceColumnValue([segment(rate, phase0)], 'ecg', tS, spanS)).toBe(ecgShape(R_PHASE));
        },
      ),
      PBT_PARAMS,
    );
  });

  it('traceColumnValue equals traceValueAt for Pleth, Capno, gaps and rate 0', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('ecg' as const, 'pleth' as const, 'capno' as const),
        fc.constantFrom(0, NaN, 75),
        fc.double({ min: 0, max: 30, noNaN: true }),
        fc.double({ min: 0.0005, max: 0.05, noNaN: true }),
        (kind, rate, tS, spanS) => {
          const segs = [{ ...segment(rate, 0.2), respiratoryRate: rate }];
          if (kind === 'ecg' && rate === 75) return; // covered above
          expect(traceColumnValue(segs, kind, tS, spanS)).toBe(traceValueAt(segs, kind, tS));
        },
      ),
      PBT_PARAMS,
    );
    expect(traceColumnValue([], 'ecg', 1, 0.01)).toBeNull();
  });

  it('draws every R wave at full height on a Play_Monitor-sized canvas at 177 bpm', () => {
    const tops: number[] = [];
    let beatTop = Infinity;
    const ctx: TraceDrawContext = {
      clearRect: () => {},
      fillRect: () => {},
      beginPath: () => {},
      moveTo: (_x, y) => { beatTop = Math.min(beatTop, y); },
      lineTo: (_x, y) => {
        // Close a beat when the trace is back near the baseline after a peak.
        if (beatTop < 20 && y > 40) { tops.push(beatTop); beatTop = Infinity; }
        beatTop = Math.min(beatTop, y);
      },
      stroke: () => {},
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
    };
    const frame: TraceFrame = { branchId: 'b', clockS: 20, segments: [segment(177, 0.37)], sampleSeq: 1 };
    const layout: TraceLayout = {
      width: 264,
      height: 88,
      background: '#000',
      rows: [{ kind: 'ecg', windowS: 4, colour: '#0f0', y: 0, height: 88 }],
      mode: 'strip',
    };
    drawTraces(ctx, frame, layout);

    const fullHeight = traceRowY('ecg', ecgShape(R_PHASE), 0, 88);
    expect(tops.length).toBeGreaterThanOrEqual(10);
    for (const top of tops) expect(top).toBeCloseTo(fullHeight, 9);
  });

  it('keeps every trace inside the row with equal margins', () => {
    const margin = ((1 - TRACE_ROW_FILL) / 2) * 64;
    for (const kind of ['ecg', 'pleth', 'capno'] as const) {
      for (let i = 0; i <= 1000; i++) {
        const phase = i / 1000;
        const value = kind === 'ecg' ? ecgShape(phase) : kind === 'pleth' ? plethShape(phase) : capnoShape(phase, 60)!;
        const y = traceRowY(kind, value, 100, 64);
        expect(y).toBeGreaterThanOrEqual(100 + margin - 1e-9);
        expect(y).toBeLessThanOrEqual(100 + 64 - margin + 1e-9);
      }
    }
    // Baselines and full scale sit exactly on the margins.
    expect(traceRowY('pleth', 0, 100, 64)).toBeCloseTo(164 - margin, 9);
    expect(traceRowY('capno', 1, 100, 64)).toBeCloseTo(100 + margin, 9);
    expect(traceRowY('ecg', 1, 100, 64)).toBeCloseTo(100 + margin, 9);
    expect(traceRowY('ecg', -1, 100, 64)).toBeCloseTo(164 - margin, 9);
  });
});
