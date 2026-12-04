/**
 * WaveformNote: note text under the waveform display.
 * Feature: bedside-monitor
 */

import { WAVEFORM_NOTE_TEXT } from '@/lib/monitorText';

export function WaveformNote() {
  return (
    <p data-part="waveform-note" className="text-base text-gray-400">
      {WAVEFORM_NOTE_TEXT}
    </p>
  );
}
