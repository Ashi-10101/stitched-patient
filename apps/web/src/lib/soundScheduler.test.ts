/**
 * Tests for Sound_Scheduler.
 * Feature: bedside-monitor
 */

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { beepPitch, soundAllowed, createSoundScheduler, type SoundConditions } from './soundScheduler';
import { createFakeClock } from '@/test/fakeClock';
import { createTraceEngine, type TraceEngine } from './traceEngine';
import type { AudioPort, ToneSpec, ToneHandle } from './webAudioPort';
import type { VitalSigns } from '@/types';
import { PBT_PARAMS } from '@/test/pbt';
import { arbSampleSequence } from '@/test/generators';
import { CASE_LEFT, CASE_RIGHT } from '@/test/caseFixtures';
import { mapAvatar } from './avatarMapper';
import { R_PHASE } from './waveforms';

// Feature: bedside-monitor, Property 10: Beep_Pitch is monotone and bounded
// Validates: Requirements 7.3
describe('beepPitch property test', () => {
  it('Property 10: Beep_Pitch is monotone and bounded', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 150, noNaN: true }),
        fc.float({ min: 0, max: 150, noNaN: true }),
        (spo2a: number, spo2b: number) => {
          const pitchA = beepPitch(spo2a);
          const pitchB = beepPitch(spo2b);

          // Bounded: within [330, 880]
          expect(pitchA).toBeGreaterThanOrEqual(330);
          expect(pitchA).toBeLessThanOrEqual(880);
          expect(pitchB).toBeGreaterThanOrEqual(330);
          expect(pitchB).toBeLessThanOrEqual(880);

          // Monotone: if spo2a < spo2b, then pitchA <= pitchB
          if (spo2a < spo2b) {
            expect(pitchA).toBeLessThanOrEqual(pitchB);
          } else if (spo2a > spo2b) {
            expect(pitchA).toBeGreaterThanOrEqual(pitchB);
          } else {
            expect(pitchA).toBeCloseTo(pitchB, 5);
          }
        }
      ),
      PBT_PARAMS
    );
  });
});

// Feature: bedside-monitor, Property 11: Scheduler tones respect the gate, the gap and the gain
// Validates: Requirements 7.5, 7.6, 7.9
describe('scheduler gate, gap and gain property test', () => {
  it('Property 11: Scheduler tones respect the gate, the gap and the gain', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            type: fc.constantFrom('update' as const, 'advance' as const, 'sample' as const, 'toggleCondition' as const),
            advanceMs: fc.integer({ min: 50, max: 400 }),
            conditionKey: fc.constantFrom<keyof SoundConditions>(
              'soundOn', 'audioRunning', 'playing', 'connected', 'hasSample'
            ),
            status: fc.constantFrom<SoundConditions['overallStatus']>('normal', 'warning', 'critical'),
          }),
          { minLength: 20, maxLength: 40 }
        ),
        async (steps) => {
          const clock = createFakeClock(0);
          const engine = createTraceEngine();
          
          interface ToneRecord {
            startMs: number;
            cancelMs: number | null;
            spec: ToneSpec;
          }
          
          const recordedTones: ToneRecord[] = [];

          const port: AudioPort = {
            tone(spec: ToneSpec): ToneHandle {
              const record: ToneRecord = { startMs: spec.startMs, cancelMs: null, spec };
              recordedTones.push(record);

              return {
                cancel() {
                  if (record.cancelMs === null) {
                    record.cancelMs = clock.now();
                  }
                },
              };
            },
          };

          const scheduler = createSoundScheduler({ clock, port, trace: engine });

          const conditions: SoundConditions = {
            soundOn: true,
            audioRunning: true,
            playing: true,
            connected: true,
            hasSample: true,
            ending: 'none',
            overallStatus: 'normal',
            spo2Displayed: 95,
            heartRate: 80,
          };

          const baseSample: VitalSigns = {
            simulation_time: 0,
            heart_rate: 80,
            respiratory_rate: 16,
            spo2: 0.95,
            mean_arterial_pressure: 95,
            etco2: 40,
            tidal_volume: 500,
          };

          engine.onSample(baseSample, 'branch-1', 0);
          engine.setPlaying(true, 0);

          for (const step of steps) {
            if (step.type === 'advance') {
              await clock.advance(step.advanceMs);
            } else if (step.type === 'sample') {
              const now = clock.now();
              const sample = { ...baseSample, simulation_time: now / 1000 };
              engine.onSample(sample, 'branch-1', now);
            } else if (step.type === 'toggleCondition') {
              const key = step.conditionKey;
              const newValue = !conditions[key];
              if (key === 'soundOn' || key === 'audioRunning' || key === 'playing' || key === 'connected' || key === 'hasSample') {
                conditions[key] = newValue as boolean;
              }
              scheduler.update(conditions);
            } else if (step.type === 'update') {
              conditions.overallStatus = step.status;
              scheduler.update(conditions);
            }
          }

          scheduler.dispose();

          let beepCount = 0;
          let alarmCount = 0;

          for (const tone of recordedTones) {
            const { spec } = tone;

            expect(spec.gain).toBe(0.15);

            if (spec.channel === 'beep') {
              beepCount++;
            } else {
              alarmCount++;
            }
          }

          const uncancelledBeeps = recordedTones.filter(
            t => t.spec.channel === 'beep' && t.cancelMs === null
          );
          
          for (let i = 1; i < uncancelledBeeps.length; i++) {
            const gap = uncancelledBeeps[i].startMs - uncancelledBeeps[i - 1].startMs;
            expect(gap).toBeGreaterThanOrEqual(150);
          }

          fc.pre(beepCount >= 3 || alarmCount >= 2);
        }
      ),
      PBT_PARAMS
    );
  });
});

// Feature: bedside-monitor, Property 12: Beeps fall on the drawn R peaks
// Validates: Requirements 7.1
describe('beeps on R peaks property test', () => {
  it('Property 12: Beeps fall on the drawn R peaks', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 300 }), // heart rate in (0, 300]
        async (heartRate: number) => {
          interface BeepRecord {
            startMs: number;
            cancelled: boolean;
            cancelTimeMs: number | null;
          }
          
          const results: number[][] = [];
          
          for (const sampleIntervalMs of [1000, 500, 250]) {
            const clock = createFakeClock(0);
            const engine = createTraceEngine();
            const beepRecords: BeepRecord[] = [];

            const port: AudioPort = {
              tone(spec: ToneSpec): ToneHandle {
                if (spec.channel === 'beep') {
                  const record: BeepRecord = { startMs: spec.startMs, cancelled: false, cancelTimeMs: null };
                  beepRecords.push(record);
                  return {
                    cancel() {
                      if (!record.cancelled) {
                        record.cancelled = true;
                        record.cancelTimeMs = clock.now();
                      }
                    },
                  };
                }
                return { cancel() {} };
              },
            };

            const scheduler = createSoundScheduler({ clock, port, trace: engine });

            const baseSample: VitalSigns = {
              simulation_time: 0,
              heart_rate: heartRate,
              respiratory_rate: 16,
              spo2: 0.95,
              mean_arterial_pressure: 95,
              etco2: 40,
              tidal_volume: 500,
            };

            scheduler.update({
              soundOn: true,
              audioRunning: true,
              playing: true,
              connected: true,
              hasSample: true,
              ending: 'none',
              overallStatus: 'normal',
              spo2Displayed: 95,
              heartRate,
            });

            for (let t = 0; t <= 6000; t += sampleIntervalMs) {
              if (t > 0) {
                await clock.advance(sampleIntervalMs);
              }
              const now = clock.now();
              const sample = { ...baseSample, simulation_time: now / 1000 };
              engine.onSample(sample, 'branch-1', now);
              engine.setPlaying(true, now);
            }

            scheduler.dispose();

            // Count only tones that were not cancelled before their start
            const uncancelledBeeps = beepRecords
              .filter(b => !b.cancelled || (b.cancelTimeMs !== null && b.cancelTimeMs > b.startMs))
              .map(b => b.startMs);
            
            // Exclude the last 200 ms of the run
            const cutoffTime = clock.now() - 200;
            const validBeeps = uncancelledBeeps.filter(t => t <= cutoffTime);
            
            results.push(validBeeps);
          }

          // All three sample rates should produce the same beep times
          expect(results[0].length).toBe(results[1].length);
          expect(results[0].length).toBe(results[2].length);

          if (results[0].length > 0) {
            for (let i = 0; i < results[0].length; i++) {
              expect(Math.abs(results[0][i] - results[1][i])).toBeLessThan(0.01);
              expect(Math.abs(results[0][i] - results[2][i])).toBeLessThan(0.01);
            }
            
            // Verify minimum gap between beeps
            for (let i = 1; i < results[0].length; i++) {
              const gap = results[0][i] - results[0][i - 1];
              expect(gap).toBeGreaterThanOrEqual(150);
            }
          }
        }
      ),
      PBT_PARAMS
    );
    // 300 rates × 3 sample intervals of fake-clock steps: 1.3 to 4.9 s alone,
    // over the 5 s default when the full suite shares the CPU (12-05).
  }, 30_000);
});

// Feature: bedside-monitor, Property 13: Sound side symmetry
// Validates: Requirements 11.2
describe('sound side symmetry property test', () => {
  it('Property 13: Sound side symmetry', () => {
    fc.assert(
      fc.property(
        arbSampleSequence,
        (samples) => {
          const leftTones: Array<{ spec: ToneSpec; cancelMs: number | null }> = [];
          const rightTones: Array<{ spec: ToneSpec; cancelMs: number | null }> = [];
          
          let overallStatus: 'normal' | 'warning' | 'critical' = 'normal';

          for (const [caseData, tones] of [
            [CASE_LEFT, leftTones],
            [CASE_RIGHT, rightTones],
          ] as const) {
            const clock = createFakeClock(0);
            const engine = createTraceEngine();

            const port: AudioPort = {
              tone(spec: ToneSpec): ToneHandle {
                const record = { spec, cancelMs: null as number | null };
                tones.push(record);
                return {
                  cancel() {
                    if (record.cancelMs === null) {
                      record.cancelMs = clock.now();
                    }
                  },
                };
              },
            };

            const scheduler = createSoundScheduler({ clock, port, trace: engine });

            let overallStatus: 'normal' | 'warning' | 'critical' = 'normal';

            for (const sample of samples) {
              if (!Number.isFinite(sample.simulation_time)) continue;

              const now = clock.now();
              const fullSample: VitalSigns = {
                simulation_time: sample.simulation_time,
                heart_rate: sample.heart_rate ?? 80,
                respiratory_rate: sample.respiratory_rate ?? 16,
                spo2: sample.spo2 ?? 0.95,
                mean_arterial_pressure: sample.mean_arterial_pressure ?? 95,
                etco2: sample.etco2 ?? 40,
                tidal_volume: sample.tidal_volume ?? 500,
              };

              engine.onSample(fullSample, 'branch-1', now);
              engine.setPlaying(true, now);

              const avatarInput = {
                sample: fullSample,
                alarms: caseData.alarms,
                play: caseData.play!,
                scheduledInsults: caseData.timeline.scheduledInsults,
                activeInterventions: [],
                previous: null,
                firstPositiveTidalVolumeMl: null,
                revealedSides: 'all' as const,
              };

              const avatar = mapAvatar(avatarInput);
              const newOverallStatus = avatar.overallStatus;
              overallStatus = newOverallStatus;

              scheduler.update({
                soundOn: true,
                audioRunning: true,
                playing: true,
                connected: true,
                hasSample: true,
                ending: 'none',
                overallStatus,
                spo2Displayed: fullSample.spo2 * 100,
                heartRate: fullSample.heart_rate,
              });

              void clock.advance(100);
            }

            scheduler.dispose();
          }

          expect(leftTones.length).toBe(rightTones.length);

          for (let i = 0; i < leftTones.length; i++) {
            expect(leftTones[i].spec.frequencyHz).toBe(rightTones[i].spec.frequencyHz);
            expect(leftTones[i].spec.durationMs).toBe(rightTones[i].spec.durationMs);
            expect(leftTones[i].spec.gain).toBe(rightTones[i].spec.gain);
            expect(leftTones[i].spec.channel).toBe(rightTones[i].spec.channel);
            expect(leftTones[i].spec.startMs).toBe(rightTones[i].spec.startMs);
            
            if (leftTones[i].cancelMs === null) {
              expect(rightTones[i].cancelMs).toBe(null);
            } else {
              expect(rightTones[i].cancelMs).toBe(leftTones[i].cancelMs);
            }
          }

          fc.pre(leftTones.some(t => t.spec.channel === 'beep'));
          const hasAlarm = leftTones.some(t => t.spec.channel === 'alarm');
          fc.pre(hasAlarm || overallStatus === 'normal');
        }
      ),
      PBT_PARAMS
    );
  });
});

// Unit tests with FakeClock
describe('soundScheduler unit tests', () => {
  it('should not call port while off', () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    let callCount = 0;

    const port: AudioPort = {
      tone(): ToneHandle {
        callCount++;
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: false, // OFF
      audioRunning: false,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 80,
    });

    void clock.advance(1000);

    expect(callCount).toBe(0);
    scheduler.dispose();
  });

  it('should produce one beep per R peak at the same times at 1x, 2x and 4x', async () => {
    // Test that beep timing is independent of sample arrival rate
    const heartRate = 80;
    const expectedBeepTimes: number[][] = [];

    for (const sampleIntervalMs of [1000, 500, 250]) { // 1x, 2x, 4x
      const clock = createFakeClock(0);
      const engine = createTraceEngine();
      const beepTimes: number[] = [];

      const port: AudioPort = {
        tone(spec: ToneSpec): ToneHandle {
          if (spec.channel === 'beep') {
            beepTimes.push(spec.startMs);
          }
          return { cancel() {} };
        },
      };

      const scheduler = createSoundScheduler({ clock, port, trace: engine });

      const baseSample: VitalSigns = {
        simulation_time: 0,
        heart_rate: heartRate,
        respiratory_rate: 16,
        spo2: 0.95,
        mean_arterial_pressure: 95,
        etco2: 40,
        tidal_volume: 500,
      };

      scheduler.update({
        soundOn: true,
        audioRunning: true,
        playing: true,
        connected: true,
        hasSample: true,
        ending: 'none',
        overallStatus: 'normal',
        spo2Displayed: 95,
        heartRate,
      });

      // Send samples at the specified interval, advancing time first
      for (let t = 0; t <= 3000; t += sampleIntervalMs) {
        await clock.advance(t === 0 ? 0 : sampleIntervalMs);
        const sample = { ...baseSample, simulation_time: clock.now() / 1000 };
        engine.onSample(sample, 'branch-1', clock.now());
        engine.setPlaying(true, clock.now());
      }

      scheduler.dispose();

      expectedBeepTimes.push(beepTimes);
    }

    // All three rate variants should produce the same number of beeps
    expect(expectedBeepTimes[0].length).toBe(expectedBeepTimes[1].length);
    expect(expectedBeepTimes[0].length).toBe(expectedBeepTimes[2].length);
    expect(expectedBeepTimes[0].length).toBeGreaterThan(2);

    // And the beep times should match (within floating point tolerance)
    for (let i = 0; i < expectedBeepTimes[0].length; i++) {
      expect(Math.abs(expectedBeepTimes[0][i] - expectedBeepTimes[1][i])).toBeLessThan(0.01);
      expect(Math.abs(expectedBeepTimes[0][i] - expectedBeepTimes[2][i])).toBeLessThan(0.01);
    }
  });

  it('should not beep while clock is held', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const beepTimes: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          beepTimes.push(spec.startMs);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(false, 0); // Paused - clock held

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: false, // Paused
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 80,
    });

    await clock.advance(2000);

    expect(beepTimes.length).toBe(0);
    scheduler.dispose();
  });

  it('should use pitch from SpO2 Displayed_Value', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const recordedFreqs: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          recordedFreqs.push(spec.frequencyHz);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 120, // Fast to get beeps quickly
      respiratory_rate: 16,
      spo2: 0.70, // Low SpO2
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 70, // Low
      heartRate: 120,
    });

    await clock.advance(1000);

    scheduler.dispose();

    expect(recordedFreqs.length).toBeGreaterThan(0);
    // Low SpO2 should give low pitch (closer to 330 Hz)
    for (const freq of recordedFreqs) {
      expect(freq).toBeGreaterThanOrEqual(330);
      expect(freq).toBeLessThan(600); // Should be in lower half
    }
  });

  it('should stop within 200ms on pause, disconnect and lost ending', async () => {
    for (const scenario of [
      { name: 'pause', update: { playing: false } },
      { name: 'disconnect', update: { connected: false } },
      { name: 'lost', update: { ending: 'lost' as const } },
    ]) {
      const clock = createFakeClock(0);
      const engine = createTraceEngine();
      const toneStarts: number[] = [];

      const port: AudioPort = {
        tone(spec: ToneSpec): ToneHandle {
          toneStarts.push(spec.startMs);
          return { cancel() {} };
        },
      };

      const scheduler = createSoundScheduler({ clock, port, trace: engine });

      const baseSample: VitalSigns = {
        simulation_time: 0,
        heart_rate: 120,
        respiratory_rate: 16,
        spo2: 0.95,
        mean_arterial_pressure: 95,
        etco2: 40,
        tidal_volume: 500,
      };

      engine.onSample(baseSample, 'branch-1', 0);
      engine.setPlaying(true, 0);

      let conditions: SoundConditions = {
        soundOn: true,
        audioRunning: true,
        playing: true,
        connected: true,
        hasSample: true,
        ending: 'none',
        overallStatus: 'normal',
        spo2Displayed: 95,
        heartRate: 120,
      };

      scheduler.update(conditions);
      await clock.advance(500);

      const tonesBeforeStop = toneStarts.length;

      // Apply the scenario
      conditions = { ...conditions, ...scenario.update };
      scheduler.update(conditions);

      await clock.advance(200);

      const tonesAfterStop = toneStarts.filter(t => t >= clock.now() - 200).length;

      // No new tones should be scheduled after the stop
      expect(tonesAfterStop).toBe(0);

      scheduler.dispose();
    }
  });

  it('should play Warning_Pattern and Critical_Pattern, and stop within 1s at normal', async () => {
    for (const status of ['warning', 'critical', 'normal'] as const) {
      const clock = createFakeClock(0);
      const engine = createTraceEngine();
      const alarmTones: ToneSpec[] = [];

      const port: AudioPort = {
        tone(spec: ToneSpec): ToneHandle {
          if (spec.channel === 'alarm') {
            alarmTones.push(spec);
          }
          return { cancel() {} };
        },
      };

      const scheduler = createSoundScheduler({ clock, port, trace: engine });

      const baseSample: VitalSigns = {
        simulation_time: 0,
        heart_rate: 80,
        respiratory_rate: 16,
        spo2: 0.95,
        mean_arterial_pressure: 95,
        etco2: 40,
        tidal_volume: 500,
      };

      engine.onSample(baseSample, 'branch-1', 0);
      engine.setPlaying(true, 0);

      scheduler.update({
        soundOn: true,
        audioRunning: true,
        playing: true,
        connected: true,
        hasSample: true,
        ending: 'none',
        overallStatus: status,
        spo2Displayed: 95,
        heartRate: 80,
      });

      await clock.advance(status === 'normal' ? 1000 : 6000);

      scheduler.dispose();

      if (status === 'normal') {
        expect(alarmTones.length).toBe(0);
      } else {
        expect(alarmTones.length).toBeGreaterThan(0);
      }
    }
  });

  it('should play beeps during an alarm', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const beeps: ToneSpec[] = [];
    const alarms: ToneSpec[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          beeps.push(spec);
        } else {
          alarms.push(spec);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'critical',
      spo2Displayed: 95,
      heartRate: 80,
    });

    await clock.advance(3000);

    scheduler.dispose();

    expect(beeps.length).toBeGreaterThan(0);
    expect(alarms.length).toBeGreaterThan(0);
  });

  it('should have different tone counts for warning and critical patterns', async () => {
    const warningTones: ToneSpec[] = [];
    const criticalTones: ToneSpec[] = [];

    for (const status of ['warning', 'critical'] as const) {
      const clock = createFakeClock(0);
      const engine = createTraceEngine();
      const tones: ToneSpec[] = status === 'warning' ? warningTones : criticalTones;

      const port: AudioPort = {
        tone(spec: ToneSpec): ToneHandle {
          if (spec.channel === 'alarm') {
            tones.push(spec);
          }
          return { cancel() {} };
        },
      };

      const scheduler = createSoundScheduler({ clock, port, trace: engine });

      const baseSample: VitalSigns = {
        simulation_time: 0,
        heart_rate: 80,
        respiratory_rate: 16,
        spo2: 0.95,
        mean_arterial_pressure: 95,
        etco2: 40,
        tidal_volume: 500,
      };

      engine.onSample(baseSample, 'branch-1', 0);
      engine.setPlaying(true, 0);

      scheduler.update({
        soundOn: true,
        audioRunning: true,
        playing: true,
        connected: true,
        hasSample: true,
        ending: 'none',
        overallStatus: status,
        spo2Displayed: 95,
        heartRate: 80,
      });

      // Run for one full repeat cycle
      await clock.advance(status === 'warning' ? 5500 : 2500);

      scheduler.dispose();
    }

    // Warning has 2 tones per cycle, critical has 3
    // Count distinct tone starts in first cycle
    const warningFirstCycle = warningTones.filter(t => t.startMs < 5000).length;
    const criticalFirstCycle = criticalTones.filter(t => t.startMs < 2000).length;

    expect(warningFirstCycle).toBeGreaterThanOrEqual(2);
    expect(criticalFirstCycle).toBeGreaterThanOrEqual(3);
    expect(criticalFirstCycle).toBeGreaterThan(warningFirstCycle);
  });

  it('should continue alarm pattern during a stall (beeps stop but alarm keeps going)', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const alarmTones: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'alarm') {
          alarmTones.push(spec.startMs);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'warning',
      spo2Displayed: 95,
      heartRate: 80,
    });

    // Advance 12 seconds without sending new samples (stream stalls)
    await clock.advance(12000);

    scheduler.dispose();

    // Alarm pattern should continue during stall
    // Warning pattern repeats every 5s, so we should have tones near 0, 5000, and 10000 ms
    const tonesNear5s = alarmTones.filter(t => Math.abs(t - 5000) < 500);
    const tonesNear10s = alarmTones.filter(t => Math.abs(t - 10000) < 500);

    expect(tonesNear5s.length).toBeGreaterThan(0);
    expect(tonesNear10s.length).toBeGreaterThan(0);
  });

  // Unit tests for surviving mutants
  it('mutant: enforces 150 ms minimum beep gap', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const beepTimes: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          beepTimes.push(spec.startMs);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 240, // Very fast to test gap enforcement
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 240,
    });

    await clock.advance(2000);
    scheduler.dispose();

    for (let i = 1; i < beepTimes.length; i++) {
      expect(beepTimes[i] - beepTimes[i - 1]).toBeGreaterThanOrEqual(150);
    }
  });

  it('mutant: gain is exactly 0.15, not 0.3', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const gains: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        gains.push(spec.gain);
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'critical',
      spo2Displayed: 95,
      heartRate: 80,
    });

    await clock.advance(1000);
    scheduler.dispose();

    expect(gains.length).toBeGreaterThan(0);
    for (const gain of gains) {
      expect(gain).toBe(0.15);
      expect(gain).not.toBe(0.3);
    }
  });

  it('mutant: cancels tones when gate closes', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const handles: Array<{ cancelled: boolean }> = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        const handle = { cancelled: false };
        handles.push(handle);
        return {
          cancel() {
            handle.cancelled = true;
          },
        };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 80,
    });

    await clock.advance(500);

    const handlesBeforeClose = handles.length;
    expect(handlesBeforeClose).toBeGreaterThan(0);

    scheduler.update({
      soundOn: false,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 80,
    });

    const cancelledCount = handles.filter(h => h.cancelled).length;
    expect(cancelledCount).toBeGreaterThan(0);

    scheduler.dispose();
  });

  it('mutant: cancels unstarted beeps on new sample', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const beepSpecs: Array<{ startMs: number; cancelled: boolean }> = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          const record = { startMs: spec.startMs, cancelled: false };
          beepSpecs.push(record);
          return {
            cancel() {
              record.cancelled = true;
            },
          };
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 80,
    });

    await clock.advance(100);

    const beepsBeforeSample = beepSpecs.length;

    if (beepsBeforeSample > 0) {
      const now = clock.now();
      const newSample = { ...baseSample, simulation_time: now / 1000 };
      engine.onSample(newSample, 'branch-1', now);

      const cancelledBeeps = beepSpecs.filter(b => b.cancelled && b.startMs > now);
      expect(cancelledBeeps.length).toBeGreaterThan(0);
    }

    scheduler.dispose();
  });

  it('mutant: look-ahead is capped at advancingUntilMs', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const beepTimes: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          beepTimes.push(spec.startMs);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 80,
    });

    await clock.advance(100);

    const advancingUntil = engine.advancingUntilMs(clock.now());
    if (advancingUntil !== null) {
      const futureBeeps = beepTimes.filter(t => t > advancingUntil);
      expect(futureBeeps.length).toBe(0);
    }

    scheduler.dispose();
  });

  it('mutant: cancels old alarm pattern on status change', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const alarmSpecs: Array<{ startMs: number; cancelled: boolean; freq: number }> = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'alarm') {
          const record = { startMs: spec.startMs, cancelled: false, freq: spec.frequencyHz };
          alarmSpecs.push(record);
          return {
            cancel() {
              record.cancelled = true;
            },
          };
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'warning',
      spo2Displayed: 95,
      heartRate: 80,
    });

    await clock.advance(500);

    const warningAlarms = alarmSpecs.length;
    expect(warningAlarms).toBeGreaterThan(0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'critical',
      spo2Displayed: 95,
      heartRate: 80,
    });

    const cancelledWarningAlarms = alarmSpecs.filter(a => a.cancelled && a.freq === 660);
    expect(cancelledWarningAlarms.length).toBeGreaterThan(0);

    scheduler.dispose();
  });

  it('mutant: uses previous pitch for missing SpO2, not max pitch', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const beepFreqs: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          beepFreqs.push(spec.frequencyHz);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 120,
      respiratory_rate: 16,
      spo2: 0.70,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 70,
      heartRate: 120,
    });

    await clock.advance(500);

    const lowPitchBeeps = beepFreqs.filter(f => f < 600);
    expect(lowPitchBeeps.length).toBeGreaterThan(0);
    
    const previousPitch = beepFreqs[beepFreqs.length - 1];
    beepFreqs.length = 0;

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: null,
      heartRate: 120,
    });

    await clock.advance(500);

    for (const freq of beepFreqs) {
      expect(freq).toBe(previousPitch);
    }

    scheduler.dispose();
  });

  it('mutant: beeps are not 60 ms late', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    const beepTimes: number[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          beepTimes.push(spec.startMs);
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 60,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 60,
    });

    await clock.advance(3000);
    scheduler.dispose();

    expect(beepTimes.length).toBeGreaterThan(0);

    const expectedInterval = 1000;
    for (let i = 1; i < beepTimes.length; i++) {
      const actualInterval = beepTimes[i] - beepTimes[i - 1];
      const error = Math.abs(actualInterval - expectedInterval);
      expect(error).toBeLessThan(100);
      expect(Math.abs(error - 60)).toBeGreaterThan(10);
    }
  });

  it('heart rate 60 at 4x produces 6 beeps in 5.8 s', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    
    interface BeepRecord {
      startMs: number;
      cancelled: boolean;
      cancelTimeMs: number | null;
    }
    
    const beepRecords: BeepRecord[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          const record: BeepRecord = { startMs: spec.startMs, cancelled: false, cancelTimeMs: null };
          beepRecords.push(record);
          return {
            cancel() {
              if (!record.cancelled) {
                record.cancelled = true;
                record.cancelTimeMs = clock.now();
              }
            },
          };
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 60,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 60,
    });

    // Send samples every 250ms (4x rate)
    for (let t = 0; t <= 5800; t += 250) {
      if (t > 0) {
        await clock.advance(250);
      }
      const now = clock.now();
      const sample = { ...baseSample, simulation_time: now / 1000 };
      engine.onSample(sample, 'branch-1', now);
      engine.setPlaying(true, now);
    }

    scheduler.dispose();

    // Count only beeps that were not cancelled before their start
    const uncancelledBeeps = beepRecords
      .filter(b => !b.cancelled || (b.cancelTimeMs !== null && b.cancelTimeMs > b.startMs));

    // Should have 6 beeps (at ~300, 1300, 2300, 3300, 4300, 5300 ms)
    expect(uncancelledBeeps.length).toBe(6);
    
    // Verify they're roughly 1 second apart
    for (let i = 1; i < uncancelledBeeps.length; i++) {
      const gap = uncancelledBeeps[i].startMs - uncancelledBeeps[i - 1].startMs;
      expect(gap).toBeGreaterThanOrEqual(950);
      expect(gap).toBeLessThanOrEqual(1050);
    }
  });

  it('started beep is not cancelled by a new sample', async () => {
    const clock = createFakeClock(0);
    const engine = createTraceEngine();
    
    interface BeepRecord {
      startMs: number;
      cancelled: boolean;
    }
    
    const beepRecords: BeepRecord[] = [];

    const port: AudioPort = {
      tone(spec: ToneSpec): ToneHandle {
        if (spec.channel === 'beep') {
          const record: BeepRecord = { startMs: spec.startMs, cancelled: false };
          beepRecords.push(record);
          return {
            cancel() {
              record.cancelled = true;
            },
          };
        }
        return { cancel() {} };
      },
    };

    const scheduler = createSoundScheduler({ clock, port, trace: engine });

    const baseSample: VitalSigns = {
      simulation_time: 0,
      heart_rate: 80,
      respiratory_rate: 16,
      spo2: 0.95,
      mean_arterial_pressure: 95,
      etco2: 40,
      tidal_volume: 500,
    };

    engine.onSample(baseSample, 'branch-1', 0);
    engine.setPlaying(true, 0);

    scheduler.update({
      soundOn: true,
      audioRunning: true,
      playing: true,
      connected: true,
      hasSample: true,
      ending: 'none',
      overallStatus: 'normal',
      spo2Displayed: 95,
      heartRate: 80,
    });

    // Wait for beeps to be scheduled (need enough time for tick to run and lookahead to schedule)
    await clock.advance(150);

    const beepsAfterInit = beepRecords.length;
    expect(beepsAfterInit).toBeGreaterThan(0);

    // Find a beep that should have already started
    const now = clock.now();
    const startedBeeps = beepRecords.filter(b => b.startMs <= now);
    
    if (startedBeeps.length > 0) {
      const startedBeep = startedBeeps[0];
      
      // Send a new sample - should NOT cancel started beeps
      const newSample = { ...baseSample, simulation_time: now / 1000 };
      engine.onSample(newSample, 'branch-1', now);
      
      // The started beep should still not be cancelled
      expect(startedBeep.cancelled).toBe(false);
      
      // Unstarted beeps (startMs > now) should be cancelled
      const unstartedBeeps = beepRecords.filter(b => b.startMs > now);
      const cancelledUnstarted = unstartedBeeps.filter(b => b.cancelled);
      
      // At least some unstarted beeps should have been cancelled
      if (unstartedBeeps.length > 0) {
        expect(cancelledUnstarted.length).toBeGreaterThan(0);
      }
    }

    scheduler.dispose();
  });
});
