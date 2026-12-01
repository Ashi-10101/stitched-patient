/**
 * Branch panel refresher (bedside-monitor spec, Requirements 12.1-12.6).
 *
 * Loads fresh event counts and Checkpoint lists without blocking the UI.
 */

import type { CheckpointMetadata, SessionMetadata } from '@/types';

/** Periodic refresh interval in milliseconds (UI constant, Requirement 12.3). */
export const BRANCH_PANEL_REFRESH_MS = 10_000;

export interface BranchPanelRefresher {
  /** Starts one refresh unless one is pending. */
  refresh(): void;
  /** Periodic refresh on (Clinician_View shown and playing) or off. */
  setPeriodic(on: boolean): void;
  /** A fork started or the current Branch changed: results of pending refreshes are discarded. */
  invalidate(): void;
  dispose(): void;
}

export function createBranchPanelRefresher(deps: {
  clock: Pick<MonitorClock, 'setTimeout' | 'clearTimeout'>;
  load(): Promise<{ session: SessionMetadata; byBranch: Record<string, CheckpointMetadata[]> }>;
  currentBranchId(): string | null;
  apply(result: { session: SessionMetadata; byBranch: Record<string, CheckpointMetadata[]> }): void;
}): BranchPanelRefresher {
  let pending = false;
  let epoch = 0;
  let periodicHandle: unknown = null;

  const { clock, load, currentBranchId, apply } = deps;

  function refresh(): void {
    if (pending) return;

    const refreshEpoch = epoch;
    const refreshBranchId = currentBranchId();
    pending = true;

    load()
      .then((result) => {
        // Apply only if epoch unchanged, branch unchanged, and session's current_branch_id matches
        if (epoch === refreshEpoch && currentBranchId() === refreshBranchId) {
          if (result.session.current_branch_id === refreshBranchId) {
            apply(result);
          }
        }
      })
      .catch(() => {
        // Failure does nothing (Requirement 12.5)
      })
      .finally(() => {
        pending = false;
      });
  }

  function setPeriodic(on: boolean): void {
    if (periodicHandle !== null) {
      clock.clearTimeout(periodicHandle);
      periodicHandle = null;
    }

    if (on) {
      const tick = (): void => {
        refresh();
        periodicHandle = clock.setTimeout(tick, BRANCH_PANEL_REFRESH_MS);
      };
      periodicHandle = clock.setTimeout(tick, BRANCH_PANEL_REFRESH_MS);
    }
  }

  function invalidate(): void {
    epoch++;
  }

  function dispose(): void {
    if (periodicHandle !== null) {
      clock.clearTimeout(periodicHandle);
      periodicHandle = null;
    }
  }

  return { refresh, setPeriodic, invalidate, dispose };
}

/** Local type to avoid importing engineClient in app code (see note 1). */
interface MonitorClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
