// When did the logger measure? It measures only now and then (every 30 s on the tested unit, or
// while recording every 15 s or at each saved sample) and counts the seconds down to the next time
// (regs 35-37).
// From that countdown alone, refresh by refresh, this tells whether a reading is new and when it
// was taken. No period is assumed.

export interface CountdownState {
  /** When the logger measures next (ms), from the last countdown. */
  nextAt: number;
  /** The countdown at the last refresh (seconds). */
  left: number;
}

/**
 * One refresh: `left` = the countdown now (null when it cannot be read), `now` in ms. Returns
 * the new state and when the reading now shown was measured, or null if it is the same reading
 * as at the last refresh. The countdown starting again means the logger has measured, at the time
 * the last countdown pointed to: it went up, or it is well above what was left of that time (a
 * refresh just after each measurement reads the same countdown every time); so does a refresh
 * after that time (with 1.5 s slack, the countdown being in whole seconds), for refreshes slower
 * than the logger. The first refresh, or one without a countdown, takes the reading as new and
 * dates it now.
 *
 * The predicted next time is kept through a cycle: a whole-second countdown read at random
 * moments would move it by up to a second at every refresh. A new estimate replaces it only after
 * a measurement, or when it is more than 1.5 s off (e.g. the logger's clock was set).
 */
/** How far apart two whole-second readings of the same countdown can be (ms). */
const Slack = 1500;

export function nextMeasurement(
  prev: CountdownState | null,
  left: number | null,
  now: number,
): { state: CountdownState | null; measuredAt: number | null } {
  if (left === null) return { state: null, measuredAt: now };
  const estimate = now + left * 1000;
  if (prev === null) return { state: { nextAt: estimate, left }, measuredAt: now };
  const measured = left > prev.left || left * 1000 > prev.nextAt - now + Slack || now > prev.nextAt + Slack;
  const keep = !measured && Math.abs(estimate - prev.nextAt) <= Slack;
  return { state: { nextAt: keep ? prev.nextAt : estimate, left }, measuredAt: measured ? prev.nextAt : null };
}
