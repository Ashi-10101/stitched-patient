/**
 * Monitor theme and color constants (bedside-monitor spec).
 */

export const MONITOR_BG = '#030712';

export const TRACE_COLOURS = {
  ecg: '#4ade80',
  pleth: '#22d3ee',
  capno: '#e5e7eb',
  readout: '#c4b5fd'
} as const;

/**
 * WCAG relative luminance for contrast ratio calculation.
 */
function relativeLuminance(hex: string): number {
  const rgb = parseInt(hex.slice(1), 16);
  const r = ((rgb >> 16) & 0xff) / 255;
  const g = ((rgb >> 8) & 0xff) / 255;
  const b = (rgb & 0xff) / 255;

  const [rs, gs, bs] = [r, g, b].map(c =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  );

  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

/**
 * WCAG contrast ratio between two colors (foreground and background).
 */
export function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
