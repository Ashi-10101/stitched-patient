/**
 * Tests for Audio_Output gate and Web Audio port.
 * Feature: bedside-monitor
 */

import { describe, it, expect, vi } from 'vitest';
import { createAudioOutput, webAudioPort, type AudioContextLike, type AudioOutputStatus } from './webAudioPort';

// Unit tests
describe('webAudioPort unit tests', () => {
  describe('createAudioOutput', () => {
    it('should not create context outside activate()', () => {
      let factoryCalled = false;
      const factory = () => {
        factoryCalled = true;
        return null;
      };

      const output = createAudioOutput(factory);
      expect(output.status).toBe('off');
      expect(factoryCalled).toBe(false);

      output.setOn(true);
      expect(factoryCalled).toBe(false);
    });

    it('should not create context when sound setting is off', () => {
      const factorySpy = vi.fn(() => null);

      const output = createAudioOutput(factorySpy);
      expect(output.status).toBe('off');
      expect(factorySpy).not.toHaveBeenCalled();

      // activate() without setOn(true) should not call factory
      output.activate();
      expect(factorySpy).not.toHaveBeenCalled();
      expect(output.status).toBe('off');
    });

    it('should be waiting after restore of on', () => {
      const mockCtx: AudioContextLike = {
        currentTime: 0,
        state: 'suspended',
        resume: () => Promise.resolve(),
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output = createAudioOutput(() => mockCtx);
      output.setOn(true);
      expect(output.status).toBe('waiting');
    });

    it('should become unavailable for null factory', () => {
      const output = createAudioOutput(() => null);
      output.setOn(true);
      output.activate();
      expect(output.status).toBe('unavailable');
    });

    it('should become unavailable when constructor throws', () => {
      const output = createAudioOutput(() => {
        throw new Error('Construction failed');
      });
      output.setOn(true);
      output.activate();
      expect(output.status).toBe('unavailable');
    });

    it('should become unavailable when resume() rejects', async () => {
      const mockCtx: AudioContextLike = {
        currentTime: 0,
        state: 'suspended',
        resume: () => Promise.reject(new Error('Resume failed')),
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output = createAudioOutput(() => mockCtx);
      output.setOn(true);
      output.activate();

      // Wait for the promise to reject
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(output.status).toBe('unavailable');
    });

    it('should become running when resume() resolves', async () => {
      const mockCtx: AudioContextLike = {
        currentTime: 0,
        state: 'suspended',
        resume: () => Promise.resolve(),
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output = createAudioOutput(() => mockCtx);
      output.setOn(true);
      output.activate();
      expect(output.status).toBe('waiting');

      // Wait for the promise to resolve
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(output.status).toBe('running');
    });

    it('should be running immediately if context is already running', () => {
      const mockCtx: AudioContextLike = {
        currentTime: 0,
        state: 'running',
        resume: () => Promise.resolve(),
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output = createAudioOutput(() => mockCtx);
      output.setOn(true);
      output.activate();
      expect(output.status).toBe('running');
    });

    it('should become off when setOn(false) is called', () => {
      const mockCtx: AudioContextLike = {
        currentTime: 0,
        state: 'running',
        resume: () => Promise.resolve(),
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output = createAudioOutput(() => mockCtx);
      output.setOn(true);
      output.activate();
      expect(output.status).toBe('running');

      output.setOn(false);
      expect(output.status).toBe('off');
    });

    it('should fire onStatusChange on setOn, activate, resume resolve and reject', async () => {
      // Track all status changes
      const statusLog: AudioOutputStatus[] = [];
      const onStatusChange = (status: AudioOutputStatus) => {
        statusLog.push(status);
      };

      // Test 1: setOn(true) transitions from 'off' to 'waiting' (context doesn't exist yet)
      let resumeResolve1: (() => void) | null = null;
      const resumePromise1 = new Promise<void>((resolve) => {
        resumeResolve1 = resolve;
      });
      const mockCtx1: AudioContextLike = {
        currentTime: 0,
        state: 'suspended',
        resume: () => resumePromise1,
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output1 = createAudioOutput(() => mockCtx1, onStatusChange);
      output1.setOn(true);
      expect(statusLog).toEqual(['waiting']);

      // Test 2: setOn(false) transitions to 'off'
      output1.setOn(false);
      expect(statusLog).toEqual(['waiting', 'off']);

      // Test 3: activate() calls resume and stays in 'waiting' (no status change if already waiting)
      // But if we start fresh, activate() should trigger 'waiting' when it calls resume
      statusLog.length = 0;
      let resumeResolve2: (() => void) | null = null;
      const resumePromise2 = new Promise<void>((resolve) => {
        resumeResolve2 = resolve;
      });
      const mockCtx2: AudioContextLike = {
        currentTime: 0,
        state: 'suspended',
        resume: () => resumePromise2,
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output2 = createAudioOutput(() => mockCtx2, onStatusChange);
      output2.setOn(true);
      expect(statusLog).toEqual(['waiting']);

      // activate() creates the context and calls resume(), but status is already 'waiting'
      // so no new status change is emitted (setStatus checks if status !== newStatus)
      const beforeActivate = statusLog.length;
      output2.activate();
      // Status might not change because it's already 'waiting'
      // But let's verify that resume resolve works
      
      // Test 4: resume resolve transitions to 'running'
      resumeResolve2!();
      await resumePromise2;
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(statusLog[statusLog.length - 1]).toBe('running');

      // Test 5: resume reject transitions to 'unavailable'
      statusLog.length = 0;
      let resumeReject: ((err: Error) => void) | null = null;
      const resumePromise3 = new Promise<void>((_, reject) => {
        resumeReject = reject;
      });
      const mockCtx3: AudioContextLike = {
        currentTime: 0,
        state: 'suspended',
        resume: () => resumePromise3,
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output3 = createAudioOutput(() => mockCtx3, onStatusChange);
      output3.setOn(true);
      expect(statusLog).toEqual(['waiting']);

      output3.activate();
      
      resumeReject!(new Error('Resume failed'));
      await resumePromise3.catch(() => {}); // Suppress unhandled rejection
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(statusLog[statusLog.length - 1]).toBe('unavailable');
    });

    it('should not set running if setOn(false) is called while resume() is pending', async () => {
      let resumeResolve: (() => void) | null = null;
      const resumePromise = new Promise<void>((resolve) => {
        resumeResolve = resolve;
      });

      const statusLog: AudioOutputStatus[] = [];
      const mockCtx: AudioContextLike = {
        currentTime: 0,
        state: 'suspended',
        resume: () => resumePromise,
        createOscillator: () => ({} as any),
        createGain: () => ({} as any),
        destination: {} as any,
      };

      const output = createAudioOutput(() => mockCtx, (status) => {
        statusLog.push(status);
      });
      
      output.setOn(true);
      expect(statusLog).toEqual(['waiting']);

      output.activate();
      
      // Call setOn(false) while resume() is pending
      output.setOn(false);
      expect(statusLog).toEqual(['waiting', 'off']);
      
      // Now resolve the resume promise
      resumeResolve!();
      await resumePromise;
      await new Promise(resolve => setTimeout(resolve, 10));
      
      // Status should still be 'off', not 'running'
      expect(output.status).toBe('off');
      expect(statusLog).toEqual(['waiting', 'off']);
    });
  });

  describe('webAudioPort', () => {
    it('should record nodes, start times and ramps', () => {
      const nodes: any[] = [];
      const mockCtx: AudioContextLike = {
        currentTime: 10.0,
        state: 'running',
        resume: () => Promise.resolve(),
        createOscillator: () => {
          const osc: any = {
            type: 'sine',
            frequency: { value: 0 },
            connect: (dest: any) => { osc._dest = dest; },
            start: (time: number) => { osc._startTime = time; },
            stop: (time: number) => { osc._stopTime = time; },
          };
          nodes.push({ type: 'osc', node: osc });
          return osc;
        },
        createGain: () => {
          const gain: any = {
            gain: {
              value: 0,
              setValueAtTime: (value: number, time: number) => {
                gain._ramps = gain._ramps || [];
                gain._ramps.push({ type: 'set', value, time });
              },
              linearRampToValueAtTime: (value: number, time: number) => {
                gain._ramps = gain._ramps || [];
                gain._ramps.push({ type: 'ramp', value, time });
              },
              cancelScheduledValues: (time: number) => {
                gain._ramps = gain._ramps || [];
                gain._ramps.push({ type: 'cancel', time });
              },
            },
            connect: (dest: any) => { gain._dest = dest; },
          };
          nodes.push({ type: 'gain', node: gain });
          return gain;
        },
        destination: {} as any,
      };

      const clock: Pick<{ now(): number }, 'now'> = {
        now: () => 10000, // 10 seconds in ms
      };

      const port = webAudioPort(mockCtx, clock);

      // Schedule a tone 100ms in the future
      const handle = port.tone({
        frequencyHz: 440,
        startMs: 10100,
        durationMs: 60,
        gain: 0.15,
        channel: 'beep',
      });

      // Check that oscillator and gain nodes were created
      expect(nodes).toHaveLength(2);
      expect(nodes[0].type).toBe('osc');
      expect(nodes[1].type).toBe('gain');

      const osc = nodes[0].node;
      const gain = nodes[1].node;

      // Check frequency
      expect(osc.frequency.value).toBe(440);

      // Check start/stop times (startMs 10100 → startTime 10.1, duration 60ms → endTime 10.16)
      expect(osc._startTime).toBeCloseTo(10.1, 3);
      expect(osc._stopTime).toBeCloseTo(10.16, 3);

      // Check ramps (5ms ramp)
      expect(gain._ramps).toBeDefined();
      expect(gain._ramps.length).toBe(4);
      expect(gain._ramps[0]).toEqual({ type: 'set', value: 0, time: 10.1 });
      expect(gain._ramps[1].type).toBe('ramp');
      expect(gain._ramps[1].value).toBe(0.15);
      expect(gain._ramps[1].time).toBeCloseTo(10.105, 3);
      expect(gain._ramps[2]).toEqual({ type: 'set', value: 0.15, time: 10.155 });
      expect(gain._ramps[3].type).toBe('ramp');
      expect(gain._ramps[3].value).toBe(0);
      expect(gain._ramps[3].time).toBeCloseTo(10.16, 3);
    });

    it('should cancel unstarted tones', () => {
      const nodes: any[] = [];
      const mockCtx: AudioContextLike = {
        currentTime: 10.0,
        state: 'running',
        resume: () => Promise.resolve(),
        createOscillator: () => {
          const osc: any = {
            type: 'sine',
            frequency: { value: 0 },
            connect: () => {},
            start: (time: number) => { osc._startTime = time; },
            stop: (time: number) => {
              osc._stopTimes = osc._stopTimes || [];
              osc._stopTimes.push(time);
            },
          };
          nodes.push({ type: 'osc', node: osc });
          return osc;
        },
        createGain: () => {
          const gain: any = {
            gain: {
              value: 0,
              setValueAtTime: () => {},
              linearRampToValueAtTime: () => {},
              cancelScheduledValues: () => {},
            },
            connect: () => {},
          };
          nodes.push({ type: 'gain', node: gain });
          return gain;
        },
        destination: {} as any,
      };

      const clock: Pick<{ now(): number }, 'now'> = {
        now: () => 10000,
      };

      const port = webAudioPort(mockCtx, clock);

      // Schedule a tone in the future
      const handle = port.tone({
        frequencyHz: 440,
        startMs: 10100,
        durationMs: 60,
        gain: 0.15,
        channel: 'beep',
      });

      const osc = nodes[0].node;

      // Cancel before it starts (currentTime < startTime)
      handle.cancel();

      // Should stop at current time
      expect(osc._stopTimes).toBeDefined();
      expect(osc._stopTimes[osc._stopTimes.length - 1]).toBe(10.0);
    });

    it('should ramp down started tones', () => {
      let currentTime = 10.0;
      const nodes: any[] = [];
      const mockCtx: AudioContextLike = {
        get currentTime() { return currentTime; },
        state: 'running',
        resume: () => Promise.resolve(),
        createOscillator: () => {
          const osc: any = {
            type: 'sine',
            frequency: { value: 0 },
            connect: () => {},
            start: () => {},
            stop: (time: number) => {
              osc._stopTimes = osc._stopTimes || [];
              osc._stopTimes.push(time);
            },
          };
          nodes.push({ type: 'osc', node: osc });
          return osc;
        },
        createGain: () => {
          const gain: any = {
            gain: {
              value: 0.15,
              setValueAtTime: (value: number, time: number) => {
                gain._ramps = gain._ramps || [];
                gain._ramps.push({ type: 'set', value, time });
              },
              linearRampToValueAtTime: (value: number, time: number) => {
                gain._ramps = gain._ramps || [];
                gain._ramps.push({ type: 'ramp', value, time });
              },
              cancelScheduledValues: (time: number) => {
                gain._ramps = gain._ramps || [];
                gain._ramps.push({ type: 'cancel', time });
              },
            },
            connect: () => {},
          };
          nodes.push({ type: 'gain', node: gain });
          return gain;
        },
        destination: {} as any,
      };

      const clock: Pick<{ now(): number }, 'now'> = {
        now: () => 10000,
      };

      const port = webAudioPort(mockCtx, clock);

      // Schedule a tone
      const handle = port.tone({
        frequencyHz: 440,
        startMs: 10000,
        durationMs: 60,
        gain: 0.15,
        channel: 'beep',
      });

      const osc = nodes[0].node;
      const gain = nodes[1].node;

      // Advance time to after start
      currentTime = 10.03;

      // Cancel while playing
      handle.cancel();

      // Should cancel scheduled values and ramp down
      const lastCancel = gain._ramps.findIndex((r: any) => r.type === 'cancel');
      expect(lastCancel).toBeGreaterThanOrEqual(0);
      expect(gain._ramps[lastCancel].time).toBe(10.03);

      // Should set current value and ramp to 0
      const afterCancel = gain._ramps.slice(lastCancel + 1);
      expect(afterCancel.some((r: any) => r.type === 'set')).toBe(true);
      expect(afterCancel.some((r: any) => r.type === 'ramp' && r.value === 0)).toBe(true);

      // Should stop after ramp
      expect(osc._stopTimes).toBeDefined();
      expect(osc._stopTimes[osc._stopTimes.length - 1]).toBeCloseTo(10.035, 3);
    });
  });
});
