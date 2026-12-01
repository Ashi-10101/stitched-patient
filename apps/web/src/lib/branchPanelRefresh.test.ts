/**
 * Tests for Branch panel refresher (bedside-monitor spec, Requirement 14.9).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createBranchPanelRefresher, BRANCH_PANEL_REFRESH_MS } from './branchPanelRefresh';
import { createFakeClock, type FakeClock } from '@/test/fakeClock';
import type { SessionMetadata, CheckpointMetadata } from '@/types';

describe('createBranchPanelRefresher', () => {
  let clock: FakeClock;
  let loadCalls: number;
  let loadResult: { session: SessionMetadata; byBranch: Record<string, CheckpointMetadata[]> } | null;
  let loadError: boolean;
  let currentBranch: string | null;
  let applyCalls: Array<{ session: SessionMetadata; byBranch: Record<string, CheckpointMetadata[]> }>;

  beforeEach(() => {
    clock = createFakeClock();
    loadCalls = 0;
    loadError = false;
    currentBranch = 'main';
    applyCalls = [];
    loadResult = {
      session: {
        session_id: 'test',
        case_id: 'test-case',
        current_branch_id: 'main',
        branches: [{ branch_id: 'main', created_at: '', event_count: 1 }],
        created_at: '',
      },
      byBranch: { main: [] },
    };
  });

  function createRefresher() {
    return createBranchPanelRefresher({
      clock,
      load: async () => {
        loadCalls++;
        if (loadError) throw new Error('Load failed');
        return loadResult!;
      },
      currentBranchId: () => currentBranch,
      apply: (result) => {
        applyCalls.push(result);
      },
    });
  }

  it('refresh() triggers one load and applies the result', async () => {
    const refresher = createRefresher();
    refresher.refresh();

    // Flush promises
    await Promise.resolve();
    await Promise.resolve();

    expect(loadCalls).toBe(1);
    expect(applyCalls).toHaveLength(1);
    expect(applyCalls[0]).toBe(loadResult);
  });

  it('refresh() does nothing while another refresh is pending', async () => {
    const refresher = createRefresher();
    refresher.refresh();
    refresher.refresh();
    refresher.refresh();

    await Promise.resolve();
    await Promise.resolve();

    expect(loadCalls).toBe(1);
    expect(applyCalls).toHaveLength(1);
  });

  it('setPeriodic(true) triggers refresh every BRANCH_PANEL_REFRESH_MS', async () => {
    const refresher = createRefresher();
    refresher.setPeriodic(true);

    expect(loadCalls).toBe(0); // Not immediate

    await clock.advance(BRANCH_PANEL_REFRESH_MS);
    expect(loadCalls).toBe(1);

    await clock.advance(BRANCH_PANEL_REFRESH_MS);
    expect(loadCalls).toBe(2);

    await clock.advance(BRANCH_PANEL_REFRESH_MS);
    expect(loadCalls).toBe(3);
  });

  it('setPeriodic(false) stops periodic refresh', async () => {
    const refresher = createRefresher();
    refresher.setPeriodic(true);

    await clock.advance(BRANCH_PANEL_REFRESH_MS);
    expect(loadCalls).toBe(1);

    refresher.setPeriodic(false);
    await clock.advance(BRANCH_PANEL_REFRESH_MS * 3);
    expect(loadCalls).toBe(1); // No new refresh
  });

  it('a failed load does not call apply', async () => {
    loadError = true;
    const refresher = createRefresher();
    refresher.refresh();

    await Promise.resolve();
    await Promise.resolve();

    expect(loadCalls).toBe(1);
    expect(applyCalls).toHaveLength(0);
  });

  it('invalidate() discards pending refresh results', async () => {
    const refresher = createRefresher();
    refresher.refresh();

    // Invalidate before load completes
    refresher.invalidate();

    await Promise.resolve();
    await Promise.resolve();

    expect(loadCalls).toBe(1);
    expect(applyCalls).toHaveLength(0); // Result discarded
  });

  it('result is discarded when currentBranchId changes during load', async () => {
    const refresher = createRefresher();
    refresher.refresh();

    // Change branch before load completes
    currentBranch = 'other-branch';

    await Promise.resolve();
    await Promise.resolve();

    expect(loadCalls).toBe(1);
    expect(applyCalls).toHaveLength(0);
  });

  it('result is discarded when session.current_branch_id differs from recorded branch', async () => {
    const refresher = createRefresher();
    currentBranch = 'main';
    loadResult!.session.current_branch_id = 'different-branch';

    refresher.refresh();

    await Promise.resolve();
    await Promise.resolve();

    expect(loadCalls).toBe(1);
    expect(applyCalls).toHaveLength(0);
  });

  it('dispose() clears periodic timer', async () => {
    const refresher = createRefresher();
    refresher.setPeriodic(true);

    await clock.advance(BRANCH_PANEL_REFRESH_MS);
    expect(loadCalls).toBe(1);

    refresher.dispose();
    await clock.advance(BRANCH_PANEL_REFRESH_MS * 3);
    expect(loadCalls).toBe(1); // No new refresh after dispose
  });
});
