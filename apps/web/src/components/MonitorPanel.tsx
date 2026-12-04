/**
 * MonitorPanel: the Clinician_View bedside monitor (design "Monitor_Panel",
 * Requirements 4.1 to 4.6).
 * Feature: bedside-monitor
 *
 * Each row is a grid: the row label, the trace, and the readouts in a fixed
 * 12rem column on the right. ECG row with Heart Rate; Pleth row with SpO₂;
 * CO₂ row with EtCO₂ and Resp Rate; then a readout row with MAP and Tidal
 * Volume, whose left part holds the Waveform_Note. Sizes follow the design's
 * 1280 × 720 arithmetic: trace rows 64 px, readout row 56 px, p-3, gap-2.
 */

'use client';

import type { TraceEngine } from '@/lib/traceEngine';
import type { SessionUiState } from '@/lib/sessionState';
import { MONITOR_BG, TRACE_COLOURS } from '@/lib/monitorTheme';
import { MONITOR_ROW_LABELS } from '@/lib/monitorText';
import type { AlarmThresholds, AlarmState } from '@/types';
import { getAlarmState } from '@/lib/alarms';
import { thresholdsFor } from '@/lib/vitalBands';
import { displayedValue, type VitalName } from '@/lib/vitals';
import { WaveformCanvas } from './WaveformCanvas';
import { WaveformNote } from './WaveformNote';
import { VitalSign } from './VitalSign';
import type { TraceRowLayout } from '@/lib/traceDraw';
import { TRACE_WINDOW_ECG_S, TRACE_WINDOW_PLETH_S, TRACE_WINDOW_CAPNO_S } from '@/lib/traceDraw';

/**
 * Alarm_State of a readout (play-mode 15.7, 15.8, 15.16): `undefined` (neutral
 * style) while `alarms` is `null` or when `raw` has no Displayed_Value,
 * `normal` for a vital without thresholds, otherwise the Alarm_Function of the
 * Displayed_Value, so the colour and the readout text come from one value.
 */
export function clinicianAlarmState(
  alarms: AlarmThresholds | null,
  vital: VitalName,
  raw: number,
): AlarmState | undefined {
  if (alarms === null) return undefined;
  const threshold = thresholdsFor(alarms, vital);
  if (threshold === undefined) return 'normal';
  const shown = displayedValue(vital, raw);
  return shown === undefined ? undefined : getAlarmState(shown, threshold);
}

/** Height of one trace row in CSS px (design "Layout"). */
export const MONITOR_TRACE_ROW_PX = 64;
/** Width the canvases start with before their container is measured. */
const CANVAS_START_WIDTH_PX = 560;

// Module constants, so WaveformCanvas does not restart its loop on every render.
const ECG_ROWS: readonly TraceRowLayout[] = [
  { kind: 'ecg', windowS: TRACE_WINDOW_ECG_S, colour: TRACE_COLOURS.ecg, y: 0, height: MONITOR_TRACE_ROW_PX },
];
const PLETH_ROWS: readonly TraceRowLayout[] = [
  { kind: 'pleth', windowS: TRACE_WINDOW_PLETH_S, colour: TRACE_COLOURS.pleth, y: 0, height: MONITOR_TRACE_ROW_PX },
];
const CAPNO_ROWS: readonly TraceRowLayout[] = [
  { kind: 'capno', windowS: TRACE_WINDOW_CAPNO_S, colour: TRACE_COLOURS.capno, y: 0, height: MONITOR_TRACE_ROW_PX },
];

const ROW_CLASS = 'grid grid-cols-[2.5rem_minmax(0,1fr)_12rem] items-center gap-2';
const READOUTS_CLASS = 'grid grid-cols-2 gap-1';

/** Shown while there is no sample yet; the readouts are neutral then (play-mode 1.11). */
const EMPTY_SAMPLE = {
  heart_rate: 0,
  respiratory_rate: 0,
  spo2: 0,
  mean_arterial_pressure: 0,
  etco2: 0,
  tidal_volume: 0,
};

export interface MonitorPanelProps {
  state: Pick<SessionUiState, 'caseData' | 'latestSample'>;
  engine?: TraceEngine;
  reducedMotion: boolean;
}

export function MonitorPanel({ state, engine, reducedMotion }: MonitorPanelProps) {
  const { caseData, latestSample } = state;
  // Alarm colours need the case's thresholds and a real sample; otherwise the
  // readouts are neutral, so a missing value never reads as an alarm (1.11).
  const alarms = caseData !== null && latestSample !== null ? caseData.alarms : null;
  const v = latestSample ?? EMPTY_SAMPLE;

  const readout = (label: string, vital: VitalName, raw: number, unit: string, normalColour: string) => (
    <VitalSign
      label={label}
      vital={vital}
      raw={raw}
      unit={unit}
      alarmState={clinicianAlarmState(alarms, vital, raw)}
      variant="monitor"
      normalColour={normalColour}
    />
  );

  const trace = (rows: readonly TraceRowLayout[]) => (
    <div className="min-w-0">
      <WaveformCanvas
        engine={engine}
        rows={rows}
        widthCss={CANVAS_START_WIDTH_PX}
        heightCss={MONITOR_TRACE_ROW_PX}
        reducedMotion={reducedMotion}
      />
    </div>
  );

  const rowLabel = (text: string, colour: string) => (
    <span className="text-xs font-semibold" style={{ color: colour }}>
      {text}
    </span>
  );

  return (
    <div data-part="monitor-panel" className="flex flex-col gap-2 rounded-lg p-3" style={{ backgroundColor: MONITOR_BG }}>
      <div data-row="ecg" className={`${ROW_CLASS} h-16`}>
        {rowLabel(MONITOR_ROW_LABELS.ecg, TRACE_COLOURS.ecg)}
        {trace(ECG_ROWS)}
        <div className={READOUTS_CLASS}>{readout('Heart Rate', 'heartRate', v.heart_rate, 'bpm', TRACE_COLOURS.ecg)}</div>
      </div>

      <div data-row="pleth" className={`${ROW_CLASS} h-16`}>
        {rowLabel(MONITOR_ROW_LABELS.pleth, TRACE_COLOURS.pleth)}
        {trace(PLETH_ROWS)}
        <div className={READOUTS_CLASS}>{readout('SpO₂', 'spO2', v.spo2, '%', TRACE_COLOURS.pleth)}</div>
      </div>

      <div data-row="capno" className={`${ROW_CLASS} h-16`}>
        {rowLabel(MONITOR_ROW_LABELS.capno, TRACE_COLOURS.capno)}
        {trace(CAPNO_ROWS)}
        <div className={READOUTS_CLASS}>
          {readout('EtCO₂', 'etCO2', v.etco2, 'mmHg', TRACE_COLOURS.capno)}
          {readout('Resp Rate', 'respiratoryRate', v.respiratory_rate, 'br/min', TRACE_COLOURS.capno)}
        </div>
      </div>

      <div data-row="readouts" className={`${ROW_CLASS} min-h-14`}>
        <div className="col-span-2 min-w-0">
          <WaveformNote />
        </div>
        <div className={READOUTS_CLASS}>
          {readout('MAP', 'meanArterialPressure', v.mean_arterial_pressure, 'mmHg', TRACE_COLOURS.readout)}
          {readout('Tidal Volume', 'tidalVolume', v.tidal_volume, 'mL', TRACE_COLOURS.readout)}
        </div>
      </div>
    </div>
  );
}
