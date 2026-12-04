/**
 * Static markup and source tests for the monitor components.
 * Feature: bedside-monitor, task 14.9
 * Requirements 4.1, 5.2, 5.5, 5.7, 6.1, 6.6, 6.7, 8.7, 10.2 to 10.5, 13.3, 14.8
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'fs';
import { join } from 'path';
import { getAlarmBorderColor } from '@/lib/alarms';
import {
  MONITOR_ROW_LABELS,
  OPENING_START_TEXT,
  PLAY_MONITOR_NAME,
  SOUND_OFF_TEXT,
  SOUND_ON_TEXT,
  SOUND_UNAVAILABLE_TEXT,
  SOUND_WAITING_TEXT,
  WAVEFORM_NOTE_TEXT,
} from '@/lib/monitorText';
import type { AlarmState, VitalSigns } from '@/types';
import { MonitorPanel } from './MonitorPanel';
import { OpeningScene } from './OpeningScene';
import { PlayMonitor } from './PlayMonitor';
import { SoundToggle, type SoundStatus } from './SoundToggle';
import { VitalSign } from './VitalSign';

const SAMPLE: VitalSigns = {
  simulation_time: 12,
  heart_rate: 72,
  respiratory_rate: 16,
  spo2: 0.974,
  mean_arterial_pressure: 95,
  etco2: 40,
  tidal_volume: 500,
};

function panelMarkup(): string {
  return renderToStaticMarkup(<MonitorPanel state={{ caseData: null, latestSample: SAMPLE }} reducedMotion={false} />);
}

/** The markup of one `data-row`, up to the next row or the end of the panel. */
function rowMarkup(markup: string, row: string): string {
  const start = markup.indexOf(`data-row="${row}"`);
  expect(start, `row ${row} exists`).toBeGreaterThan(-1);
  const next = markup.indexOf('data-row="', start + 1);
  return markup.slice(start, next === -1 ? undefined : next);
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** Text content of static markup. */
function textOf(markup: string): string {
  return markup.replace(/<[^>]+>/g, ' ');
}

describe('MonitorPanel rows (Req 4.1)', () => {
  it('has the ECG, Pleth, CO₂ and readout rows in this order', () => {
    const markup = panelMarkup();
    const positions = ['ecg', 'pleth', 'capno', 'readouts'].map((row) => markup.indexOf(`data-row="${row}"`));
    expect(positions.every((p) => p > -1)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('labels the trace rows ECG, Pleth and CO₂ from monitorText', () => {
    const markup = panelMarkup();
    expect(rowMarkup(markup, 'ecg')).toContain(`>${MONITOR_ROW_LABELS.ecg}<`);
    expect(rowMarkup(markup, 'pleth')).toContain(`>${MONITOR_ROW_LABELS.pleth}<`);
    expect(rowMarkup(markup, 'capno')).toContain(`>${MONITOR_ROW_LABELS.capno}<`);
  });

  it('pairs each readout with its row', () => {
    const markup = panelMarkup();
    const expected: Record<string, string[]> = {
      ecg: ['heartRate'],
      pleth: ['spO2'],
      capno: ['etCO2', 'respiratoryRate'],
      readouts: ['meanArterialPressure', 'tidalVolume'],
    };
    for (const [row, vitals] of Object.entries(expected)) {
      const part = rowMarkup(markup, row);
      const found = [...part.matchAll(/data-vital="([^"]+)"/g)].map((m) => m[1]);
      expect(found, `readouts in the ${row} row`).toEqual(vitals);
    }
  });

  it('shows each of the six readouts exactly once', () => {
    const markup = panelMarkup();
    for (const vital of ['heartRate', 'spO2', 'etCO2', 'respiratoryRate', 'meanArterialPressure', 'tidalVolume']) {
      expect(count(markup, `data-vital="${vital}"`), vital).toBe(1);
    }
    for (const label of ['Heart Rate', 'SpO₂', 'EtCO₂', 'Resp Rate', 'MAP', 'Tidal Volume']) {
      expect(count(markup, `>${label}<`), label).toBe(1);
    }
  });

  it('has one hidden canvas per trace row, none in the readout row, and the note under the traces', () => {
    const markup = panelMarkup();
    for (const row of ['ecg', 'pleth', 'capno']) {
      expect(count(rowMarkup(markup, row), '<canvas aria-hidden="true"'), row).toBe(1);
    }
    const readouts = rowMarkup(markup, 'readouts');
    expect(readouts).not.toContain('<canvas');
    expect(readouts).toContain('data-part="waveform-note"');
    expect(readouts).toContain(WAVEFORM_NOTE_TEXT);
  });

  it('uses 64 px trace rows and a fixed 12rem readout column', () => {
    const markup = panelMarkup();
    for (const row of ['ecg', 'pleth', 'capno']) {
      const part = rowMarkup(markup, row);
      expect(part).toContain('h-16');
      expect(part).toContain('12rem');
      expect(part).toContain('height:64px');
    }
  });
});

describe('PlayMonitor (Req 5.2, 5.4 to 5.7)', () => {
  const statuses: AlarmState[] = ['normal', 'warning', 'critical'];

  it('has no digit in its text and no text inside the canvas', () => {
    for (const overallStatus of statuses) {
      const markup = renderToStaticMarkup(<PlayMonitor overallStatus={overallStatus} reducedMotion={false} />);
      expect(textOf(markup)).not.toMatch(/\d/);
      expect(markup).toMatch(/<canvas[^>]*><\/canvas>/);
    }
  });

  it('is an image named PLAY_MONITOR_NAME with no live region', () => {
    const markup = renderToStaticMarkup(<PlayMonitor overallStatus="warning" reducedMotion={false} />);
    expect(markup).toContain(`role="img" aria-label="${PLAY_MONITOR_NAME}"`);
    expect(markup).not.toContain('aria-live');
    expect(markup).toContain('data-part="play-monitor"');
  });

  it('takes the frame class from getAlarmBorderColor(overallStatus)', () => {
    for (const overallStatus of statuses) {
      const markup = renderToStaticMarkup(<PlayMonitor overallStatus={overallStatus} reducedMotion={false} />);
      expect(markup).toContain(getAlarmBorderColor(overallStatus));
      for (const other of statuses.filter((s) => getAlarmBorderColor(s) !== getAlarmBorderColor(overallStatus))) {
        expect(markup).not.toContain(getAlarmBorderColor(other));
      }
    }
  });

  it('flashes only when the status is not normal and motion is allowed', () => {
    const flashes = (overallStatus: AlarmState, reducedMotion: boolean) =>
      renderToStaticMarkup(<PlayMonitor overallStatus={overallStatus} reducedMotion={reducedMotion} />).includes(
        'sp-monitor-flash',
      );
    expect(flashes('normal', false)).toBe(false);
    expect(flashes('warning', false)).toBe(true);
    expect(flashes('critical', false)).toBe(true);
    expect(flashes('normal', true)).toBe(false);
    expect(flashes('warning', true)).toBe(false);
    expect(flashes('critical', true)).toBe(false);
  });

  it('shows the Waveform_Note outside the image', () => {
    const markup = renderToStaticMarkup(<PlayMonitor overallStatus="normal" reducedMotion={false} />);
    const imgEnd = markup.indexOf('</div>', markup.indexOf('role="img"'));
    expect(markup.indexOf('data-part="waveform-note"')).toBeGreaterThan(imgEnd);
  });
});

describe('SoundToggle (Req 6.1, 6.6, 6.7)', () => {
  const render = (on: boolean, status: SoundStatus) =>
    renderToStaticMarkup(<SoundToggle on={on} status={status} onToggle={() => {}} />);

  it('sets aria-pressed from the Sound_Setting, so waiting is pressed', () => {
    expect(render(true, 'running')).toContain('aria-pressed="true"');
    expect(render(true, 'waiting')).toContain('aria-pressed="true"');
    expect(render(false, 'off')).toContain('aria-pressed="false"');
    expect(render(false, 'unavailable')).toContain('aria-pressed="false"');
  });

  it('shows the text for each status', () => {
    expect(textOf(render(false, 'off'))).toContain(SOUND_OFF_TEXT);
    expect(textOf(render(true, 'running'))).toContain(SOUND_ON_TEXT);
    const waiting = textOf(render(true, 'waiting'));
    expect(waiting).toContain(SOUND_ON_TEXT);
    expect(waiting).toContain(SOUND_WAITING_TEXT);
    expect(waiting.indexOf(SOUND_ON_TEXT)).toBeLessThan(waiting.indexOf(SOUND_WAITING_TEXT));
    expect(textOf(render(false, 'unavailable'))).toContain(SOUND_UNAVAILABLE_TEXT);
  });

  it('is disabled only when unavailable', () => {
    expect(render(false, 'unavailable')).toContain('disabled=""');
    for (const [on, status] of [
      [false, 'off'],
      [true, 'waiting'],
      [true, 'running'],
    ] as const) {
      expect(render(on, status)).not.toContain('disabled=""');
    }
  });

  it('is a text-base button with a hidden icon and no focus style of its own', () => {
    const markup = render(true, 'running');
    expect(markup).toContain('type="button"');
    expect(markup).toContain('text-base');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).not.toMatch(/focus:|focus-visible:|outline-none/);
  });
});

describe('OpeningScene (Req 10.2 to 10.5)', () => {
  const situationText = "It's 3 a.m. Your patient can't breathe.";
  const markup = renderToStaticMarkup(<OpeningScene situationText={situationText} onStart={() => {}} />);

  it('shows the situation text at text-xl and the Start button', () => {
    expect(markup).toContain('data-part="opening-scene"');
    expect(markup).toMatch(/<p class="[^"]*text-xl[^"]*">It&#x27;s 3 a\.m\. Your patient can&#x27;t breathe\.<\/p>/);
    expect(markup).toMatch(new RegExp(`<button[^>]*>${OPENING_START_TEXT}</button>`));
  });

  it('puts the Start button inside the sp-play focus rule and sets no focus style of its own', () => {
    expect(markup).toMatch(/<section[^>]*class="sp-play /);
    expect(markup).not.toMatch(/focus-visible:|outline-none|ring-3/);
  });

  it('autofocuses the Start button in the source', () => {
    const source = readFileSync(join(process.cwd(), 'src/components/OpeningScene.tsx'), 'utf-8');
    expect(source).toContain('autoFocus');
    expect(source).toMatch(/useEffect\(\(\) => \{[^}]*\.focus\(\)/s);
  });
});

describe('VitalSign tile markup unchanged (Req 4.9)', () => {
  const TILE =
    '<div class="flex flex-col items-center justify-center p-6 rounded-lg bg-gray-900 border border-gray-700">' +
    '<div class="text-sm text-gray-400 mb-2">Heart Rate</div>' +
    '<div class="text-5xl font-bold tabular-nums text-gray-100">72</div>' +
    '<div class="text-sm text-gray-400 mt-2">bpm</div></div>';

  it('renders the tile variant exactly as before, by default and when named', () => {
    expect(renderToStaticMarkup(<VitalSign label="Heart Rate" vital="heartRate" raw={72} unit="bpm" />)).toBe(TILE);
    expect(
      renderToStaticMarkup(<VitalSign label="Heart Rate" vital="heartRate" raw={72} unit="bpm" variant="tile" />),
    ).toBe(TILE);
  });

  it('uses text-4xl values and text-sm labels in the monitor variant', () => {
    const markup = renderToStaticMarkup(
      <VitalSign label="Heart Rate" vital="heartRate" raw={72} unit="bpm" variant="monitor" alarmState="normal" normalColour="#4ade80" />,
    );
    expect(markup).toMatch(/<span data-part="readout-value" class="[^"]*text-4xl[^"]*" style="color:#4ade80">72<\/span>/);
    expect(markup).toMatch(/<div class="[^"]*text-sm[^"]*">Heart Rate<\/div>/);
  });
});

/** The body of the first `@media (prefers-reduced-motion: reduce)` block, by brace counting. */
function reducedMotionBlock(css: string): string {
  const start = css.search(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/);
  expect(start, 'reduced-motion block exists').toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  return css.slice(start);
}

describe('globals.css flash animation (Req 5.5, 5.6)', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf-8');

  it('has a flash period of at least 1 second', () => {
    expect(css).toMatch(/@keyframes\s+sp-monitor-flash\s*\{/);
    const animation = css.match(/\.sp-monitor-flash\s*\{[^}]*animation:\s*([^;]+);/s);
    expect(animation, 'sp-monitor-flash animation exists').toBeTruthy();
    const duration = animation![1].match(/(\d+(?:\.\d+)?)(ms|s)\b/);
    expect(duration, 'animation has a duration').toBeTruthy();
    const ms = duration![2] === 's' ? parseFloat(duration![1]) * 1000 : parseFloat(duration![1]);
    expect(ms).toBeGreaterThanOrEqual(1000);
  });

  it('turns the monitor animation off under prefers-reduced-motion', () => {
    const block = reducedMotionBlock(css);
    expect(block).toMatch(/\.sp-monitor\s*,\s*\.sp-monitor\s*\*\s*\{\s*animation:\s*none\s*!important;?\s*\}/);
  });
});

describe('IEC 60601 negation check (Req 8.7, 13.3)', () => {
  it('mentions "IEC 60601" only as a negation in the files of this spec', () => {
    const files = [
      'src/lib/waveforms.ts',
      'src/lib/traceTime.ts',
      'src/lib/traceEngine.ts',
      'src/lib/traceDraw.ts',
      'src/lib/monitorTheme.ts',
      'src/lib/monitorText.ts',
      'src/lib/soundScheduler.ts',
      'src/lib/webAudioPort.ts',
      'src/lib/soundSetting.ts',
      'src/lib/branchPanelRefresh.ts',
      'src/lib/eventCount.ts',
      'src/hooks/useBedsideMonitor.ts',
      'src/hooks/useReducedMotion.ts',
      'src/components/WaveformCanvas.tsx',
      'src/components/WaveformNote.tsx',
      'src/components/MonitorPanel.tsx',
      'src/components/PlayMonitor.tsx',
      'src/components/SoundToggle.tsx',
      'src/components/OpeningScene.tsx',
      'src/app/globals.css',
    ];
    const negation = /\b(not|never|no|aren't|isn't)\b.*IEC 60601|IEC 60601.*\b(not|never|no|aren't|isn't)\b/i;
    for (const file of files) {
      const content = readFileSync(join(process.cwd(), file), 'utf-8');
      for (const line of content.split('\n').filter((l) => l.includes('IEC 60601'))) {
        expect(negation.test(line), `${file}: ${line.trim()}`).toBe(true);
      }
    }
  });
});
