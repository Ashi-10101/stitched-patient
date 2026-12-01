/**
 * useBedsideMonitor: Owns the Trace_Engine, Audio_Output gate, Sound_Scheduler and Sound_Setting.
 * Returns a BedsideMonitor for the session page.
 * Feature: bedside-monitor
 * Requirements 2.8, 2.10, 6.3, 6.4, 6.5, 6.6, 6.7, 7.6, 8.5, 11.1
 */

'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import type { SessionUiState } from '@/lib/sessionState';
import { createTraceEngine, type TraceEngine } from '@/lib/traceEngine';
import { createAudioOutput, webAudioPort, type AudioOutput, type AudioContextLike } from '@/lib/webAudioPort';
import {
  createSoundScheduler,
  soundAllowed,
  type SoundConditions,
  type SoundScheduler,
} from '@/lib/soundScheduler';
import { readSoundSetting, writeSoundSetting, soundKey } from '@/lib/soundSetting';
import { useReducedMotion } from './useReducedMotion';
import { displayedValue, readVital } from '@/lib/vitals';

export interface BedsideMonitor {
  engine: TraceEngine;
  sound: {
    on: boolean;
    status: 'off' | 'waiting' | 'running' | 'unavailable';
    toggle(): void;
  };
  reducedMotion: boolean;
}

/**
 * Compute SoundConditions from state.
 * Reads only connected, ending, avatar.overallStatus, latestSample and the sound/audio inputs.
 * Never reads Variant, side or a record (Requirement 11.1).
 * Requirements 7.6, 8.5, 11.1
 */
export function soundConditionsFrom(
  state: Pick<SessionUiState, 'connected' | 'ending' | 'avatar' | 'latestSample' | 'playing'>,
  soundOn: boolean,
  audioRunning: boolean,
): SoundConditions {
  const hasSample = state.latestSample !== null;
  const heartRateRaw = hasSample ? readVital(state.latestSample, 'heartRate') : undefined;
  const heartRate = heartRateRaw !== undefined ? heartRateRaw : NaN;
  const spo2Raw = hasSample ? readVital(state.latestSample, 'spO2') : undefined;
  // Convert SpO2 from fraction to percent for beep pitch calculation
  const shown = spo2Raw !== undefined ? displayedValue('spO2', spo2Raw) : undefined;
  /** SpO2 as a percentage (0-100), not a fraction. */
  const spo2Displayed = shown === undefined ? null : Number((shown * 100).toFixed(1));

  return {
    soundOn,
    audioRunning,
    playing: state.playing,
    connected: state.connected,
    hasSample,
    ending: state.ending.ending,
    overallStatus: state.avatar.overallStatus,
    spo2Displayed,
    heartRate,
  };
}

/**
 * useBedsideMonitor hook.
 * Creates and manages the Trace_Engine, Audio_Output gate and Sound_Scheduler.
 * The view does not affect the hook (Requirements 2.10, 6.4).
 */
export function useBedsideMonitor(sessionId: string, state: SessionUiState): BedsideMonitor {
  const reducedMotion = useReducedMotion();

  // Refs hold the engine, gate, scheduler and audio context across renders
  const engineRef = useRef<TraceEngine | null>(null);
  const audioOutputRef = useRef<AudioOutput | null>(null);
  const schedulerRef = useRef<SoundScheduler | null>(null);
  const audioContextRef = useRef<AudioContextLike | null>(null);

  // State for sound.on and sound.status so toggle() and activate() cause re-renders
  const [soundOn, setSoundOn] = useState(false);
  const [soundStatus, setSoundStatus] = useState<'off' | 'waiting' | 'running' | 'unavailable'>('off');

  // Initialize engine on first mount
  if (engineRef.current === null) {
    engineRef.current = createTraceEngine();
  }
  const engine = engineRef.current;

  // Initialize audio output gate on first mount
  if (audioOutputRef.current === null) {
    const storage = typeof window !== 'undefined' && window.sessionStorage;
    const storedOn = storage ? readSoundSetting(storage, sessionId) === 'on' : false;
    setSoundOn(storedOn);

    audioOutputRef.current = createAudioOutput(() => {
      if (typeof window === 'undefined' || !window.AudioContext) return null;
      try {
        const ctx = new window.AudioContext();
        // Map AudioContextState to the expected type
        const contextLike: AudioContextLike = {
          get currentTime() {
            return ctx.currentTime;
          },
          get state() {
            const s = ctx.state;
            return s === 'interrupted' ? 'suspended' : s;
          },
          resume: () => ctx.resume(),
          createOscillator: () => ctx.createOscillator(),
          createGain: () => ctx.createGain(),
          get destination() {
            return ctx.destination;
          },
        };
        audioContextRef.current = contextLike;
        return contextLike;
      } catch {
        return null;
      }
    }, (status) => {
      setSoundStatus(status);
    });

    if (storedOn) {
      audioOutputRef.current.setOn(true);
    }
  }
  const audioOutput = audioOutputRef.current;

  // Effect: create/recreate scheduler when needed (handles StrictMode unmount/remount)
  useEffect(() => {
    if (schedulerRef.current === null) {
      const clock = {
        now: () => performance.now(),
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
        clearTimeout: (handle: unknown) => clearTimeout(handle as number),
      };

      const port = {
        tone: (spec: import('@/lib/webAudioPort').ToneSpec) => {
          const ctx = audioContextRef.current;
          if (ctx === null) {
            return { cancel: () => {} };
          }
          return webAudioPort(ctx, clock).tone(spec);
        },
      };

      schedulerRef.current = createSoundScheduler({
        clock,
        port,
        trace: engine,
      });
    }

    return () => {
      if (schedulerRef.current) {
        schedulerRef.current.dispose();
        schedulerRef.current = null;
      }
    };
  }, [engine]);

  const scheduler = schedulerRef.current;

  // Effect: reset on currentBranchId change (fork) - BEFORE onSample effect
  const prevBranchIdRef = useRef(state.currentBranchId);
  useEffect(() => {
    if (state.currentBranchId !== prevBranchIdRef.current) {
      if (prevBranchIdRef.current !== null) {
        // This is a branch change (fork), reset the engine
        engine.reset();
        // After reset, the engine's playing flag is false, so restore it
        engine.setPlaying(state.playing, performance.now());
      }
      prevBranchIdRef.current = state.currentBranchId;
    }
  }, [engine, state.currentBranchId, state.playing]);

  // Effect: onSample when latestSample or currentBranchId changes - AFTER reset effect
  useEffect(() => {
    if (state.latestSample !== null && state.currentBranchId !== null) {
      engine.onSample(state.latestSample, state.currentBranchId, performance.now());
    }
  }, [engine, state.latestSample, state.currentBranchId]);

  // Effect: setPlaying when playing changes
  useEffect(() => {
    engine.setPlaying(state.playing, performance.now());
  }, [engine, state.playing]);

  // Effect: update scheduler conditions (depends on soundOn and soundStatus states)
  useEffect(() => {
    const currentScheduler = schedulerRef.current;
    if (!currentScheduler) return;
    const conditions = soundConditionsFrom(
      state,
      soundOn,
      soundStatus === 'running',
    );
    currentScheduler.update(conditions);
  }, [
    state.connected,
    state.ending,
    state.avatar.overallStatus,
    state.latestSample,
    state.playing,
    soundOn,
    soundStatus,
    state,
  ]);

  // Effect: install one-shot gesture listeners while waiting (depends on soundStatus state)
  useEffect(() => {
    if (soundStatus !== 'waiting') return;

    const activate = () => audioOutput.activate();

    document.addEventListener('click', activate, { once: true });
    document.addEventListener('keydown', activate, { once: true });
    document.addEventListener('touchend', activate, { once: true });

    return () => {
      document.removeEventListener('click', activate);
      document.removeEventListener('keydown', activate);
      document.removeEventListener('touchend', activate);
    };
  }, [audioOutput, soundStatus]);

  // Sound toggle callback
  const toggle = useCallback(() => {
    const newOn = !soundOn;
    setSoundOn(newOn);

    audioOutput.setOn(newOn);

    // Store the setting
    if (typeof window !== 'undefined' && window.sessionStorage) {
      writeSoundSetting(window.sessionStorage, sessionId, newOn ? 'on' : 'off');
    }

    // If turning on, activate immediately if possible
    if (newOn) {
      audioOutput.activate();
    }

    // Update scheduler with new conditions (will happen in effect due to soundOn change)
  }, [sessionId, audioOutput, soundOn]);

  return {
    engine,
    sound: {
      on: soundOn,
      status: soundStatus,
      toggle,
    },
    reducedMotion,
  };
}
