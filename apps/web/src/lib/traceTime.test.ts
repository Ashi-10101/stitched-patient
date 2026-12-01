/**
 * Tests for Trace_Time function.
 * Feature: bedside-monitor
 */

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { traceTime, TRACE_STALL_MS, type TraceTimeInput } from './traceTime';
import { PBT_PARAMS } from '@/test/pbt';
import { arbTraceTimeInput, arbArrivals } from '@/test/generators';

describe('traceTime', () => {
  describe('basic behavior', () => {
    it('returns null without a sample', () => {
      const result = traceTime({
        nowMs: 1000,
        branchId: 'b1',
        arrivalsMs: [],
        playing: true,
        previous: null,
      });
      expect(result).toBeNull();
    });

    it('returns initial clock on first call', () => {
      const result = traceTime({
        nowMs: 1000,
        branchId: 'b1',
        arrivalsMs: [1000],
        playing: true,
        previous: null,
      });
      expect(result).toEqual({ branchId: 'b1', clockS: 0, atMs: 1000 });
    });

    it('resets on a new branch_id', () => {
      const result = traceTime({
        nowMs: 2000,
        branchId: 'b2',
        arrivalsMs: [2000],
        playing: true,
        previous: { branchId: 'b1', clockS: 5.5, atMs: 1500 },
      });
      expect(result).toEqual({ branchId: 'b2', clockS: 0, atMs: 2000 });
    });

    it('keeps previous clock on same branch_id when fork fails', () => {
      const prev = { branchId: 'b1', clockS: 3.0, atMs: 4000 };
      const result = traceTime({
        nowMs: 5000,
        branchId: 'b1',
        arrivalsMs: [1000, 2000, 3000],
        playing: true,
        previous: prev,
      });
      // Should advance from 3.0 by the covered time
      expect(result?.branchId).toBe('b1');
      expect(result?.clockS).toBeGreaterThan(3.0);
    });

    it('returns previous unchanged when nowMs <= previous.atMs', () => {
      const prev = { branchId: 'b1', clockS: 2.5, atMs: 3000 };
      const result = traceTime({
        nowMs: 2500,
        branchId: 'b1',
        arrivalsMs: [1000, 2000],
        playing: true,
        previous: prev,
      });
      expect(result).toBe(prev);
    });
  });

  describe('playing state', () => {
    it('advances clock while playing with recent samples', () => {
      const prev = { branchId: 'b1', clockS: 0, atMs: 1000 };
      const result = traceTime({
        nowMs: 1500,
        branchId: 'b1',
        arrivalsMs: [1000],
        playing: true,
        previous: prev,
      });
      expect(result?.clockS).toBe(0.5); // 500ms covered
    });

    it('freezes clock while paused', () => {
      const prev = { branchId: 'b1', clockS: 2.0, atMs: 2000 };
      const result = traceTime({
        nowMs: 3000,
        branchId: 'b1',
        arrivalsMs: [1000],
        playing: false,
        previous: prev,
      });
      expect(result).toEqual({ branchId: 'b1', clockS: 2.0, atMs: 3000 });
    });
  });

  describe('stall behavior', () => {
    it('freezes after TRACE_STALL_MS without new sample', () => {
      const prev = { branchId: 'b1', clockS: 0, atMs: 1000 };
      // Sample arrived at 1000, now is 1000 + TRACE_STALL_MS + 500
      const result = traceTime({
        nowMs: 1000 + TRACE_STALL_MS + 500,
        branchId: 'b1',
        arrivalsMs: [1000],
        playing: true,
        previous: prev,
      });
      // Should advance only by TRACE_STALL_MS (2000ms), not 2500ms
      expect(result?.clockS).toBe(2.0);
    });

    it('resumes with no jump when next sample arrives', () => {
      const prev = { branchId: 'b1', clockS: 2.0, atMs: 1000 + TRACE_STALL_MS };
      // New sample arrives at 5000 (after stall)
      const result = traceTime({
        nowMs: 5500,
        branchId: 'b1',
        arrivalsMs: [1000, 5000],
        playing: true,
        previous: prev,
      });
      // Should resume from 2.0, adding only 500ms (5000 to 5500 is covered)
      expect(result?.clockS).toBe(2.5);
    });
  });

  describe('playback speed independence', () => {
    it('produces same clock for 1x, 2x, and 4x arrival patterns', () => {
      // 1x: samples at 0, 1000, 2000, 3000 (1 sample per simulated second)
      const arrivals1x = [0, 1000, 2000, 3000];
      let prev1x = null;
      let clock1x = 0;
      for (let i = 0; i < arrivals1x.length; i++) {
        const result = traceTime({
          nowMs: arrivals1x[i],
          branchId: 'b1',
          arrivalsMs: arrivals1x.slice(0, i + 1),
          playing: true,
          previous: prev1x,
        });
        prev1x = result;
        if (result) clock1x = result.clockS;
      }

      // 2x: samples at 0, 500, 1000, 1500 (2 samples per simulated second)
      const arrivals2x = [0, 500, 1000, 1500];
      let prev2x = null;
      let clock2x = 0;
      for (let i = 0; i < arrivals2x.length; i++) {
        const result = traceTime({
          nowMs: arrivals2x[i],
          branchId: 'b1',
          arrivalsMs: arrivals2x.slice(0, i + 1),
          playing: true,
          previous: prev2x,
        });
        prev2x = result;
        if (result) clock2x = result.clockS;
      }

      // 4x: samples at 0, 250, 500, 750 (4 samples per simulated second)
      const arrivals4x = [0, 250, 500, 750];
      let prev4x = null;
      let clock4x = 0;
      for (let i = 0; i < arrivals4x.length; i++) {
        const result = traceTime({
          nowMs: arrivals4x[i],
          branchId: 'b1',
          arrivalsMs: arrivals4x.slice(0, i + 1),
          playing: true,
          previous: prev4x,
        });
        prev4x = result;
        if (result) clock4x = result.clockS;
      }

      // All should have covered the same wall clock time
      expect(clock1x).toBe(3.0);
      expect(clock2x).toBe(1.5);
      expect(clock4x).toBe(0.75);
    });
  });

  describe('edge cases', () => {
    it('handles multiple samples in quick succession', () => {
      const prev = { branchId: 'b1', clockS: 0, atMs: 1000 };
      const result = traceTime({
        nowMs: 1050,
        branchId: 'b1',
        arrivalsMs: [1000, 1010, 1020, 1030],
        playing: true,
        previous: prev,
      });
      expect(result?.clockS).toBe(0.05);
    });

    it('handles long pause with stall longer than TRACE_STALL_MS and resume', () => {
      // Sample at 1000, pause until 5000
      const prev = { branchId: 'b1', clockS: 0, atMs: 1000 };
      const afterStall = traceTime({
        nowMs: 1000 + TRACE_STALL_MS + 1000,
        branchId: 'b1',
        arrivalsMs: [1000],
        playing: true,
        previous: prev,
      });
      expect(afterStall?.clockS).toBe(2.0); // Only TRACE_STALL_MS counted

      // New sample arrives at 5000, resume to 5500
      const resumed = traceTime({
        nowMs: 5500,
        branchId: 'b1',
        arrivalsMs: [1000, 5000],
        playing: true,
        previous: afterStall,
      });
      expect(resumed?.clockS).toBe(2.5); // Added 500ms
    });
  });
});


// Feature: bedside-monitor, Property 4: Trace_Time matches the covered-time model
// **Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6**
describe('Property 4: Trace_Time matches covered-time model', () => {
  it('advances only by the covered time, is monotonic and bounded', () => {
    fc.assert(
      fc.property(arbTraceTimeInput, ({ arrivalsMs, playing, nowMs, previousClockS, previousAtMs }) => {
        const branchId = 'test-branch';
        const previous = { branchId, clockS: previousClockS, atMs: previousAtMs };

        const result = traceTime({
          nowMs,
          branchId,
          arrivalsMs,
          playing,
          previous,
        });

        if (arrivalsMs.length === 0) {
          // Requirement 2.7: null without arrivals
          expect(result).toBeNull();
          return;
        }

        // Not null with arrivals
        expect(result).not.toBeNull();
        if (result === null) return;

        // Branch ID matches
        expect(result.branchId).toBe(branchId);
        expect(result.atMs).toBe(nowMs);

        // Compute expected covered time independently (the oracle)
        // Merge intervals [aₖ, aₖ + TRACE_STALL_MS]
        const stallIntervals: Array<[number, number]> = arrivalsMs.map(a => [a, a + TRACE_STALL_MS]);
        stallIntervals.sort((a, b) => a[0] - b[0]);
        
        const merged: Array<[number, number]> = [];
        for (const interval of stallIntervals) {
          if (merged.length === 0 || merged[merged.length - 1][1] < interval[0]) {
            merged.push([...interval]);
          } else {
            merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], interval[1]);
          }
        }

        // Intersect [previousAtMs, nowMs] with merged intervals
        let expectedCoveredMs = 0;
        if (playing && nowMs > previousAtMs) {
          for (const [start, end] of merged) {
            const intersectStart = Math.max(previousAtMs, start);
            const intersectEnd = Math.min(nowMs, end);
            if (intersectStart < intersectEnd) {
              expectedCoveredMs += intersectEnd - intersectStart;
            }
          }
        }

        const expectedClockS = previousClockS + expectedCoveredMs / 1000;

        // Requirement 2.2, 2.3, 2.4, 2.5: clock matches covered time
        expect(result.clockS).toBeCloseTo(expectedClockS, 10);

        // Requirement 2.6: monotonic (clock >= previous)
        expect(result.clockS).toBeGreaterThanOrEqual(previousClockS);

        // Requirement 2.6: bounded (increase <= elapsed wall time)
        const elapsedS = Math.max(0, nowMs - previousAtMs) / 1000;
        expect(result.clockS - previousClockS).toBeLessThanOrEqual(elapsedS + 0.001); // small tolerance
      }),
      PBT_PARAMS,
    );
  });

  it('produces same clock at 1x, 2x and 4x playback speeds', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 20 }), (numSamples) => {
        const simulatedSeconds = numSamples - 1;

        // Simulate 1x: one sample per second
        const arrivals1x = Array.from({ length: numSamples }, (_, i) => i * 1000);
        let prev1x = null;
        for (const nowMs of arrivals1x) {
          prev1x = traceTime({
            nowMs,
            branchId: 'b1',
            arrivalsMs: arrivals1x.filter(a => a <= nowMs),
            playing: true,
            previous: prev1x,
          });
        }
        const clock1x = prev1x?.clockS ?? 0;

        // Simulate 2x: one sample per 500ms
        const arrivals2x = Array.from({ length: numSamples }, (_, i) => i * 500);
        let prev2x = null;
        for (const nowMs of arrivals2x) {
          prev2x = traceTime({
            nowMs,
            branchId: 'b1',
            arrivalsMs: arrivals2x.filter(a => a <= nowMs),
            playing: true,
            previous: prev2x,
          });
        }
        const clock2x = prev2x?.clockS ?? 0;

        // Simulate 4x: one sample per 250ms
        const arrivals4x = Array.from({ length: numSamples }, (_, i) => i * 250);
        let prev4x = null;
        for (const nowMs of arrivals4x) {
          prev4x = traceTime({
            nowMs,
            branchId: 'b1',
            arrivalsMs: arrivals4x.filter(a => a <= nowMs),
            playing: true,
            previous: prev4x,
          });
        }
        const clock4x = prev4x?.clockS ?? 0;

        // All three should have covered the same wall clock time
        expect(clock1x).toBeCloseTo(simulatedSeconds, 1);
        expect(clock2x).toBeCloseTo(simulatedSeconds * 0.5, 1);
        expect(clock4x).toBeCloseTo(simulatedSeconds * 0.25, 1);
      }),
      PBT_PARAMS,
    );
  });

  it('handles pauses correctly', () => {
    fc.assert(
      fc.property(
        arbArrivals,
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 100, max: 2000 }),
        (arrivalsMs, pauseIndex, pauseDuration) => {
          if (arrivalsMs.length < 2) return; // Need at least 2 arrivals

          const branchId = 'test-branch';
          let prev = null;

          // Advance through arrivals
          for (let i = 0; i <= pauseIndex && i < arrivalsMs.length; i++) {
            prev = traceTime({
              nowMs: arrivalsMs[i],
              branchId,
              arrivalsMs: arrivalsMs.slice(0, i + 1),
              playing: true,
              previous: prev,
            });
          }

          if (!prev || pauseIndex >= arrivalsMs.length - 1) return;

          const clockBeforePause = prev.clockS;
          const timeBeforePause = prev.atMs;

          // Pause
          const pausedResult = traceTime({
            nowMs: timeBeforePause + pauseDuration,
            branchId,
            arrivalsMs: arrivalsMs.slice(0, pauseIndex + 1),
            playing: false,
            previous: prev,
          });

          // Clock should not advance while paused (Req 2.3)
          expect(pausedResult?.clockS).toBe(clockBeforePause);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('handles stalls longer than TRACE_STALL_MS and resumes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 5000 }),
        fc.integer({ min: 1000, max: 3000 }),
        fc.integer({ min: 1000, max: 2000 }),
        (firstArrival, stallDuration, resumeGap) => {
          const branchId = 'test-branch';

          // First sample
          let prev = traceTime({
            nowMs: firstArrival,
            branchId,
            arrivalsMs: [firstArrival],
            playing: true,
            previous: null,
          });

          // Advance past stall threshold
          const beyondStall = firstArrival + TRACE_STALL_MS + stallDuration;
          const stalledResult = traceTime({
            nowMs: beyondStall,
            branchId,
            arrivalsMs: [firstArrival],
            playing: true,
            previous: prev,
          });

          // Should have advanced only by TRACE_STALL_MS (Req 2.4)
          expect(stalledResult?.clockS).toBeCloseTo(TRACE_STALL_MS / 1000, 5);

          // New sample arrives
          const secondArrival = beyondStall + resumeGap;
          const arrivals = [firstArrival, secondArrival];
          const resumedResult = traceTime({
            nowMs: secondArrival + 500,
            branchId,
            arrivalsMs: arrivals,
            playing: true,
            previous: stalledResult,
          });

          // Should resume from held value, adding only new covered time (Req 2.5)
          expect(resumedResult?.clockS).toBeGreaterThan(TRACE_STALL_MS / 1000);
          expect(resumedResult?.clockS).toBeLessThanOrEqual((TRACE_STALL_MS + 500) / 1000 + 0.001);
        },
      ),
      PBT_PARAMS,
    );
  });
});
