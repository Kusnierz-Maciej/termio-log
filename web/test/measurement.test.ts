import { describe, expect, it } from 'vitest';
import { nextMeasurement, type CountdownState } from '../src/app/measurement';

const s = 1000;

/** Feed (time s, countdown) pairs; collect the times of new measurements (s). */
function run(steps: [number, number | null][]): (number | null)[] {
  let state: CountdownState | null = null;
  const out: (number | null)[] = [];
  for (const [t, left] of steps) {
    const r = nextMeasurement(state, left, t * s);
    state = r.state;
    out.push(r.measuredAt === null ? null : r.measuredAt / s);
  }
  return out;
}

describe('measurement times from the logger countdown', () => {
  it('a 30-s countdown polled every 2 s: one new reading per restart, at the predicted time', () => {
    // At t=100 it says 5 s left (measures at 105); at 106 it restarted at 29.
    expect(run([[100, 5], [102, 3], [104, 1], [106, 29], [108, 27]])).toEqual([100, null, null, 105, null]);
  });

  it('needs no period: a 10-s countdown works the same', () => {
    expect(run([[0, 4], [2, 2], [4, 10], [6, 8], [8, 6], [10, 4], [12, 2], [14, 10]])).toEqual([0, null, 4, null, null, null, null, 14]);
  });

  it('refreshes slower than the logger still see each new reading', () => {
    // 30-s countdown, refreshed every 40 s: the countdown may go down between refreshes.
    expect(run([[0, 20], [40, 10], [80, 30]])).toEqual([0, 20, 50]);
  });

  it('a whole-second countdown does not make a reading new twice', () => {
    // The prediction shifts by up to a second between refreshes; still the same reading.
    expect(run([[0.0, 10], [1.9, 9], [3.1, 7], [9.8, 1]])).toEqual([0, null, null, null]);
  });

  it('the predicted next time holds steady through a cycle', () => {
    // Read at random moments, the whole-second countdown gives 110.0, 109.9, 110.6 ...
    let state: CountdownState | null = null;
    const next: number[] = [];
    for (const [t, left] of [[100.0, 10], [101.9, 8], [103.6, 7], [105.2, 5]] as const) {
      state = nextMeasurement(state, left, t * s).state;
      next.push(state!.nextAt / s);
    }
    expect(next).toEqual([110, 110, 110, 110]);
    // More than 1.5 s off (the clock was set): the new estimate wins.
    expect(nextMeasurement(state, 1, 106 * s).state!.nextAt / s).toBe(107);
  });

  it('refreshes just after each measurement see each one, though the countdown reads the same', () => {
    // 30-s cycle measuring at 105, 135, 165; read 0.5 s after each: 29 every time. Each is caught;
    // its time is the prediction, within the countdown's whole second of the real one.
    expect(run([[100, 5], [105.5, 29], [135.5, 29], [165.5, 29]])).toEqual([100, 105, 134.5, 164.5]);
  });

  it('a refresh just before the logger measures is not a new reading; the next one is', () => {
    // Predicted 105, but the logger measures a moment later: at 105.5 it still says 0.
    expect(run([[100, 5], [105.5, 0], [106.5, 29]])).toEqual([100, null, 105]);
  });

  it('without a countdown every refresh is a new reading, dated now', () => {
    expect(run([[0, null], [2, null]])).toEqual([0, 2]);
  });
});
