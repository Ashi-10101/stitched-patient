/**
 * Tests for Timeline component (bedside-monitor spec, Requirement 14.9).
 */

import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Timeline } from './Timeline';
import type { BranchMetadata, CheckpointMetadata } from '@/types';

describe('Timeline', () => {
  const baseBranch: BranchMetadata = {
    branch_id: 'main',
    created_at: '2024-01-01T00:00:00Z',
    event_count: 0,
  };

  const baseCheckpoint: CheckpointMetadata = {
    checkpoint_id: 'cp1',
    simulation_time: 30,
    created_at: '2024-01-01T00:00:30Z',
    is_automatic: true,
  };

  it('shows "1 event" for a branch with event_count = 1', () => {
    const branches = [{ ...baseBranch, event_count: 1 }];
    const html = renderToStaticMarkup(
      <Timeline branches={branches} currentBranchId="main" checkpoints={[]} onFork={vi.fn()} />,
    );
    expect(html).toContain('1 event');
  });

  it('shows "0 events" for a branch with event_count = 0', () => {
    const branches = [{ ...baseBranch, event_count: 0 }];
    const html = renderToStaticMarkup(
      <Timeline branches={branches} currentBranchId="main" checkpoints={[]} onFork={vi.fn()} />,
    );
    expect(html).toContain('0 events');
  });

  it('shows "2 events" for a branch with event_count = 2', () => {
    const branches = [{ ...baseBranch, event_count: 2 }];
    const html = renderToStaticMarkup(
      <Timeline branches={branches} currentBranchId="main" checkpoints={[]} onFork={vi.fn()} />,
    );
    expect(html).toContain('2 events');
  });

  it('displays new checkpoints after branchPanelRefreshed', () => {
    const checkpoints = [
      baseCheckpoint,
      { ...baseCheckpoint, checkpoint_id: 'cp2', simulation_time: 60 },
    ];
    const html = renderToStaticMarkup(
      <Timeline branches={[baseBranch]} currentBranchId="main" checkpoints={checkpoints} onFork={vi.fn()} />,
    );
    
    // Should show both checkpoints with their formatted times
    expect(html).toContain('0:30');
    expect(html).toContain('1:00');
  });

  it('shows checkpoint types (auto vs manual)', () => {
    const checkpoints = [
      { ...baseCheckpoint, is_automatic: true },
      { ...baseCheckpoint, checkpoint_id: 'cp2', simulation_time: 60, is_automatic: false },
    ];
    const html = renderToStaticMarkup(
      <Timeline branches={[baseBranch]} currentBranchId="main" checkpoints={checkpoints} onFork={vi.fn()} />,
    );
    
    expect(html).toContain('auto');
    expect(html).toContain('manual');
  });
});
