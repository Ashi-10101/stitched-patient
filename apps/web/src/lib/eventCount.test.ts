/**
 * Tests for eventCountText (bedside-monitor spec, Requirement 12.7).
 *
 * **Property 17: Event-count text**
 * **Validates: Requirements 12.7**
 */

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { eventCountText } from './eventCount';
import { PBT_PARAMS } from '@/test/pbt';

describe('eventCountText', () => {
  it('returns "1 event" for 1', () => {
    expect(eventCountText(1)).toBe('1 event');
  });

  it('returns "0 events" for 0', () => {
    expect(eventCountText(0)).toBe('0 events');
  });

  it('returns "2 events" for 2', () => {
    expect(eventCountText(2)).toBe('2 events');
  });

  it('Property 17: Event-count text - is deterministic', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), (n) => {
        const a = eventCountText(n);
        const b = eventCountText(n);
        expect(a).toBe(b);
      }),
      PBT_PARAMS,
    );
  });

  it('Property 17: Event-count text - returns "1 event" only for 1', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), (n) => {
        const result = eventCountText(n);
        if (n === 1) {
          expect(result).toBe('1 event');
        } else {
          expect(result).toBe(`${n} events`);
        }
      }),
      PBT_PARAMS,
    );
  });
});
