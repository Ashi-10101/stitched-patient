/**
 * Pure Trace_Time function for bedside monitor clock advancement.
 * Feature: bedside-monitor
 */

export const TRACE_STALL_MS = 2000;

export interface TraceClock {
  branchId: string;
  clockS: number;
  atMs: number;
}

export interface TraceTimeInput {
  nowMs: number;
  branchId: string;
  arrivalsMs: readonly number[]; // arrival Wall_Clock_Times of the current Branch's samples, ascending
  playing: boolean;
  previous: TraceClock | null;
}

/**
 * Compute the Trace_Clock.
 * Requirements 2.1-2.7: Trace_Clock advances only during Wall_Clock_Time within
 * TRACE_STALL_MS after some sample arrival, and only while playing.
 * Playback_Speed is not an input (Req 2.1).
 */
export function traceTime(input: TraceTimeInput): TraceClock | null {
  const { nowMs, branchId, arrivalsMs, playing, previous } = input;

  // Rule 1: No arrivals → return null (Req 2.7)
  if (arrivalsMs.length === 0) {
    return null;
  }

  // Rule 2: previous is null or belongs to another Branch → return initial clock (Req 2.8)
  if (previous === null || previous.branchId !== branchId) {
    return { branchId, clockS: 0, atMs: nowMs };
  }

  // Rule 3: nowMs <= previous.atMs → return previous unchanged (no backwards step)
  if (nowMs <= previous.atMs) {
    return previous;
  }

  // Rule 4: Not playing → return previous clock with updated atMs (Req 2.3)
  if (!playing) {
    return { ...previous, atMs: nowMs };
  }

  // Rule 5: Playing → count covered time (Req 2.2, 2.4, 2.5)
  // clockS = previous.clockS + |[previous.atMs, nowMs] ∩ ⋃ₖ [aₖ, aₖ + TRACE_STALL_MS]| / 1000

  // Merge intervals [aₖ, aₖ + TRACE_STALL_MS]
  const stallIntervals: Array<[number, number]> = arrivalsMs.map(a => [a, a + TRACE_STALL_MS]);
  
  // Sort and merge overlapping intervals
  stallIntervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  
  for (const interval of stallIntervals) {
    if (merged.length === 0 || merged[merged.length - 1][1] < interval[0]) {
      merged.push(interval);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], interval[1]);
    }
  }

  // Intersect [previous.atMs, nowMs] with the merged intervals
  let coveredMs = 0;
  const spanStart = previous.atMs;
  const spanEnd = nowMs;

  for (const [start, end] of merged) {
    const intersectStart = Math.max(spanStart, start);
    const intersectEnd = Math.min(spanEnd, end);
    if (intersectStart < intersectEnd) {
      coveredMs += intersectEnd - intersectStart;
    }
  }

  const clockS = previous.clockS + coveredMs / 1000;

  return { branchId, clockS, atMs: nowMs };
}
