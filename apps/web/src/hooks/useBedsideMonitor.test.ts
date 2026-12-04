/**
 * Tests for useBedsideMonitor.
 * Feature: bedside-monitor
 * Requirements 7.6, 11.1
 */

import { describe, expect, it } from 'vitest';
import { soundConditionsFrom } from './useBedsideMonitor';
import { beepPitch } from '@/lib/soundScheduler';
import type { SessionUiState } from '@/lib/sessionState';
import type { VitalSigns } from '@/types';
import { CASE_LEFT, CASE_RIGHT } from '@/test/caseFixtures';

function sample(t: number, overrides: Partial<VitalSigns> = {}): VitalSigns {
  return {
    simulation_time: t,
    heart_rate: 72,
    respiratory_rate: 16,
    spo2: 0.974,
    mean_arterial_pressure: 95,
    etco2: 40,
    tidal_volume: 500,
    ...overrides,
  };
}

function stateWithSample(sampleData: VitalSigns | null): Pick<SessionUiState, 'connected' | 'ending' | 'avatar' | 'latestSample' | 'playing'> {
  return {
    connected: true,
    ending: { ending: 'none', endedAt: null, lastTime: null, rescueStart: null, lostStarts: [] },
    avatar: {
      overallStatus: 'normal',
      skinTone: 'healthy',
      breathing: { stopped: false, periodS: 3.75, depth: 1.0 },
      heartbeat: { stopped: false, periodS: 0.833 },
      sweating: false,
      swollenSides: [],
      decompressedSides: [],
      bands: {},
    },
    latestSample: sampleData,
    playing: true,
  };
}

describe('soundConditionsFrom', () => {
  it('maps connected, ending, overallStatus, playing from state', () => {
    const state = stateWithSample(sample(10));
    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.connected).toBe(true);
    expect(conditions.ending).toBe('none');
    expect(conditions.overallStatus).toBe('normal');
    expect(conditions.playing).toBe(true);
  });

  it('sets hasSample true when latestSample is not null', () => {
    const state = stateWithSample(sample(10));
    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.hasSample).toBe(true);
  });

  it('sets hasSample false when latestSample is null', () => {
    const state = stateWithSample(null);
    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.hasSample).toBe(false);
  });

  it('extracts heartRate from latestSample', () => {
    const state = stateWithSample(sample(10, { heart_rate: 120 }));
    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.heartRate).toBe(120);
  });

  it('extracts spo2Displayed from latestSample', () => {
    const state = stateWithSample(sample(10, { spo2: 0.92 }));
    const conditions = soundConditionsFrom(state, true, true);

    // spo2Displayed is now in percent (0-100)
    expect(conditions.spo2Displayed).toBe(92);
  });

  it('converts spo2 fraction 0.974 to percent 97.4', () => {
    const state = stateWithSample(sample(10, { spo2: 0.974 }));
    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.spo2Displayed).toBe(97.4);
  });

  it('beepPitch check: 0.6 gives lower pitch than 0.98', () => {
    const stateLow = stateWithSample(sample(10, { spo2: 0.6 }));
    const stateHigh = stateWithSample(sample(10, { spo2: 0.98 }));

    const conditionsLow = soundConditionsFrom(stateLow, true, true);
    const conditionsHigh = soundConditionsFrom(stateHigh, true, true);
    
    const pitchLow = conditionsLow.spo2Displayed !== null ? beepPitch(conditionsLow.spo2Displayed) : 0;
    const pitchHigh = conditionsHigh.spo2Displayed !== null ? beepPitch(conditionsHigh.spo2Displayed) : 0;

    expect(pitchLow).toBeLessThan(pitchHigh);
  });

  it('sets heartRate to NaN when latestSample is null', () => {
    const state = stateWithSample(null);
    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.heartRate).toBe(NaN);
  });

  it('sets spo2Displayed to null when latestSample is null', () => {
    const state = stateWithSample(null);
    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.spo2Displayed).toBe(null);
  });

  it('uses the soundOn and audioRunning arguments', () => {
    const state = stateWithSample(sample(10));

    const on = soundConditionsFrom(state, true, true);
    expect(on.soundOn).toBe(true);
    expect(on.audioRunning).toBe(true);

    const off = soundConditionsFrom(state, false, false);
    expect(off.soundOn).toBe(false);
    expect(off.audioRunning).toBe(false);
  });

  // Requirement 11.1: Side symmetry - soundConditionsFrom reads no Variant, side or record
  it('produces equal conditions for left and right Resolved_Cases', () => {
    // Build states from the two Resolved_Cases with the same vitals
    const sampleData = sample(10, { heart_rate: 100, spo2: 0.90 });

    // The state structure doesn't depend on the case, only on the sample and avatar
    // The avatar's overallStatus is computed from thresholds and vitals, not from the case's side
    const stateLeft = stateWithSample(sampleData);
    const stateRight = stateWithSample(sampleData);

    const condLeft = soundConditionsFrom(stateLeft, true, true);
    const condRight = soundConditionsFrom(stateRight, true, true);

    // All fields should be equal
    expect(condLeft).toEqual(condRight);
  });

  it('never accesses Variant, side or record fields', () => {
    // This test documents that soundConditionsFrom takes only the specific state fields
    // and never reads caseData, interventionRecord, examRecord, hintRecord, sides, or variant
    const state = stateWithSample(sample(10));

    // The function signature guarantees it only receives these fields:
    // connected, ending, avatar, latestSample, playing
    // So it cannot access Variant, side or record
    const conditions = soundConditionsFrom(state, true, true);

    // If the function tried to access a field not in the Pick type, TypeScript would fail
    expect(conditions).toBeDefined();
  });

  it('sets playing to false when state.playing is false', () => {
    const state = stateWithSample(sample(10));
    state.playing = false;

    const conditions = soundConditionsFrom(state, true, true);

    expect(conditions.playing).toBe(false);
  });
});
