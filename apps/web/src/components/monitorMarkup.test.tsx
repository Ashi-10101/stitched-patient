/**
 * Property tests for the bedside-monitor component markup.
 * Feature: bedside-monitor
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { renderToStaticMarkup } from 'react-dom/server';
import { PBT_PARAMS } from '@/test/pbt';
import { arbSample, arbThreshold } from '@/test/generators';
import { getAlarmBgColor, getAlarmColor } from '@/lib/alarms';
import { TRACE_COLOURS } from '@/lib/monitorTheme';
import { createTraceEngine, type TraceEngine } from '@/lib/traceEngine';
import type { TraceRowLayout } from '@/lib/traceDraw';
import { formatVital, VITAL_FIELD, type VitalName } from '@/lib/vitals';
import type { AlarmState, AlarmThresholds, CaseData, VitalSigns } from '@/types';
import { clinicianAlarmState, MonitorPanel } from './MonitorPanel';
import { PlayMonitor } from './PlayMonitor';
import { WaveformCanvas } from './WaveformCanvas';

type GeneratedSample = Partial<VitalSigns> & { simulation_time: number };

const ROWS: readonly TraceRowLayout[] = [
  { kind: 'ecg', windowS: 6, colour: TRACE_COLOURS.ecg, y: 0, height: 64 },
  { kind: 'pleth', windowS: 6, colour: TRACE_COLOURS.pleth, y: 64, height: 64 },
];

/** A Trace_Engine that has accepted `sample`, field names as in VitalSigns. */
function engineWith(sample: GeneratedSample): TraceEngine {
  const engine = createTraceEngine();
  engine.onSample(sample as VitalSigns, 'main', 1000);
  return engine;
}

function panelState(sample: GeneratedSample, alarms: AlarmThresholds | null) {
  return {
    caseData: alarms === null ? null : ({ alarms } as unknown as CaseData),
    latestSample: sample as VitalSigns,
  };
}

/** Monitor_Panel markup with the readout text nodes and the readout styling removed. */
function withoutReadouts(markup: string): string {
  return markup
    .replace(/<div data-part="readout"[^>]*>/g, '<div data-part="readout">')
    .replace(/<span data-part="readout-value"[^>]*>[^<]*<\/span>/g, '<span data-part="readout-value"></span>');
}

const arbAlarms: fc.Arbitrary<AlarmThresholds | null> = fc.option(
  fc.record({
    heartRate: arbThreshold,
    respiratoryRate: arbThreshold,
    spO2: arbThreshold,
    meanArterialPressure: arbThreshold,
    etCO2: arbThreshold,
    tidalVolume: arbThreshold,
  }),
  { nil: null },
);

describe('monitorMarkup property tests', () => {
  // Feature: bedside-monitor, Property 7: Monitor markup does not depend on sample values
  // Validates: Requirements 3.8
  it('Property 7: Monitor markup does not depend on sample values', () => {
    fc.assert(
      fc.property(
        arbSample,
        arbSample,
        fc.constantFrom<AlarmState>('normal', 'warning', 'critical'),
        arbAlarms,
        fc.boolean(),
        (a, b, overallStatus, alarms, reducedMotion) => {
          const engineA = engineWith(a);
          const engineB = engineWith(b);

          const canvas = (engine?: TraceEngine) =>
            renderToStaticMarkup(
              <WaveformCanvas engine={engine} rows={ROWS} widthCss={400} heightCss={128} reducedMotion={reducedMotion} />,
            );
          expect(canvas(engineA)).toBe(canvas(engineB));
          expect(canvas(engineA)).toBe(canvas(undefined));

          const play = (engine: TraceEngine) =>
            renderToStaticMarkup(<PlayMonitor engine={engine} overallStatus={overallStatus} reducedMotion={reducedMotion} />);
          expect(play(engineA)).toBe(play(engineB));

          const panel = (sample: GeneratedSample, engine: TraceEngine) =>
            withoutReadouts(
              renderToStaticMarkup(
                <MonitorPanel state={panelState(sample, alarms)} engine={engine} reducedMotion={reducedMotion} />,
              ),
            );
          expect(panel(a, engineA)).toBe(panel(b, engineB));
        },
      ),
      PBT_PARAMS,
    );
  });

  // Feature: bedside-monitor, Property 8: Readouts use Display_Precision and the colour rule
  // Validates: Requirements 4.3, 4.4, 4.5
  it('Property 8: Readouts use Display_Precision and the colour rule', () => {
    const rowColour: Record<VitalName, string> = {
      heartRate: TRACE_COLOURS.ecg,
      spO2: TRACE_COLOURS.pleth,
      etCO2: TRACE_COLOURS.capno,
      respiratoryRate: TRACE_COLOURS.capno,
      meanArterialPressure: TRACE_COLOURS.readout,
      tidalVolume: TRACE_COLOURS.readout,
    };
    const alarmClasses = (['normal', 'warning', 'critical'] as const).flatMap((s) => [
      getAlarmColor(s),
      getAlarmBgColor(s),
    ]);

    fc.assert(
      fc.property(arbSample, arbAlarms, (sample, alarms) => {
        const markup = renderToStaticMarkup(<MonitorPanel state={panelState(sample, alarms)} reducedMotion={false} />);

        for (const vital of Object.keys(rowColour) as VitalName[]) {
          const raw = sample[VITAL_FIELD[vital]] as number;
          const match = markup.match(
            new RegExp(
              `<div data-part="readout" data-vital="${vital}" class="([^"]*)">` +
                '<div[^>]*>[^<]*</div><div[^>]*>' +
                '<span data-part="readout-value" class="([^"]*)"(?: style="([^"]*)")?>([^<]*)</span>',
            ),
          );
          expect(match, `readout ${vital}`).not.toBeNull();
          const [, boxClass, valueClass, style, text] = match!;
          const boxClasses = boxClass.split(/\s+/);
          const valueClasses = valueClass.split(/\s+/);

          // Display_Precision (Req 4.3)
          expect(text, `${vital} text`).toBe(formatVital(vital, raw));

          const state = clinicianAlarmState(alarms, vital, raw);
          if (state === 'normal') {
            // Row Trace_Colour and no alarm class (Req 4.4)
            expect(style, `${vital} colour`).toBe(`color:${rowColour[vital]}`);
            for (const c of alarmClasses) {
              expect(boxClasses).not.toContain(c);
              expect(valueClasses).not.toContain(c);
            }
          } else if (state === 'warning' || state === 'critical') {
            // Exactly the alarm colour and background (Req 4.5)
            expect(style, `${vital} style`).toBeUndefined();
            expect(valueClasses).toContain(getAlarmColor(state));
            expect(boxClasses).toContain(getAlarmBgColor(state));
            for (const c of alarmClasses.filter((c) => c !== getAlarmColor(state) && c !== getAlarmBgColor(state))) {
              expect(boxClasses).not.toContain(c);
              expect(valueClasses).not.toContain(c);
            }
          } else {
            // Neutral: no alarm colour while thresholds or the value are missing
            expect(style, `${vital} style`).toBeUndefined();
            for (const c of alarmClasses) {
              expect(boxClasses).not.toContain(c);
              expect(valueClasses).not.toContain(c);
            }
          }
        }
      }),
      PBT_PARAMS,
    );
  });
});
