/**
 * Tests for waveform shape functions.
 * Feature: bedside-monitor
 */

import { describe, it, expect } from 'vitest';
import {
  phaseAdvance,
  ecgShape,
  plethShape,
  capnoShape,
  traceBaseline,
  R_PHASE,
  CAPNO_SCALE_MAX_MMHG,
} from './waveforms';
import * as fs from 'fs';
import * as path from 'path';

describe('phaseAdvance', () => {
  it('wraps phase at 1', () => {
    const result = phaseAdvance(0.8, 60, 60); // 0.8 + 60*60/60 = 0.8 + 60 = 60.8
    expect(result.phase).toBeCloseTo(0.8, 10);
    expect(result.cycles).toBe(60);
  });

  it('advances several cycles in one step', () => {
    const result = phaseAdvance(0.5, 180, 60); // 0.5 + 180*60/60 = 0.5 + 180 = 180.5
    expect(result.phase).toBeCloseTo(0.5, 10);
    expect(result.cycles).toBe(180);
  });

  it('returns unchanged phase and 0 cycles for rate 0', () => {
    const result = phaseAdvance(0.3, 10, 0);
    expect(result.phase).toBe(0.3);
    expect(result.cycles).toBe(0);
  });

  it('returns unchanged phase and 0 cycles for negative rate', () => {
    const result = phaseAdvance(0.5, 10, -50);
    expect(result.phase).toBe(0.5);
    expect(result.cycles).toBe(0);
  });

  it('returns unchanged phase and 0 cycles for non-finite rate', () => {
    expect(phaseAdvance(0.5, 10, NaN)).toEqual({ phase: 0.5, cycles: 0 });
    expect(phaseAdvance(0.5, 10, Infinity)).toEqual({ phase: 0.5, cycles: 0 });
    expect(phaseAdvance(0.5, 10, -Infinity)).toEqual({ phase: 0.5, cycles: 0 });
  });

  it('returns unchanged phase and 0 cycles for non-finite dt', () => {
    expect(phaseAdvance(0.5, NaN, 60)).toEqual({ phase: 0.5, cycles: 0 });
    expect(phaseAdvance(0.5, Infinity, 60)).toEqual({ phase: 0.5, cycles: 0 });
  });
});

describe('ecgShape', () => {
  it('has maximum at R_PHASE', () => {
    const rValue = ecgShape(R_PHASE);
    expect(rValue).toBeCloseTo(1.0, 2);
    
    // Check nearby values are less
    expect(ecgShape(R_PHASE - 0.01)).toBeLessThan(rValue);
    expect(ecgShape(R_PHASE + 0.01)).toBeLessThan(rValue);
  });

  it('is at baseline near phase 0', () => {
    expect(ecgShape(0)).toBeCloseTo(0, 2);
  });

  it('is at baseline near phase 1', () => {
    expect(ecgShape(0.99)).toBeCloseTo(0, 2);
  });

  it('stays within range [-1, 1]', () => {
    for (let phase = 0; phase < 1; phase += 0.01) {
      const value = ecgShape(phase);
      expect(value).toBeGreaterThanOrEqual(-1);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});

describe('plethShape', () => {
  it('stays within range [0, 1]', () => {
    for (let phase = 0; phase < 1; phase += 0.01) {
      const value = plethShape(phase);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('has equal ends at 0 and 1', () => {
    const start = plethShape(0);
    const nearEnd = plethShape(0.99);
    expect(start).toBeCloseTo(0, 2);
    expect(nearEnd).toBeCloseTo(0, 2);
  });

  it('is zero before foot at 0.36', () => {
    expect(plethShape(0.1)).toBe(0);
    expect(plethShape(0.35)).toBe(0);
  });

  it('is zero after 0.95', () => {
    expect(plethShape(0.95)).toBe(0);
    expect(plethShape(0.99)).toBe(0);
  });

  it('reaches maximum around 0.48', () => {
    const peak = plethShape(0.48);
    expect(peak).toBeCloseTo(1.0, 2);
  });
});

describe('capnoShape', () => {
  it('is 0 during inspiration (phase < 0.40)', () => {
    expect(capnoShape(0.1, 40)).toBe(0);
    expect(capnoShape(0.39, 40)).toBe(0);
  });

  it('plateau height is proportional to etco2', () => {
    const halfScale = CAPNO_SCALE_MAX_MMHG / 2;
    const plateauHalf = capnoShape(0.65, halfScale);
    const plateauFull = capnoShape(0.65, CAPNO_SCALE_MAX_MMHG);
    
    expect(plateauHalf).toBeCloseTo(0.5, 2);
    expect(plateauFull).toBeCloseTo(1.0, 2);
  });

  it('clamps values above CAPNO_SCALE_MAX_MMHG', () => {
    const plateau = capnoShape(0.65, CAPNO_SCALE_MAX_MMHG * 2);
    expect(plateau).toBeCloseTo(1.0, 2);
  });

  it('clamps negative values to 0', () => {
    const plateau = capnoShape(0.65, -10);
    expect(plateau).toBe(0);
  });

  it('returns null when etco2Displayed is missing', () => {
    expect(capnoShape(0.5, null)).toBeNull();
    expect(capnoShape(0.5, undefined)).toBeNull();
  });

  it('returns null when etco2Displayed is not finite', () => {
    expect(capnoShape(0.5, NaN)).toBeNull();
    expect(capnoShape(0.5, Infinity)).toBeNull();
    expect(capnoShape(0.5, -Infinity)).toBeNull();
  });

  it('is zero after expiration (phase >= 0.92)', () => {
    expect(capnoShape(0.92, 40)).toBe(0);
    expect(capnoShape(0.95, 40)).toBe(0);
  });
});

describe('traceBaseline', () => {
  it('returns 0 for ecg', () => {
    expect(traceBaseline('ecg')).toBe(0);
  });

  it('returns 0 for pleth', () => {
    expect(traceBaseline('pleth')).toBe(0);
  });

  it('returns 0 for capno', () => {
    expect(traceBaseline('capno')).toBe(0);
  });
});

describe('source text check', () => {
  it('has TODO(author) comment naming open question 1', () => {
    const sourceFile = path.join(__dirname, 'waveforms.ts');
    const source = fs.readFileSync(sourceFile, 'utf-8');
    
    expect(source).toContain('TODO(author)');
    expect(source).toContain('open question 1');
  });
});

// Property-based tests
import fc from 'fast-check';
import { PBT_PARAMS } from '@/test/pbt';
import { arbPhase, arbDt, arbPositiveRate, arbInvalidRate } from '@/test/generators';

// Feature: bedside-monitor, Property 1: Phase_Advance is additive and ignores invalid rates
// Validates: Requirements 1.2, 1.3, 1.9
describe('Property 1: Phase_Advance is additive and ignores invalid rates', () => {
  it('phaseAdvance(p, dt1+dt2, r) equals two steps when r > 0 and finite', () => {
    fc.assert(
      fc.property(
        arbPhase,
        arbDt,
        arbDt,
        arbPositiveRate,
        (phase, dt1, dt2, rate) => {
          const oneStep = phaseAdvance(phase, dt1 + dt2, rate);
          const step1 = phaseAdvance(phase, dt1, rate);
          const step2 = phaseAdvance(step1.phase, dt2, rate);
          
          const twoStepsSum = step1.cycles + step2.cycles + step2.phase;
          const oneStepSum = oneStep.cycles + oneStep.phase;
          expect(oneStepSum).toBeCloseTo(twoStepsSum, 9);
          expect(oneStep.phase).toBeGreaterThanOrEqual(0);
          expect(oneStep.phase).toBeLessThan(1);
          expect(oneStep.cycles).toBeGreaterThanOrEqual(0);
          expect(Number.isInteger(oneStep.cycles)).toBe(true);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('invalid rates leave phase unchanged', () => {
    fc.assert(
      fc.property(
        arbPhase,
        arbDt,
        arbInvalidRate,
        (phase, dt, invalidRate) => {
          const result = phaseAdvance(phase, dt, invalidRate);
          expect(result.phase).toBe(phase);
          expect(result.cycles).toBe(0);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('non-finite dt leaves phase unchanged', () => {
    fc.assert(
      fc.property(
        arbPhase,
        fc.oneof(fc.constant(NaN), fc.constant(Infinity), fc.constant(-Infinity)),
        arbPositiveRate,
        (phase, invalidDt, rate) => {
          const result = phaseAdvance(phase, invalidDt, rate);
          expect(result.phase).toBe(phase);
          expect(result.cycles).toBe(0);
        },
      ),
      PBT_PARAMS,
    );
  });
});

// Feature: bedside-monitor, Property 2: Cardiac shapes stay in range and join across cycles
// Validates: Requirements 1.4, 1.5
describe('Property 2: Cardiac shapes stay in range and join across cycles', () => {
  it('ecgShape stays in [-1, 1] for all phases', () => {
    fc.assert(
      fc.property(arbPhase, (phase) => {
        const value = ecgShape(phase);
        expect(value).toBeGreaterThanOrEqual(-1);
        expect(value).toBeLessThanOrEqual(1);
      }),
      PBT_PARAMS,
    );
  });

  it('plethShape stays in [0, 1] for all phases', () => {
    fc.assert(
      fc.property(arbPhase, (phase) => {
        const value = plethShape(phase);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }),
      PBT_PARAMS,
    );
  });

  it('ecgShape joins smoothly at cycle boundaries', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e-6, noNaN: true, minExcluded: true }), (epsilon) => {
        const atZero = ecgShape(0);
        const nearOne = ecgShape(1 - epsilon);
        expect(Math.abs(atZero - nearOne)).toBeLessThanOrEqual(1e-6);
        expect(atZero).toBeCloseTo(traceBaseline('ecg'), 6);
      }),
      PBT_PARAMS,
    );
  });

  it('plethShape joins smoothly at cycle boundaries', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e-6, noNaN: true, minExcluded: true }), (epsilon) => {
        const atZero = plethShape(0);
        const nearOne = plethShape(1 - epsilon);
        expect(Math.abs(atZero - nearOne)).toBeLessThanOrEqual(1e-6);
        expect(atZero).toBeCloseTo(traceBaseline('pleth'), 6);
      }),
      PBT_PARAMS,
    );
  });

  it('pleth is zero up to R_PHASE and maximum is after R_PHASE', () => {
    // pleth is 0 for every phase in [0, R_PHASE]
    for (let phase = 0; phase <= R_PHASE; phase += 0.001) {
      expect(plethShape(phase)).toBe(0);
    }
    
    // Find maximum on a dense grid [0, 1)
    let maxValue = -Infinity;
    let maxPhase = 0;
    for (let phase = 0; phase < 1; phase += 0.0005) {
      const value = plethShape(phase);
      if (value > maxValue) {
        maxValue = value;
        maxPhase = phase;
      }
    }
    
    expect(maxPhase).toBeGreaterThan(R_PHASE);
  });
});

// Feature: bedside-monitor, Property 3: The capnogram is monotone in EtCO2 and peaks at the plateau height
// Validates: Requirements 1.6, 1.7, 1.10
describe('Property 3: The capnogram is monotone in EtCO2 and peaks at the plateau height', () => {
  it('capnoShape is monotone in etco2 for any phase and finite a <= b', () => {
    fc.assert(
      fc.property(
        arbPhase,
        fc.double({ min: -100, max: 500, noNaN: true }),
        fc.double({ min: -100, max: 500, noNaN: true }),
        (phase, a, b) => {
          if (a > b) return; // only test when a <= b
          
          const valueA = capnoShape(phase, a);
          const valueB = capnoShape(phase, b);
          
          if (valueA !== null && valueB !== null) {
            expect(valueA).toBeLessThanOrEqual(valueB);
          }
        },
      ),
      PBT_PARAMS,
    );
  });

  it('capnoShape is 0 for every phase in [0, 0.40)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 0.40, noNaN: true, maxExcluded: true }),
        fc.double({ min: 0, max: 200, noNaN: true }),
        (phase, etco2) => {
          const value = capnoShape(phase, etco2);
          expect(value).toBe(0);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('capnoShape maximum over a dense grid equals clamped normalized etco2', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 200, noNaN: true }),
        (etco2) => {
          const expectedMax = Math.max(0, Math.min(1, etco2 / CAPNO_SCALE_MAX_MMHG));
          
          // Find maximum on a dense grid (at least 2000 points)
          let maxValue = -Infinity;
          for (let phase = 0; phase < 1; phase += 1 / 2000) {
            const value = capnoShape(phase, etco2);
            if (value !== null && value > maxValue) {
              maxValue = value;
            }
          }
          
          expect(maxValue).toBeCloseTo(expectedMax, 9);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('capnoShape returns null for invalid etco2', () => {
    fc.assert(
      fc.property(
        arbPhase,
        fc.oneof(
          fc.constant(null),
          fc.constant(undefined),
          fc.constant(NaN),
          fc.constant(Infinity),
          fc.constant(-Infinity),
        ),
        (phase, invalidEtco2) => {
          const value = capnoShape(phase, invalidEtco2 as any);
          expect(value).toBeNull();
        },
      ),
      PBT_PARAMS,
    );
  });

  it('capnoShape stays in [0, 1] when etco2 is valid', () => {
    fc.assert(
      fc.property(
        arbPhase,
        fc.double({ min: 0, max: 200, noNaN: true }),
        (phase, etco2) => {
          const value = capnoShape(phase, etco2);
          if (value !== null) {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(1);
          }
        },
      ),
      PBT_PARAMS,
    );
  });
});
