/**
 * Sound setting storage for bedside monitor audio.
 * Feature: bedside-monitor
 * Requirements 6.2, 6.3
 */

export type SoundSetting = 'on' | 'off';

/**
 * Storage key for the sound setting of a session.
 */
export function soundKey(sessionId: string): string {
  return `stitched-patient:sound:${sessionId}`;
}

/**
 * Read the sound setting from sessionStorage.
 * Missing, unreadable or unknown values read as 'off'.
 * Requirements 6.2, 6.3
 */
export function readSoundSetting(storage: Storage, sessionId: string): SoundSetting {
  try {
    const key = soundKey(sessionId);
    const value = storage.getItem(key);
    if (value === 'on') return 'on';
    return 'off';
  } catch {
    return 'off';
  }
}

/**
 * Write the sound setting to sessionStorage.
 * Writes that throw are skipped silently.
 * Requirement 6.3
 */
export function writeSoundSetting(storage: Storage, sessionId: string, setting: SoundSetting): void {
  try {
    const key = soundKey(sessionId);
    storage.setItem(key, setting);
  } catch {
    // Skip silently
  }
}
