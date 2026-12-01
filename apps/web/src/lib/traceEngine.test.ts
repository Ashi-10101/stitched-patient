/**
 * Tests for Trace_Engine.
 * Feature: bedside-monitor
 */

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { createTraceEngine } from './traceEngine';
import type { VitalSigns } from '@/types';
import { PBT_PARAMS } from '@/test/pbt';
import { arbSampleWithRates } from '@/test/generators';
import { phaseAdvance, R_PHASE } from './waveforms';

describe('createTraceEngine', () => {
  describe('branch handling', () => {
    it('resets on a new branch_id', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);
      
      const sample1: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample1, 'branch-1', 1000);
      const frame1 = engine.frame(1000);
      expect(frame1?.branchId).toBe('branch-1');
      expect(frame1?.segments.length).toBe(1);

      // New branch should reset
      engine.onSample(sample1, 'branch-2', 2000);
      const frame2 = engine.frame(2000);
      expect(frame2?.branchId).toBe('branch-2');
      expect(frame2?.segments.length).toBe(1);
      expect(frame2?.clockS).toBe(0);
    });

    it('does not reset on the same branch_id', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);
      
      const sample1: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample1, 'branch-1', 1000);
      engine.onSample(sample1, 'branch-1', 2000);
      
      const frame = engine.frame(2000);
      expect(frame?.branchId).toBe('branch-1');
      expect(frame?.segments.length).toBe(2);
    });
  });

  describe('clock and state', () => {
    it('returns null frame without samples', () => {
      const engine = createTraceEngine();
      const frame = engine.frame(1000);
      expect(frame).toBeNull();
    });

    it('returns null clockAt without samples', () => {
      const engine = createTraceEngine();
      const clock = engine.clockAt(1000);
      expect(clock).toBeNull();
    });

    it('returns null advancingUntilMs when paused', () => {
      const engine = createTraceEngine();
      
      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      engine.setPlaying(false, 1000);
      
      const advancingUntil = engine.advancingUntilMs(1500);
      expect(advancingUntil).toBeNull();
    });

    it('returns null advancingUntilMs without clock', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);
      
      const advancingUntil = engine.advancingUntilMs(1000);
      expect(advancingUntil).toBeNull();
    });

    it('increments sampleSeq per sample', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);
      
      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      const frame1 = engine.frame(1000);
      expect(frame1?.sampleSeq).toBe(1);

      engine.onSample(sample, 'branch-1', 2000);
      const frame2 = engine.frame(2000);
      expect(frame2?.sampleSeq).toBe(2);
    });
  });

  describe('rCrossings', () => {
    it('finds R crossings at a fixed rate', () => {
      const engine = createTraceEngine();
      
      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 60, // 1 beat per second
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      engine.setPlaying(true, 1000);
      
      // Add more samples to keep the clock advancing
      engine.onSample(sample, 'branch-1', 2000);
      engine.onSample(sample, 'branch-1', 3000);
      engine.onSample(sample, 'branch-1', 4000);
      engine.onSample(sample, 'branch-1', 5000);

      const frame = engine.frame(5500);
      expect(frame?.clockS).toBeGreaterThanOrEqual(4.0);

      // At 60 bpm, R_PHASE=0.3, we expect crossings roughly at 0.3s, 1.3s, 2.3s, 3.3s, ...
      const crossings = engine.rCrossings(0, 5);
      expect(crossings.length).toBeGreaterThan(0);
      expect(crossings.length).toBeLessThanOrEqual(6);
    });

    it('returns no crossings for invalid heart rate', () => {
      const engine = createTraceEngine();
      
      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: NaN,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      engine.setPlaying(true, 1000);
      
      const crossings = engine.rCrossings(0, 5);
      expect(crossings).toEqual([]);
    });

    it('handles window starting past R_PHASE with full cycle in one segment', () => {
      const engine = createTraceEngine();
      
      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 60, // 1 beat per second, R_PHASE at 0.3
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      engine.setPlaying(true, 1000);

      // Query window (0.5, 3.0] should give crossings at 1.3, 2.3
      const crossings = engine.rCrossings(0.5, 3.0);
      expect(crossings).toEqual([1.3, 2.3]);
    });

    it('includes R peak exactly at toS boundary (HR 130, one sample at 0)', () => {
      const engine = createTraceEngine();
      
      const sample: VitalSigns = {
        simulation_time: 0,
        heart_rate: 130,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      engine.setPlaying(true, 1000);

      // At HR 130: period = 60/130 ≈ 0.461538462 s
      // R_PHASE = 0.3, so first R at 0.3 * period ≈ 0.138461538 s
      // Second R at first + period
      const period = 60 / 130;
      const firstR = R_PHASE * period;
      const secondR = firstR + period;
      
      // The tick at 500 ms queries (0.550, 0.600]
      // If secondR is exactly at or slightly before 0.6, it should be included
      const crossings = engine.rCrossings(0.550, secondR);
      
      expect(crossings.length).toBe(1);
      expect(Math.abs(crossings[0] - secondR)).toBeLessThan(1e-9);
    });
  });

  describe('reset', () => {
    it('clears all state', () => {
      const engine = createTraceEngine();
      
      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      engine.reset();
      
      const frame = engine.frame(2000);
      expect(frame).toBeNull();
    });
  });

  describe('subscription', () => {
    it('notifies listeners on sample', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);
      let notified = false;
      
      engine.subscribe(() => {
        notified = true;
      });

      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      expect(notified).toBe(true);
    });

    it('unsubscribes correctly', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);
      let count = 0;
      
      const unsubscribe = engine.subscribe(() => {
        count++;
      });

      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      expect(count).toBe(1);

      unsubscribe();
      
      engine.onSample(sample, 'branch-1', 2000);
      expect(count).toBe(1); // Not notified after unsubscribe
    });
  });

  describe('segment values', () => {
    it('stores etco2Displayed as displayedValue, not raw', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);

      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38.46,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      const frame = engine.frame(1000);
      
      expect(frame?.segments[0].etco2Displayed).toBe(38);
    });

    it('stores heartRate as raw value, not rounded', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);

      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 72.4,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      const frame = engine.frame(1000);
      
      expect(frame?.segments[0].heartRate).toBe(72.4);
    });

    it('stores respiratoryRate as raw value, not rounded', () => {
      const engine = createTraceEngine();
      engine.setPlaying(true, 1000);

      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16.7,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      engine.onSample(sample, 'branch-1', 1000);
      const frame = engine.frame(1000);
      
      expect(frame?.segments[0].respiratoryRate).toBe(16.7);
    });
  });

  describe('setPlaying', () => {
    it('brings clock up to now under old playing value before switching to paused', () => {
      const engine = createTraceEngine();

      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      // Start playing, samples from 0 to 1000 ms
      engine.setPlaying(true, 0);
      engine.onSample(sample, 'branch-1', 0);
      engine.onSample(sample, 'branch-1', 1000);

      // Pause at 1000 ms - clock should be at 1 second
      engine.setPlaying(false, 1000);
      const frame = engine.frame(1000);
      
      expect(frame?.clockS).toBe(1);
    });

    it('does not advance clock when switching from paused to playing', () => {
      const engine = createTraceEngine();

      const sample: VitalSigns = {
        simulation_time: 1,
        heart_rate: 75,
        respiratory_rate: 16,
        spo2: 0.98,
        mean_arterial_pressure: 90,
        etco2: 38,
        tidal_volume: 500,
      };

      // Start paused
      engine.setPlaying(false, 0);
      engine.onSample(sample, 'branch-1', 0);

      // Switch to playing at 1000 ms - clock should still be at 0
      engine.setPlaying(true, 1000);
      const frame = engine.frame(1000);
      
      expect(frame?.clockS).toBe(0);
    });
  });
});

// Feature: bedside-monitor, Property 5: Phases are continuous across samples
// **Validates: Requirements 2.9**
describe('Property 5: Phases are continuous across samples', () => {
  it('maintains phase continuity when rates change', () => {
    fc.assert(
      fc.property(
        fc.array(arbSampleWithRates, { minLength: 2, maxLength: 10 }),
        fc.integer({ min: 100, max: 500 }),
        (samples, gapMs) => {
          const engine = createTraceEngine();
          const branchId = 'test-branch';
          
          let nowMs = 1000;
          let previousSegment = null;

          for (const sampleData of samples) {
            const sample: VitalSigns = {
              simulation_time: sampleData.simulationTime,
              heart_rate: sampleData.heartRate,
              respiratory_rate: sampleData.respiratoryRate,
              spo2: 0.98,
              mean_arterial_pressure: 90,
              etco2: 38,
              tidal_volume: 500,
            };

            engine.setPlaying(true, nowMs);
            engine.onSample(sample, branchId, nowMs);
            
            const frame = engine.frame(nowMs);
            if (!frame || frame.segments.length === 0) continue;

            const currentSegment = frame.segments[frame.segments.length - 1];

            // If we have a previous segment, check phase continuity
            if (previousSegment !== null) {
              const dtS = currentSegment.startClockS - previousSegment.startClockS;
              
              // Compute expected cardiac phase at current segment start
              if (isFinite(previousSegment.heartRate) && previousSegment.heartRate > 0) {
                const cardiacAdvance = phaseAdvance(
                  previousSegment.cardiacPhase0,
                  dtS,
                  previousSegment.heartRate
                );
                
                // Current segment's phase should match the advanced phase
                // Allow small floating-point tolerance
                const phaseDiff = Math.abs(currentSegment.cardiacPhase0 - cardiacAdvance.phase);
                expect(phaseDiff).toBeLessThan(0.001);
              }

              // Compute expected respiratory phase at current segment start
              if (isFinite(previousSegment.respiratoryRate) && previousSegment.respiratoryRate > 0) {
                const respiratoryAdvance = phaseAdvance(
                  previousSegment.respiratoryPhase0,
                  dtS,
                  previousSegment.respiratoryRate
                );
                
                const phaseDiff = Math.abs(currentSegment.respiratoryPhase0 - respiratoryAdvance.phase);
                expect(phaseDiff).toBeLessThan(0.001);
              }
            }

            previousSegment = currentSegment;
            nowMs += gapMs;
          }
        }
      ),
      PBT_PARAMS,
    );
  });

  it('handles rate changes from valid to invalid gracefully', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 30, max: 200, noNaN: true }),
        fc.integer({ min: 100, max: 1000 }),
        (initialRate, gapMs) => {
          const engine = createTraceEngine();
          const branchId = 'test-branch';
          
          engine.setPlaying(true, 1000);

          // First sample with valid rate
          const sample1: VitalSigns = {
            simulation_time: 1,
            heart_rate: initialRate,
            respiratory_rate: 16,
            spo2: 0.98,
            mean_arterial_pressure: 90,
            etco2: 38,
            tidal_volume: 500,
          };

          engine.onSample(sample1, branchId, 1000);

          // Second sample with NaN rate
          const sample2: VitalSigns = {
            ...sample1,
            simulation_time: 2,
            heart_rate: NaN,
          };

          engine.onSample(sample2, branchId, 1000 + gapMs);

          const frame = engine.frame(1000 + gapMs);
          expect(frame).not.toBeNull();
          expect(frame?.segments.length).toBe(2);
          
          // Second segment should have NaN rate
          const seg2 = frame?.segments[1];
          expect(seg2?.heartRate).toBeNaN();
        }
      ),
      PBT_PARAMS,
    );
  });
});

// Feature: bedside-monitor, Property 6: R crossings are strictly increasing and correctly spaced
// **Validates: Requirements 2.10**
describe('Property 6: R crossings are strictly increasing and correctly spaced', () => {
  it('produces strictly increasing crossings spaced by 60/rate', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 400, noNaN: true }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        fc.double({ min: 0.1, max: 10, noNaN: true }),
        (rate, fromS, windowSize) => {
          const toS = fromS + windowSize;
          const engine = createTraceEngine();
          
          const sample: VitalSigns = {
            simulation_time: 1,
            heart_rate: rate,
            respiratory_rate: 16,
            spo2: 0.98,
            mean_arterial_pressure: 90,
            etco2: 38,
            tidal_volume: 500,
          };

          engine.onSample(sample, 'branch-1', 1000);
          engine.setPlaying(true, 1000);

          const crossings = engine.rCrossings(fromS, toS);

          // All crossings must be in (fromS, toS]
          for (const t of crossings) {
            expect(t).toBeGreaterThan(fromS);
            expect(t).toBeLessThanOrEqual(toS);
          }

          // All crossings must be strictly increasing
          for (let i = 1; i < crossings.length; i++) {
            expect(crossings[i]).toBeGreaterThan(crossings[i - 1]);
          }

          // Consecutive crossings must be spaced by 60/rate within tolerance
          const expectedPeriod = 60 / rate;
          for (let i = 1; i < crossings.length; i++) {
            const actualPeriod = crossings[i] - crossings[i - 1];
            expect(Math.abs(actualPeriod - expectedPeriod)).toBeLessThan(1e-9);
          }

          // Count should match the number of times Cardiac_Phase passes R_PHASE
          // We compute this independently by tracking phase through the window
          const phaseAtFrom = phaseAdvance(0, fromS, rate);
          const phaseAtTo = phaseAdvance(0, toS, rate);
          
          // Count how many times we pass R_PHASE from fromS to toS
          let expectedCount = 0;
          const totalPhaseAtFrom = phaseAtFrom.phase + phaseAtFrom.cycles;
          const totalPhaseAtTo = phaseAtTo.phase + phaseAtTo.cycles;
          
          // For each integer phase boundary in (totalPhaseAtFrom, totalPhaseAtTo]
          const startCycle = Math.floor(totalPhaseAtFrom);
          const endCycle = Math.floor(totalPhaseAtTo);
          
          for (let cycle = startCycle; cycle <= endCycle; cycle++) {
            const targetTotalPhase = cycle + R_PHASE;
            if (targetTotalPhase > totalPhaseAtFrom && targetTotalPhase <= totalPhaseAtTo) {
              expectedCount++;
            }
          }

          expect(crossings.length).toBe(expectedCount);
        }
      ),
      PBT_PARAMS,
    );
  });
});

// Feature: bedside-monitor, Property 7: Consecutive window crossings concatenate correctly
// **Validates: Requirements 2.10**
describe('Property 7: Consecutive window crossings concatenate correctly', () => {
  it('crossings of consecutive windows (a,b], (b,c] concatenate to (a,c]', () => {
    fc.assert(
      fc.property(
        fc.array(arbSampleWithRates, { minLength: 1, maxLength: 5 }),
        fc.array(fc.double({ min: 0, max: 10, noNaN: true }), { minLength: 2, maxLength: 5 }),
        (samples, cutPoints) => {
          // Sort cut points to get a, b, c, ...
          const sortedCuts = [...cutPoints].sort((x, y) => x - y);
          if (sortedCuts.length < 2) return; // Need at least 2 cut points

          const engine = createTraceEngine();
          const branchId = 'test-branch';
          
          let nowMs = 1000;
          for (const sampleData of samples) {
            const sample: VitalSigns = {
              simulation_time: sampleData.simulationTime,
              heart_rate: sampleData.heartRate,
              respiratory_rate: sampleData.respiratoryRate,
              spo2: 0.98,
              mean_arterial_pressure: 90,
              etco2: 38,
              tidal_volume: 500,
            };

            engine.setPlaying(true, nowMs);
            engine.onSample(sample, branchId, nowMs);
            nowMs += 500;
          }

          // Test all pairs of consecutive windows
          for (let i = 0; i < sortedCuts.length - 1; i++) {
            const a = sortedCuts[i];
            const b = sortedCuts[i + 1];
            
            // Get crossings for (a, b]
            const crossingsAB = engine.rCrossings(a, b);
            
            // For each subsequent cut point, test concatenation
            for (let j = i + 2; j < sortedCuts.length; j++) {
              const c = sortedCuts[j];
              
              // Get crossings for (b, c]
              const crossingsBC = engine.rCrossings(b, c);
              
              // Get crossings for (a, c]
              const crossingsAC = engine.rCrossings(a, c);
              
              // Concatenation should match
              const concatenated = [...crossingsAB, ...crossingsBC];
              
              expect(concatenated.length).toBe(crossingsAC.length);
              
              for (let k = 0; k < concatenated.length; k++) {
                expect(Math.abs(concatenated[k] - crossingsAC[k])).toBeLessThan(1e-9);
              }
            }
          }
        }
      ),
      PBT_PARAMS,
    );
  });
});
