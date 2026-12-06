/**
 * Pure waveform shape functions for bedside monitor traces.
 * Feature: bedside-monitor
 */

export type TraceKind = 'ecg' | 'pleth' | 'capno';

export interface PhaseStep {
  phase: number;
  cycles: number;
}

// TODO(author): Shape constants below are illustrative drafts from bedside-monitor spec.
// See open question 1: verify clinical accuracy of R_PHASE timing, ECG bump parameters,
// plethysmograph shape breakpoints, capnogram timing (0.40, 0.48, 0.85, 0.92),
// and CAPNO_SCALE_MAX_MMHG display scale value.

/** Phase of the ECG R peak within the cardiac cycle. */
export const R_PHASE = 0.30;

/** Display scale maximum for capnogram, in mmHg. Not a threshold. */
export const CAPNO_SCALE_MAX_MMHG = 60;

/**
 * Raised-cosine bump with compact support.
 * Returns a·(1 + cos(π(x−c)/w))/2 for |x−c| < w, and 0 elsewhere.
 */
function bump(x: number, center: number, halfWidth: number, amplitude: number): number {
  const dist = Math.abs(x - center);
  if (dist >= halfWidth) return 0;
  return amplitude * (1 + Math.cos(Math.PI * (x - center) / halfWidth)) / 2;
}

/**
 * Advance a phase by time and rate.
 * Requirements 1.2, 1.3: Returns frac/int of p + dt*r/60.
 * Unchanged phase and 0 cycles for r <= 0 or non-finite r (or non-finite dt).
 */
export function phaseAdvance(phase: number, dtS: number, ratePerMin: number): PhaseStep {
  // Handle invalid rates or time
  if (!isFinite(dtS) || !isFinite(ratePerMin) || ratePerMin <= 0) {
    return { phase, cycles: 0 };
  }

  const totalPhase = phase + (dtS * ratePerMin) / 60;
  const cycles = Math.floor(totalPhase);
  const newPhase = totalPhase - cycles;

  return { phase: newPhase, cycles };
}

/** The ECG bumps as [center, halfWidth, amplitude], in P, Q, R, S, T order. */
const ECG_BUMPS: readonly (readonly [number, number, number])[] = [
  [0.14, 0.05, 0.12], // P
  [0.27, 0.015, -0.12], // Q
  [R_PHASE, 0.015, 1.0], // R
  [0.33, 0.015, -0.25], // S
  [0.56, 0.08, 0.30], // T
];

/**
 * ECG shape: P, Q, R, S, T bumps.
 * Requirement 1.4: Returns value in [-1, 1].
 */
export function ecgShape(phase: number): number {
  let value = 0;
  for (const [center, halfWidth, amplitude] of ECG_BUMPS) {
    value += bump(phase, center, halfWidth, amplitude);
  }
  return value;
}

/**
 * Phases of the narrow peaks and troughs that one sample per device-pixel
 * column can step over. The ECG bumps do not overlap, so each center is an
 * extremum of the sum. The Pleth and Capno features span many columns at every
 * Trace_Window, so they list none.
 */
export const TRACE_PEAK_PHASES: Readonly<Record<TraceKind, readonly number[]>> = {
  ecg: ECG_BUMPS.map(([center]) => center),
  pleth: [],
  capno: [],
};

/**
 * Plethysmograph shape: foot at 0.36, rise to peak at 0.48, fall with dicrotic notch to 0.95.
 * Requirement 1.5: Returns value in [0, 1]. Pulse rises after R_PHASE.
 */
export function plethShape(phase: number): number {
  // Zero from 0 to 0.36 and from 0.95 to 1
  if (phase < 0.36 || phase >= 0.95) {
    return 0;
  }

  // Rise from 0.36 to 0.48 using (1 - cos)/2
  if (phase < 0.48) {
    const t = (phase - 0.36) / (0.48 - 0.36);
    return (1 - Math.cos(Math.PI * t)) / 2;
  }

  // Fall from 1.0 at 0.48 to 0 at 0.95 using cosine decay
  const fallProgress = (phase - 0.48) / (0.95 - 0.48);
  const fallValue = (1 + Math.cos(Math.PI * fallProgress)) / 2;
  
  // Add dicrotic notch bump
  const dicroticBump = bump(phase, 0.66, 0.04, 0.08);
  
  return Math.min(1, fallValue + dicroticBump);
}

/**
 * Capnogram shape: inspiration at 0, plateau proportional to etco2.
 * Requirement 1.6, 1.7: Returns h·f(phase) where h = clamp(etco2/CAPNO_SCALE_MAX_MMHG, 0, 1).
 * Returns null when etco2Displayed is missing or not finite.
 */
export function capnoShape(phase: number, etco2Displayed: number | null | undefined): number | null {
  if (etco2Displayed == null || !isFinite(etco2Displayed)) {
    return null;
  }

  // Clamp the height factor
  const h = Math.max(0, Math.min(1, etco2Displayed / CAPNO_SCALE_MAX_MMHG));

  // f(phase) function
  let f: number;
  if (phase < 0.40) {
    // Inspiration: zero
    f = 0;
  } else if (phase < 0.48) {
    // Upstroke: raised-cosine from 0 to 1
    const t = (phase - 0.40) / (0.48 - 0.40);
    f = (1 - Math.cos(Math.PI * t)) / 2;
  } else if (phase <= 0.85) {
    // Plateau
    f = 1;
  } else if (phase < 0.92) {
    // Downstroke: raised-cosine from 1 to 0
    const t = (phase - 0.85) / (0.92 - 0.85);
    f = (1 + Math.cos(Math.PI * t)) / 2;
  } else {
    // Expiration complete
    f = 0;
  }

  return h * f;
}

/**
 * Baseline value for each trace kind.
 * Requirement 1.8: ECG 0, pleth 0, capno 0.
 */
export function traceBaseline(kind: TraceKind): number {
  return 0;
}
