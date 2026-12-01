/**
 * Tests for monitor UI text constants (bedside-monitor spec).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as MonitorText from './monitorText';

const SIDE_WORDS = ['left', 'right', 'bilateral'];
const DIAGNOSIS_TERMS = ['pneumothorax', 'tension', 'hemothorax', 'asthma', 'copd'];

describe('monitorText', () => {
  describe('WAVEFORM_NOTE_TEXT', () => {
    it('should contain no digits', () => {
      expect(MonitorText.WAVEFORM_NOTE_TEXT).not.toMatch(/\d/);
    });

    it('should contain no side words (case-insensitive)', () => {
      const lowerText = MonitorText.WAVEFORM_NOTE_TEXT.toLowerCase();
      for (const word of SIDE_WORDS) {
        expect(lowerText).not.toContain(word);
      }
    });

    it('should contain no diagnosis terms (case-insensitive)', () => {
      const lowerText = MonitorText.WAVEFORM_NOTE_TEXT.toLowerCase();
      for (const term of DIAGNOSIS_TERMS) {
        expect(lowerText).not.toContain(term);
      }
    });
  });

  describe('TODO(author) markers', () => {
    it('should have TODO(author) comment for every exported constant', () => {
      const sourceFile = join(__dirname, 'monitorText.ts');
      const source = readFileSync(sourceFile, 'utf-8');
      
      const exportedConstants = Object.keys(MonitorText).filter(key => 
        key !== 'default' && typeof (MonitorText as any)[key] !== 'function'
      );
      
      for (const constant of exportedConstants) {
        // Look for the constant declaration with a TODO(author) comment before it
        const pattern = new RegExp(`// TODO\\(author\\):.*\\n.*export const ${constant}`, 's');
        expect(source, `${constant} should have a TODO(author) comment`).toMatch(pattern);
      }
    });
  });
});
