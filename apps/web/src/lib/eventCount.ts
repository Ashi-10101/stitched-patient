/**
 * Event count text helper (bedside-monitor spec, Requirement 12.7).
 */

/**
 * Returns "1 event" for 1 and "<n> events" for every other whole number n.
 */
export function eventCountText(n: number): string {
  return n === 1 ? '1 event' : `${n} events`;
}
