/**
 * Single vital sign display with alarm state.
 *
 * The readout text comes from `formatVital`, which writes the Displayed_Value
 * of the raw Vitals_Stream value with the single Display_Precision definition
 * (play-mode 15.13, 15.14). Without `alarmState` the tile uses a neutral grey
 * style and no alarm colour (play-mode 1.7, 1.11).
 */

import { AlarmState } from '@/types';
import { getAlarmColor, getAlarmBgColor } from '@/lib/alarms';
import { formatVital, type VitalName } from '@/lib/vitals';

interface VitalSignProps {
  label: string;
  /** Which vital this tile shows; selects its Display_Precision. */
  vital: VitalName;
  /** Raw value in the Vitals_Stream unit (SpO2 as a fraction). */
  raw: number;
  unit: string;
  /** Omit for a neutral tile with no alarm colour. */
  alarmState?: AlarmState;
  /** Display variant: 'tile' (default) or 'monitor' (compact). */
  variant?: 'tile' | 'monitor';
  /** Colour for normal state in monitor variant (CSS color string). */
  normalColour?: string;
}

/** Neutral classes; none of them is returned by getAlarmColor or getAlarmBgColor. */
const NEUTRAL_TEXT = 'text-gray-100';
const NEUTRAL_BG = 'bg-gray-900';

export function VitalSign({ label, vital, raw, unit, alarmState, variant = 'tile', normalColour }: VitalSignProps) {
  // Tile variant: unchanged markup
  if (variant === 'tile') {
    const colorClass = alarmState ? getAlarmColor(alarmState) : NEUTRAL_TEXT;
    const bgClass = alarmState ? getAlarmBgColor(alarmState) : NEUTRAL_BG;

    return (
      <div className={`flex flex-col items-center justify-center p-6 rounded-lg ${bgClass} border border-gray-700`}>
        <div className="text-sm text-gray-400 mb-2">{label}</div>
        <div className={`text-5xl font-bold tabular-nums ${colorClass}`}>
          {formatVital(vital, raw)}
        </div>
        <div className="text-sm text-gray-400 mt-2">{unit}</div>
      </div>
    );
  }

  // Monitor variant: compact, so a text-4xl value fits a 64 px trace row
  // (design "Layout"): the label on one text-sm line, the value with its unit
  // below. In `normal` the value has the row's Trace_Colour and no alarm class;
  // in `warning` and `critical` it has getAlarmColor and getAlarmBgColor.
  const alarmed = alarmState === 'warning' || alarmState === 'critical' ? alarmState : null;
  const colorClass = alarmed ? getAlarmColor(alarmed) : alarmState === 'normal' && normalColour ? '' : NEUTRAL_TEXT;
  const bgClass = alarmed ? getAlarmBgColor(alarmed) : '';
  const valueStyle = alarmState === 'normal' && normalColour ? { color: normalColour } : undefined;

  return (
    <div data-part="readout" data-vital={vital} className={`min-w-0 rounded px-1.5 py-0.5 ${bgClass}`}>
      <div className="truncate text-sm leading-5 text-gray-400">{label}</div>
      <div className="flex items-baseline gap-1">
        <span data-part="readout-value" className={`text-4xl font-bold leading-none tabular-nums ${colorClass}`} style={valueStyle}>
          {formatVital(vital, raw)}
        </span>
        <span className="text-sm text-gray-400">{unit}</span>
      </div>
    </div>
  );
}
