/**
 * Alarm state calculation (play-mode Requirement 15).
 *
 * Both views compute every Alarm_State with `getAlarmState`.
 */

import { AlarmState, AlarmThreshold } from '@/types';

/** Strictly below a present bound; a value equal to the bound is inside it (15.4). */
const below = (value: number, bound?: number): boolean => bound !== undefined && value < bound;
/** Strictly above a present bound (15.4). */
const above = (value: number, bound?: number): boolean => bound !== undefined && value > bound;

/**
 * Pure function of `value` and `threshold` (15.6). Any of `critical`, `warning`
 * and `normal`, and any bound inside them, may be absent; absent bounds are skipped (15.5).
 */
export function getAlarmState(value: number, threshold: AlarmThreshold): AlarmState {
  const c = threshold.critical;
  const w = threshold.warning;
  const n = threshold.normal;

  // 15.1: beyond a critical limit
  if (below(value, c?.low) || above(value, c?.high)) return 'critical';

  // 15.2: outside the normal range or beyond a warning limit
  if (
    below(value, n?.low) ||
    above(value, n?.high) ||
    below(value, w?.low) ||
    above(value, w?.high)
  ) {
    return 'warning';
  }

  // 15.3
  return 'normal';
}

export const ALARM_PALETTE = {
  critical: {
    text: 'text-red-500',
    bg: 'bg-red-500/20',
    border: 'border-red-500',
    hex: '#ef4444'
  },
  warning: {
    text: 'text-yellow-500',
    bg: 'bg-yellow-500/20',
    border: 'border-yellow-500',
    hex: '#eab308'
  },
  normal: {
    text: 'text-green-400',
    bg: 'bg-gray-800',
    border: 'border-green-400',
    hex: '#4ade80'
  }
} as const;

export function getAlarmColor(state: AlarmState): string {
  return ALARM_PALETTE[state].text;
}

export function getAlarmBgColor(state: AlarmState): string {
  return ALARM_PALETTE[state].bg;
}

export function getAlarmBorderColor(state: AlarmState): string {
  return ALARM_PALETTE[state].border;
}
