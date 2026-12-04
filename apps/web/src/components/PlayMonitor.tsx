/**
 * PlayMonitor: the Play_View monitor (design "Play_Monitor", Requirements 5.1
 * to 5.8, 5.10).
 * Feature: bedside-monitor
 *
 * ECG and Pleth traces only, with no digits and no `aria-live`. The frame
 * takes the Overall_Status border colour and flashes once per second while
 * the status is not `normal`, unless reduced motion is asked for. Only the
 * frame flashes, so the traces stay readable. The canvas is as wide as its
 * column, so a 320 px viewport has no horizontal scroll (Req 5.10). The props
 * carry no case, Variant or record data (Req 5.8, 11.1).
 */

'use client';

import type { TraceEngine } from '@/lib/traceEngine';
import { MONITOR_BG, TRACE_COLOURS } from '@/lib/monitorTheme';
import type { AlarmState } from '@/types';
import { getAlarmBorderColor } from '@/lib/alarms';
import { WaveformCanvas } from './WaveformCanvas';
import { WaveformNote } from './WaveformNote';
import type { TraceRowLayout } from '@/lib/traceDraw';
import { TRACE_WINDOW_ECG_PLAY_S, TRACE_WINDOW_PLETH_PLAY_S } from '@/lib/traceDraw';
import { PLAY_MONITOR_NAME } from '@/lib/monitorText';

/** Height of one Play_Monitor trace in CSS px (design "Layout", D6). */
export const PLAY_TRACE_ROW_PX = 44;
/** Width the canvas starts with before its container is measured (the 9rem column less the frame). */
const CANVAS_START_WIDTH_PX = 132;

// Module constant, so WaveformCanvas does not restart its loop on every render.
const PLAY_ROWS: readonly TraceRowLayout[] = [
  { kind: 'ecg', windowS: TRACE_WINDOW_ECG_PLAY_S, colour: TRACE_COLOURS.ecg, y: 0, height: PLAY_TRACE_ROW_PX },
  { kind: 'pleth', windowS: TRACE_WINDOW_PLETH_PLAY_S, colour: TRACE_COLOURS.pleth, y: PLAY_TRACE_ROW_PX, height: PLAY_TRACE_ROW_PX },
];

export interface PlayMonitorProps {
  engine?: TraceEngine;
  overallStatus: AlarmState;
  reducedMotion: boolean;
}

export function PlayMonitor({ engine, overallStatus, reducedMotion }: PlayMonitorProps) {
  const flashClass = overallStatus !== 'normal' && !reducedMotion ? ' sp-monitor-flash' : '';

  return (
    <figure data-part="play-monitor" className="sp-monitor flex min-w-0 flex-col gap-2">
      <div
        role="img"
        aria-label={PLAY_MONITOR_NAME}
        className={`rounded-lg border-2 p-1 ${getAlarmBorderColor(overallStatus)}${flashClass}`}
        style={{ backgroundColor: MONITOR_BG }}
      >
        <WaveformCanvas
          engine={engine}
          rows={PLAY_ROWS}
          widthCss={CANVAS_START_WIDTH_PX}
          heightCss={PLAY_TRACE_ROW_PX * 2}
          reducedMotion={reducedMotion}
        />
      </div>
      <WaveformNote />
    </figure>
  );
}
