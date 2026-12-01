/**
 * Tests for sound setting storage.
 * Feature: bedside-monitor
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { PBT_PARAMS } from '@/test/pbt';
import { soundKey, readSoundSetting, writeSoundSetting, type SoundSetting } from './soundSetting';

// Feature: bedside-monitor, Property 9: Sound_Setting storage round trip
// Validates: Requirements 6.2, 6.3
describe('soundSetting property tests', () => {
  it('Property 9: Sound_Setting storage round trip', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 20 }),
        fc.constantFrom<SoundSetting>('on', 'off'),
        (sessionId, setting) => {
          const storage = new Map<string, string>();
          const mockStorage: Storage = {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => { storage.set(key, value); },
            removeItem: (key: string) => { storage.delete(key); },
            clear: () => { storage.clear(); },
            get length() { return storage.size; },
            key: (index: number) => Array.from(storage.keys())[index] ?? null,
          };

          writeSoundSetting(mockStorage, sessionId, setting);
          const read = readSoundSetting(mockStorage, sessionId);
          expect(read).toBe(setting);
        }
      ),
      PBT_PARAMS
    );
  });
});

// Unit tests
describe('soundSetting unit tests', () => {
  describe('readSoundSetting', () => {
    it('should default to off when missing', () => {
      const storage = new Map<string, string>();
      const mockStorage: Storage = {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
        removeItem: (key: string) => { storage.delete(key); },
        clear: () => { storage.clear(); },
        get length() { return storage.size; },
        key: (index: number) => Array.from(storage.keys())[index] ?? null,
      };

      const result = readSoundSetting(mockStorage, 'test-session');
      expect(result).toBe('off');
    });

    it('should read on correctly', () => {
      const storage = new Map<string, string>();
      storage.set('stitched-patient:sound:test-session', 'on');
      const mockStorage: Storage = {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
        removeItem: (key: string) => { storage.delete(key); },
        clear: () => { storage.clear(); },
        get length() { return storage.size; },
        key: (index: number) => Array.from(storage.keys())[index] ?? null,
      };

      const result = readSoundSetting(mockStorage, 'test-session');
      expect(result).toBe('on');
    });

    it('should read unknown values as off', () => {
      const storage = new Map<string, string>();
      storage.set('stitched-patient:sound:test-session', 'unknown');
      const mockStorage: Storage = {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
        removeItem: (key: string) => { storage.delete(key); },
        clear: () => { storage.clear(); },
        get length() { return storage.size; },
        key: (index: number) => Array.from(storage.keys())[index] ?? null,
      };

      const result = readSoundSetting(mockStorage, 'test-session');
      expect(result).toBe('off');
    });

    it('should return off when storage throws', () => {
      const mockStorage: Storage = {
        getItem: () => { throw new Error('Storage error'); },
        setItem: () => {},
        removeItem: () => {},
        clear: () => {},
        get length() { return 0; },
        key: () => null,
      };

      const result = readSoundSetting(mockStorage, 'test-session');
      expect(result).toBe('off');
    });
  });

  describe('writeSoundSetting', () => {
    it('should write on correctly', () => {
      const storage = new Map<string, string>();
      const mockStorage: Storage = {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
        removeItem: (key: string) => { storage.delete(key); },
        clear: () => { storage.clear(); },
        get length() { return storage.size; },
        key: (index: number) => Array.from(storage.keys())[index] ?? null,
      };

      writeSoundSetting(mockStorage, 'test-session', 'on');
      expect(storage.get('stitched-patient:sound:test-session')).toBe('on');
    });

    it('should skip silently when storage throws', () => {
      const mockStorage: Storage = {
        getItem: () => null,
        setItem: () => { throw new Error('Storage error'); },
        removeItem: () => {},
        clear: () => {},
        get length() { return 0; },
        key: () => null,
      };

      // Should not throw
      expect(() => writeSoundSetting(mockStorage, 'test-session', 'on')).not.toThrow();
    });
  });

  describe('soundKey', () => {
    it('should construct the correct key', () => {
      const key = soundKey('my-session-123');
      expect(key).toBe('stitched-patient:sound:my-session-123');
    });
  });
});
