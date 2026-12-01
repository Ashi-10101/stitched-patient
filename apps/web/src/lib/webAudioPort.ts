/**
 * Web Audio port and Audio_Output gate for bedside monitor sound.
 * Feature: bedside-monitor
 * Requirements 6.5, 6.6, 6.7, 6.8, 7.9
 */

/** Timer seam for monitor sound; `FakeClock` from `src/test/fakeClock.ts` fits it. */
export interface MonitorClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: 'suspended' | 'running' | 'closed';
  resume(): Promise<void>;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
  readonly destination: AudioDestinationNode;
}

export interface ToneSpec {
  frequencyHz: number;
  startMs: number;
  durationMs: number;
  gain: number;
  channel: 'beep' | 'alarm';
}

export interface ToneHandle {
  cancel(): void;
}

export interface AudioPort {
  tone(spec: ToneSpec): ToneHandle;
}

export type AudioOutputStatus = 'off' | 'waiting' | 'running' | 'unavailable';

export interface AudioOutput {
  readonly status: AudioOutputStatus;
  activate(): void;
  setOn(on: boolean): void;
}

const RAMP_MS = 5;

/**
 * Create an Audio_Output gate.
 * Only activate() creates or resumes a context.
 * Status becomes 'unavailable' for a null factory, a throwing constructor or a rejected resume().
 * After restore of 'on', status is 'waiting' until a gesture.
 * Requirements 6.5, 6.6, 6.7
 */
export function createAudioOutput(
  factory: () => AudioContextLike | null,
  onStatusChange?: (status: AudioOutputStatus) => void
): AudioOutput {
  let ctx: AudioContextLike | null = null;
  let status: AudioOutputStatus = 'off';
  let on = false;

  function setStatus(newStatus: AudioOutputStatus) {
    if (status !== newStatus) {
      status = newStatus;
      onStatusChange?.(status);
    }
  }

  return {
    get status() {
      return status;
    },

    activate() {
      if (!on) return;
      if (status === 'unavailable') return;
      if (ctx !== null && ctx.state === 'running') {
        setStatus('running');
        return;
      }

      try {
        if (ctx === null) {
          const newCtx = factory();
          if (newCtx === null) {
            setStatus('unavailable');
            return;
          }
          ctx = newCtx;
        }

        if (ctx.state === 'suspended') {
          const resumePromise = ctx.resume();
          setStatus('waiting');
          resumePromise.then(
            () => {
              // Only set 'running' if still on
              if (on) {
                setStatus('running');
              }
            },
            () => {
              setStatus('unavailable');
            }
          );
        } else if (ctx.state === 'running') {
          setStatus('running');
        }
      } catch {
        setStatus('unavailable');
      }
    },

    setOn(newOn: boolean) {
      on = newOn;
      if (!on) {
        setStatus('off');
      } else {
        // After restore of 'on', status is 'waiting'
        if (ctx === null) {
          setStatus('waiting');
        } else if (ctx.state === 'running') {
          setStatus('running');
        } else {
          setStatus('waiting');
        }
      }
    },
  };
}

/**
 * Create an AudioPort backed by an AudioContext.
 * Uses one oscillator and one gain node per tone with linear ramps of RAMP_MS.
 * Requirements 6.8, 7.9
 */
export function webAudioPort(ctx: AudioContextLike, clock: Pick<MonitorClock, 'now'>): AudioPort {
  return {
    tone(spec: ToneSpec): ToneHandle {
      const { frequencyHz, startMs, durationMs, gain: targetGain } = spec;

      const startTime = ctx.currentTime + (startMs - clock.now()) / 1000;
      const endTime = startTime + durationMs / 1000;
      const rampS = RAMP_MS / 1000;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.value = frequencyHz;

      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(targetGain, startTime + rampS);
      gain.gain.setValueAtTime(targetGain, endTime - rampS);
      gain.gain.linearRampToValueAtTime(0, endTime);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(endTime);

      let cancelled = false;

      return {
        cancel() {
          if (cancelled) return;
          cancelled = true;

          const now = ctx.currentTime;
          if (now < startTime) {
            // Not started yet, stop it
            osc.stop(now);
          } else if (now < endTime) {
            // Started, ramp down
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(gain.gain.value, now);
            gain.gain.linearRampToValueAtTime(0, now + rampS);
            osc.stop(now + rampS);
          }
          // If already ended, nothing to do
        },
      };
    },
  };
}
