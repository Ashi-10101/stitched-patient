/**
 * Sound_Scheduler for bedside monitor beeps and alarms.
 * Feature: bedside-monitor
 * Requirements 7.1-7.9, 8.1-8.7, 11.1
 */

import type { TraceEngine } from './traceEngine';
import type { Ending } from './endingEvaluator';
import type { AlarmState } from '@/types';

// Re-export shared types from webAudioPort (not redefined)
export type { ToneSpec, ToneHandle, AudioPort, MonitorClock } from './webAudioPort';

export interface SoundConditions {
  soundOn: boolean;
  audioRunning: boolean;
  playing: boolean;
  connected: boolean;
  hasSample: boolean;
  ending: Ending;
  overallStatus: AlarmState;
  /** SpO2 as a percentage (0-100), not a fraction. */
  spo2Displayed: number | null;
  heartRate: number;
}

const SOUND_TICK_MS = 50;
const LOOKAHEAD_MS = 100;
const MIN_BEEP_GAP_MS = 150;
const RAMP_MS = 5;

// TODO(author): bedside-monitor spec draft, open question 3: beep pitch range and mapping
const BEEP_PITCH_MIN_HZ = 330;
const BEEP_PITCH_MAX_HZ = 880;
const BEEP_SPO2_SPAN = [50, 100] as const;

// TODO(author): bedside-monitor spec draft, open question 4: alarm patterns
// These are illustrative sounds, not IEC 60601-1-8 signals
const MAX_GAIN = 0.15;
const BEEP_DURATION_MS = 60;

// Warning pattern: 2 tones of 660 Hz, 150 ms each, 120 ms apart; repeat every 5 s
// This is an illustrative pattern, not an IEC 60601-1-8 signal
const WARNING_PATTERN = {
  tones: [
    { offsetMs: 0, frequencyHz: 660, durationMs: 150 },
    { offsetMs: 270, frequencyHz: 660, durationMs: 150 },
  ],
  repeatMs: 5000,
};

// Critical pattern: 3 tones of 880 Hz, 120 ms each, 80 ms apart; repeat every 2 s
// This is an illustrative pattern, not an IEC 60601-1-8 signal
const CRITICAL_PATTERN = {
  tones: [
    { offsetMs: 0, frequencyHz: 880, durationMs: 120 },
    { offsetMs: 200, frequencyHz: 880, durationMs: 120 },
    { offsetMs: 400, frequencyHz: 880, durationMs: 120 },
  ],
  repeatMs: 2000,
};

/**
 * Returns true when sound is allowed (gate open).
 * Requirement 7.6
 */
export function soundAllowed(c: SoundConditions): boolean {
  return c.soundOn && c.audioRunning && c.playing && c.connected && c.hasSample && c.ending === 'none';
}

/**
 * Compute beep pitch from SpO2 Displayed_Value.
 * Linear mapping over BEEP_SPO2_SPAN, clamped to [BEEP_PITCH_MIN_HZ, BEEP_PITCH_MAX_HZ].
 * Requirements 7.2, 7.3
 */
export function beepPitch(spo2Displayed: number): number {
  const [min, max] = BEEP_SPO2_SPAN;
  const t = (spo2Displayed - min) / (max - min);
  const clamped = Math.max(0, Math.min(1, t));
  return BEEP_PITCH_MIN_HZ + clamped * (BEEP_PITCH_MAX_HZ - BEEP_PITCH_MIN_HZ);
}

export interface SoundScheduler {
  update(c: SoundConditions): void;
  dispose(): void;
}

/**
 * Create a Sound_Scheduler.
 * Ticks every 50ms, looks ahead 100ms (capped at advancingUntilMs).
 * Cancels unstarted beeps on new samples.
 * Cancels everything synchronously when soundAllowed becomes false.
 * Separate beep and alarm handles.
 * Requirements 7.1, 7.4, 7.5, 7.7, 7.8, 7.9, 8.1-8.6, 11.1
 */
export function createSoundScheduler(deps: {
  clock: import('./webAudioPort').MonitorClock;
  port: import('./webAudioPort').AudioPort;
  trace: Pick<TraceEngine, 'clockAt' | 'advancingUntilMs' | 'rCrossings' | 'frame' | 'subscribe'>;
}): SoundScheduler {
  const { clock, port, trace } = deps;

  let timer: unknown = null;
  let conditions: SoundConditions | null = null;
  let lastScheduledS: number | null = null;
  let lastBeepTimeMs: number | null = null;
  let lastPitch = BEEP_PITCH_MAX_HZ;
  let currentAlarmStatus: AlarmState | null = null;
  let currentAlarmStartMs: number | null = null;

  const beepHandles: Array<{ cancel(): void; dueMs: number }> = [];
  const alarmHandles: Array<{ cancel(): void }> = [];

  let unsubscribe: (() => void) | null = null;

  function cancelAllBeeps(): void {
    for (const handle of beepHandles) {
      handle.cancel();
    }
    beepHandles.length = 0;
    lastBeepTimeMs = null;
  }

  function cancelAllAlarms(): void {
    for (const handle of alarmHandles) {
      handle.cancel();
    }
    alarmHandles.length = 0;
  }

  function cancelAll(): void {
    cancelAllBeeps();
    cancelAllAlarms();
  }

  function tick(): void {
    if (!conditions || !soundAllowed(conditions)) {
      return;
    }

    const now = clock.now();
    const c = conditions;
    const frame = trace.frame(now);
    if (!frame) return;

    // Heartbeat beeps
    const clockS = trace.clockAt(now);
    if (clockS !== null && c.heartRate > 0) {
      const advancingUntil = trace.advancingUntilMs(now);
      if (advancingUntil !== null && advancingUntil > now) {
        const horizon = Math.min(now + LOOKAHEAD_MS, advancingUntil);
        const horizonClockS = clockS + (horizon - now) / 1000;

        const fromS = lastScheduledS !== null ? lastScheduledS : clockS;
        const crossings = trace.rCrossings(fromS, horizonClockS);

        for (const crossS of crossings) {
          const dueMs = now + (crossS - clockS) * 1000;

          // Apply MIN_BEEP_GAP_MS
          if (lastBeepTimeMs !== null && dueMs - lastBeepTimeMs < MIN_BEEP_GAP_MS) {
            continue;
          }

          // Determine pitch
          let pitch = lastPitch;
          if (c.spo2Displayed !== null && Number.isFinite(c.spo2Displayed)) {
            pitch = beepPitch(c.spo2Displayed);
            lastPitch = pitch;
          }

          const handle = port.tone({
            frequencyHz: pitch,
            startMs: dueMs,
            durationMs: BEEP_DURATION_MS,
            gain: MAX_GAIN,
            channel: 'beep',
          });
          beepHandles.push({ cancel: handle.cancel.bind(handle), dueMs });
          lastBeepTimeMs = dueMs;
        }

        lastScheduledS = horizonClockS;
      }
    }

    // Alarm patterns
    if (c.overallStatus !== currentAlarmStatus) {
      cancelAllAlarms();
      currentAlarmStatus = c.overallStatus;
      currentAlarmStartMs = now;

      if (c.overallStatus === 'warning' || c.overallStatus === 'critical') {
        scheduleAlarmPattern(now);
      }
    } else if (currentAlarmStatus === 'warning' || currentAlarmStatus === 'critical') {
      // Schedule repeats within look-ahead
      scheduleAlarmPattern(now);
    }
  }

  function scheduleAlarmPattern(now: number): void {
    if (!conditions || !soundAllowed(conditions)) return;
    if (currentAlarmStartMs === null) return;

    const pattern = currentAlarmStatus === 'warning' ? WARNING_PATTERN : CRITICAL_PATTERN;
    // For alarms, use the full look-ahead horizon (not capped by advancingUntilMs)
    const horizon = now + LOOKAHEAD_MS;

    const elapsed = now - currentAlarmStartMs;
    let repeatIndex = Math.floor(elapsed / pattern.repeatMs);
    
    // Check current and next repeat
    for (let i = 0; i < 2; i++) {
      const repeatStart = currentAlarmStartMs + (repeatIndex + i) * pattern.repeatMs;
      
      for (const tone of pattern.tones) {
        const toneStart = repeatStart + tone.offsetMs;
        
        // Only schedule if within look-ahead and in the future
        if (toneStart >= now && toneStart <= horizon) {
          // Check if already scheduled (avoid duplicates)
          const isScheduled = alarmHandles.some(h => (h as any)._startMs === toneStart);
          if (!isScheduled) {
            const handle = port.tone({
              frequencyHz: tone.frequencyHz,
              startMs: toneStart,
              durationMs: tone.durationMs,
              gain: MAX_GAIN,
              channel: 'alarm',
            });
            (handle as any)._startMs = toneStart;
            alarmHandles.push(handle);
          }
        }
      }
    }
  }

  function onSample(): void {
    // Cancel only unstarted beeps (due time > now), keep started ones playing
    const now = clock.now();
    
    // Cancel unstarted beeps and find the latest beep that wasn't cancelled
    let latestKeptBeepTime: number | null = null;
    
    for (let i = beepHandles.length - 1; i >= 0; i--) {
      const handle = beepHandles[i];
      if (handle.dueMs > now) {
        // Unstarted beep - cancel and remove it
        handle.cancel();
        beepHandles.splice(i, 1);
      }
    }
    
    // Find the latest beep time among remaining (started) beeps
    for (const handle of beepHandles) {
      if (latestKeptBeepTime === null || handle.dueMs > latestKeptBeepTime) {
        latestKeptBeepTime = handle.dueMs;
      }
    }
    
    lastBeepTimeMs = latestKeptBeepTime;
    
    const clockS = trace.clockAt(now);
    if (clockS !== null) {
      lastScheduledS = clockS;
    }
    tick();
  }

  function startTimer(): void {
    if (timer !== null) return;
    timer = clock.setTimeout(() => {
      timer = null;
      tick();
      if (conditions && soundAllowed(conditions)) {
        startTimer();
      }
    }, SOUND_TICK_MS);
  }

  function stopTimer(): void {
    if (timer !== null) {
      clock.clearTimeout(timer);
      timer = null;
    }
  }

  return {
    update(c: SoundConditions): void {
      const wasAllowed = conditions !== null && soundAllowed(conditions);
      conditions = c;
      const nowAllowed = soundAllowed(c);

      if (!nowAllowed) {
        // Gate closed: cancel everything and stop timer
        cancelAll();
        stopTimer();
        lastScheduledS = null;
        lastBeepTimeMs = null;
        currentAlarmStatus = null;
        currentAlarmStartMs = null;

        // Unsubscribe from engine
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
      } else {
        // Gate open
        if (!wasAllowed) {
          // Just opened: reset state and subscribe to engine
          const now = clock.now();
          const frame = trace.frame(now);
          if (frame) {
            lastScheduledS = trace.clockAt(now);
            lastBeepTimeMs = null;
            currentAlarmStatus = null;
            currentAlarmStartMs = null;
          }

          if (unsubscribe === null) {
            unsubscribe = trace.subscribe(onSample);
          }

          tick();
          startTimer();
        } else {
          // Was already allowed, just update (tick will handle changes)
          tick();
        }
      }
    },

    dispose(): void {
      stopTimer();
      cancelAll();
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    },
  };
}
