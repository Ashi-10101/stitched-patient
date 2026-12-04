/**
 * SoundToggle: the monitor sound button (design "Sound_Toggle", Requirements
 * 6.1, 6.6, 6.7, 6.9).
 * Feature: bedside-monitor
 *
 * `aria-pressed` follows the Sound_Setting (`on`), not the Audio_Output
 * status: after the sound is turned on and while the browser has not yet
 * allowed audio (`waiting`), the button is pressed and says so in its text.
 * It sets no focus style of its own, so inside the Play_View the `.sp-play`
 * focus ring applies and in the Clinician_View the browser's default one.
 */

'use client';

import { SOUND_OFF_TEXT, SOUND_ON_TEXT, SOUND_WAITING_TEXT, SOUND_UNAVAILABLE_TEXT } from '@/lib/monitorText';

export type SoundStatus = 'off' | 'waiting' | 'running' | 'unavailable';

export interface SoundToggleProps {
  on: boolean;
  status: SoundStatus;
  onToggle: () => void;
}

export function soundToggleText(status: SoundStatus): string {
  switch (status) {
    case 'running':
      return SOUND_ON_TEXT;
    case 'waiting':
      return `${SOUND_ON_TEXT}. ${SOUND_WAITING_TEXT}`;
    case 'unavailable':
      return SOUND_UNAVAILABLE_TEXT;
    case 'off':
    default:
      return SOUND_OFF_TEXT;
  }
}

export function SoundToggle({ on, status, onToggle }: SoundToggleProps) {
  const unavailable = status === 'unavailable';
  const showWaves = on && !unavailable;

  return (
    <button
      type="button"
      data-control="sound"
      onClick={onToggle}
      disabled={unavailable}
      aria-pressed={on}
      className="inline-flex items-center gap-2 rounded-lg border border-gray-500 bg-black/30 px-4 py-2 text-left text-base text-inherit hover:bg-black/50 disabled:cursor-not-allowed disabled:opacity-60"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5 shrink-0"
        aria-hidden="true"
      >
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
        {showWaves ? (
          <>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
          </>
        ) : (
          !unavailable && (
            <>
              <line x1="23" y1="9" x2="17" y2="15" />
              <line x1="17" y1="9" x2="23" y2="15" />
            </>
          )
        )}
      </svg>
      <span>{soundToggleText(status)}</span>
    </button>
  );
}
