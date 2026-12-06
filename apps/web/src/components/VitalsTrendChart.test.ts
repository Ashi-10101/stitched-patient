/**
 * Tests for the trend chart's time axis (found in the 12-05 walkthrough: the
 * category axis repeated one label for every paused re-send).
 */

import { describe, it, expect } from 'vitest';
import { minuteTicks } from './VitalsTrendChart';

describe('minuteTicks', () => {
  it('lists the whole minutes inside the range', () => {
    expect(minuteTicks([21, 100, 320])).toEqual([60, 120, 180, 240, 300]);
    expect(minuteTicks([0, 120])).toEqual([0, 60, 120]);
  });

  it('leaves the ticks to the chart under two whole minutes or without data', () => {
    expect(minuteTicks([])).toBeUndefined();
    expect(minuteTicks([5, 50])).toBeUndefined();
    expect(minuteTicks([50, 110])).toBeUndefined();
  });
});
