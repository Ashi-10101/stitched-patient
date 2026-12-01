/**
 * Trace_Engine: manages rate segments and phases for bedside monitor traces.
 * Feature: bedside-monitor
 */

import type { VitalSigns } from '@/types';
import { readVital, displayedValue } from './vitals';
import { traceTime, type TraceClock, TRACE_STALL_MS } from './traceTime';
import { phaseAdvance, R_PHASE } from './waveforms';

export interface TraceSegment {
  startClockS: number;
  heartRate: number; // raw (readVital), NaN when missing
  respiratoryRate: number; // raw, NaN when missing
  etco2Displayed: number | null; // displayedValue('etCO2', …)
  cardiacPhase0: number; // Cardiac_Phase at startClockS
  respiratoryPhase0: number; // Respiratory_Phase at startClockS
}

export interface TraceFrame {
  branchId: string;
  clockS: number;
  segments: readonly TraceSegment[]; // ascending startClockS; pruned to the longest Trace_Window
  sampleSeq: number; // increases by one per accepted sample
}

export interface TraceEngine {
  onSample(sample: VitalSigns, branchId: string, nowMs: number): void;
  setPlaying(playing: boolean, nowMs: number): void;
  reset(): void;
  frame(nowMs: number): TraceFrame | null;
  clockAt(nowMs: number): number | null;
  /** Wall time up to which the clock keeps advancing without a new sample; null when paused or without a clock. */
  advancingUntilMs(nowMs: number): number | null;
  /** Trace_Clock times in (fromS, toS] at which the Cardiac_Phase passes R_PHASE, using the segments' rates. */
  rCrossings(fromS: number, toS: number): number[];
  subscribe(listener: () => void): () => void;
}

// Longest Trace_Window used for pruning (design constant, can be adjusted)
const MAX_TRACE_WINDOW_S = 12;

export function createTraceEngine(): TraceEngine {
  let currentBranchId: string | null = null;
  let traceClock: TraceClock | null = null;
  let arrivalsMs: number[] = [];
  let segments: TraceSegment[] = [];
  let sampleSeq = 0;
  let playing = false;
  let cardiacPhase = 0;
  let respiratoryPhase = 0;
  const listeners: Array<() => void> = [];

  function notify(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function updateClock(nowMs: number): void {
    if (currentBranchId === null) {
      traceClock = null;
      return;
    }
    traceClock = traceTime({
      nowMs,
      branchId: currentBranchId,
      arrivalsMs,
      playing,
      previous: traceClock,
    });
  }

  function pruneSegments(clockS: number): void {
    const cutoff = clockS - MAX_TRACE_WINDOW_S;
    const keepIndex = segments.findIndex(seg => seg.startClockS > cutoff);
    if (keepIndex > 0) {
      segments = segments.slice(keepIndex - 1); // Keep one before the cutoff for continuity
    }
  }

  function pruneArrivals(): void {
    if (arrivalsMs.length === 0) return;
    const latest = arrivalsMs[arrivalsMs.length - 1];
    const cutoff = latest - TRACE_STALL_MS;
    const keepIndex = arrivalsMs.findIndex(a => a > cutoff);
    if (keepIndex > 0) {
      arrivalsMs = arrivalsMs.slice(keepIndex);
    }
  }

  return {
    onSample(sample: VitalSigns, branchId: string, nowMs: number): void {
      // Reset on branch change (Req 2.8)
      if (currentBranchId !== null && currentBranchId !== branchId) {
        currentBranchId = branchId;
        traceClock = null;
        arrivalsMs = [];
        segments = [];
        sampleSeq = 0;
        cardiacPhase = 0;
        respiratoryPhase = 0;
      }

      if (currentBranchId === null) {
        currentBranchId = branchId;
      }

      // Record arrival BEFORE updating clock (Req 2.9)
      arrivalsMs.push(nowMs);
      pruneArrivals();

      // Update clock with the new arrival
      updateClock(nowMs);

      if (traceClock === null) {
        // Should not happen after updateClock with an arrival, but safety
        return;
      }

      // Close open segment and compute phases at current clock
      const clockS = traceClock.clockS;

      // If we have a previous segment, advance phases from it
      if (segments.length > 0) {
        const lastSeg = segments[segments.length - 1];
        const dtS = clockS - lastSeg.startClockS;

        const cardiacStep = phaseAdvance(lastSeg.cardiacPhase0, dtS, lastSeg.heartRate);
        cardiacPhase = cardiacStep.phase;

        const respiratoryStep = phaseAdvance(lastSeg.respiratoryPhase0, dtS, lastSeg.respiratoryRate);
        respiratoryPhase = respiratoryStep.phase;
      }

      // Open new segment with new sample's rates (Req 2.9)
      const heartRateRaw = readVital(sample, 'heartRate');
      const respiratoryRateRaw = readVital(sample, 'respiratoryRate');
      const etco2Raw = readVital(sample, 'etCO2');
      const etco2Disp = etco2Raw !== undefined ? displayedValue('etCO2', etco2Raw) ?? null : null;

      const newSegment: TraceSegment = {
        startClockS: clockS,
        heartRate: heartRateRaw ?? NaN,
        respiratoryRate: respiratoryRateRaw ?? NaN,
        etco2Displayed: etco2Disp,
        cardiacPhase0: cardiacPhase,
        respiratoryPhase0: respiratoryPhase,
      };

      segments.push(newSegment);
      pruneSegments(clockS);
      sampleSeq++;

      notify();
    },

    setPlaying(newPlaying: boolean, nowMs: number): void {
      // Update clock with OLD playing state before changing
      updateClock(nowMs);
      playing = newPlaying;
      notify();
    },

    reset(): void {
      currentBranchId = null;
      traceClock = null;
      arrivalsMs = [];
      segments = [];
      sampleSeq = 0;
      cardiacPhase = 0;
      respiratoryPhase = 0;
      playing = false;
      notify();
    },

    frame(nowMs: number): TraceFrame | null {
      updateClock(nowMs);
      if (traceClock === null) {
        return null;
      }
      return {
        branchId: traceClock.branchId,
        clockS: traceClock.clockS,
        segments: [...segments],
        sampleSeq,
      };
    },

    clockAt(nowMs: number): number | null {
      updateClock(nowMs);
      return traceClock?.clockS ?? null;
    },

    advancingUntilMs(nowMs: number): number | null {
      if (!playing || arrivalsMs.length === 0 || traceClock === null) {
        return null;
      }
      const latestArrival = arrivalsMs[arrivalsMs.length - 1];
      return latestArrival + TRACE_STALL_MS;
    },

    rCrossings(fromS: number, toS: number): number[] {
      const crossings: number[] = [];

      for (const seg of segments) {
        // Skip segments that end before fromS
        const nextSegStart = segments[segments.indexOf(seg) + 1]?.startClockS ?? Infinity;
        if (nextSegStart <= fromS) continue;

        // Skip segments that start after toS
        if (seg.startClockS >= toS) break;

        // Check if rate is valid
        if (!isFinite(seg.heartRate) || seg.heartRate <= 0) continue;

        // Find crossings in this segment
        const segStart = Math.max(seg.startClockS, fromS);
        const segEnd = Math.min(nextSegStart, toS);

        const period = 60 / seg.heartRate;
        const phaseAtSegStart = seg.cardiacPhase0;

        // Time from segment start to our query start
        const dtStart = segStart - seg.startClockS;
        const phaseAdvanceAtStart = phaseAdvance(phaseAtSegStart, dtStart, seg.heartRate);
        const phaseStart = phaseAdvanceAtStart.phase;

        // Compute the first crossing time
        let firstCrossingTime: number;
        if (phaseStart <= R_PHASE) {
          // Next R_PHASE is in the current cycle
          const phaseDiff = R_PHASE - phaseStart;
          firstCrossingTime = segStart + phaseDiff * period;
        } else {
          // Next R_PHASE is in the next cycle
          const phaseDiff = 1 - phaseStart + R_PHASE;
          firstCrossingTime = segStart + phaseDiff * period;
        }

        // Add all crossings in the window (fromS, toS] that belong to this segment
        let tCrossing = firstCrossingTime;
        while (tCrossing <= toS && tCrossing < nextSegStart) {
          if (tCrossing > fromS) {
            crossings.push(tCrossing);
          }
          tCrossing += period;
        }
      }

      return crossings;
    },

    subscribe(listener: () => void): () => void {
      listeners.push(listener);
      return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
      };
    },
  };
}
