// Pacific calendar days, which Puzzle Numbers count: the scoring API, the
// curation build and the publish commands all read dates through here.

import { present } from './index.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A YYYY-MM-DD date that exists, as a count of days since 1970-01-01; undefined if it is not one. */
export function dayOf(date: unknown): number | undefined {
  const match = typeof date === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  if (!match) return undefined;
  const [, year, month, day] = match.map(Number);
  const time = Date.UTC(year, month - 1, day);
  const parsed = new Date(time);
  // Date rolls 02-30 over to 03-02, so a date that does not exist fails the round trip.
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return undefined;
  }
  return time / DAY_MS;
}

const pacificDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The Pacific date at an instant, YYYY-MM-DD: the day turns over at midnight Pacific. */
export function pacificDateAt(now: Date): string {
  const parts = pacificDate.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    present(
      parts.find((p) => p.type === type),
      `the ${type}`,
    ).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * The active Puzzle Number at `now`: 1 on the Launch Date (a YYYY-MM-DD
 * Pacific date), turning over at midnight Pacific whatever the DST offset.
 */
export function puzzleNumberAt(now: Date, launchDate: string): number {
  const launchDay = present(dayOf(launchDate), `Launch Date ${launchDate} as a date`);
  return present(dayOf(pacificDateAt(now)), 'the Pacific date') - launchDay + 1;
}
