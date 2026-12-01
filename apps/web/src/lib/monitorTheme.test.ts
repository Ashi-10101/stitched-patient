/**
 * Tests for monitor theme constants (bedside-monitor spec).
 */

import { describe, it, expect } from 'vitest';
import { MONITOR_BG, TRACE_COLOURS, contrastRatio } from './monitorTheme';
import { ALARM_PALETTE, getAlarmColor, getAlarmBgColor, getAlarmBorderColor } from './alarms';

describe('monitorTheme', () => {
  describe('contrast ratios', () => {
    it('should have at least 4.5:1 contrast for all trace colors on MONITOR_BG', () => {
      for (const [name, color] of Object.entries(TRACE_COLOURS)) {
        const ratio = contrastRatio(color, MONITOR_BG);
        expect(ratio, `${name} trace color should have sufficient contrast`).toBeGreaterThanOrEqual(4.5);
      }
    });
  });

  describe('trace color uniqueness', () => {
    it('should not have any trace color equal to warning alarm color', () => {
      const warningHex = ALARM_PALETTE.warning.hex;
      for (const color of Object.values(TRACE_COLOURS)) {
        expect(color.toLowerCase()).not.toBe(warningHex.toLowerCase());
      }
    });

    it('should not have any trace color equal to critical alarm color', () => {
      const criticalHex = ALARM_PALETTE.critical.hex;
      for (const color of Object.values(TRACE_COLOURS)) {
        expect(color.toLowerCase()).not.toBe(criticalHex.toLowerCase());
      }
    });
  });
});

describe('alarm palette', () => {
  it('should return unchanged getAlarmColor values', () => {
    expect(getAlarmColor('normal')).toBe('text-green-400');
    expect(getAlarmColor('warning')).toBe('text-yellow-500');
    expect(getAlarmColor('critical')).toBe('text-red-500');
  });

  it('should return unchanged getAlarmBgColor values', () => {
    expect(getAlarmBgColor('normal')).toBe('bg-gray-800');
    expect(getAlarmBgColor('warning')).toBe('bg-yellow-500/20');
    expect(getAlarmBgColor('critical')).toBe('bg-red-500/20');
  });

  it('should return getAlarmBorderColor for all states', () => {
    expect(getAlarmBorderColor('normal')).toBe('border-green-400');
    expect(getAlarmBorderColor('warning')).toBe('border-yellow-500');
    expect(getAlarmBorderColor('critical')).toBe('border-red-500');
  });
});
