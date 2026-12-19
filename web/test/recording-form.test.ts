// The Recording page's form rules: interval fields, start times, what counts as an edit, and
// the estimate.
import { describe, expect, it } from 'vitest';
import {
  defaultAt,
  estimateLines,
  formFromConfig,
  isFormDirty,
  joinInterval,
  MaxIntervalSeconds,
  type RecordingForm,
  shortcutTime,
  splitInterval,
  startsIn,
} from '../src/app/recording-form';
import { type LoggingConfig, MemoryFullPolicy, StartMode } from '../src/hal/models';
import { naive } from '../src/hal/time';

const now = naive(2026, 12, 8, 21, 37, 20);
const config = (o: Partial<LoggingConfig> = {}): LoggingConfig => ({
  startMode: StartMode.Button,
  scheduledStart: null,
  intervalSeconds: 60,
  memoryFull: MemoryFullPolicy.Stop,
  isLogging: false,
  ...o,
});

describe('interval fields', () => {
  it('split and join round-trip', () => {
    for (const s of [1, 59, 60, 3599, 3600, 86399, 86400, 90061, MaxIntervalSeconds]) expect(joinInterval(splitInterval(s))).toBe(s);
    expect(splitInterval(90061)).toEqual(['1', '1', '1', '1']);
  });

  it('empty fields count as 0; out-of-range or fractional fields, zero or too long are invalid', () => {
    expect(joinInterval(['', '', '5', ''])).toBe(300);
    expect(joinInterval(['0', '24', '0', '0'])).toBeNull();
    expect(joinInterval(['0', '0', '60', '0'])).toBeNull();
    expect(joinInterval(['0', '0', '1.5', '0'])).toBeNull();
    expect(joinInterval(['0', '0', '-1', '0'])).toBeNull();
    expect(joinInterval(['0', '0', '0', '0'])).toBeNull();
    expect(joinInterval(['195', '0', '0', '0'])).toBeNull(); // over 2^24 − 1 s
  });
});

describe('start times', () => {
  it('the scheduled start, else tomorrow 08:00', () => {
    const at = naive(2027, 1, 2, 3, 4, 5);
    expect(defaultAt(config({ startMode: StartMode.Scheduled, scheduledStart: at }), now)).toEqual(at);
    expect(defaultAt(config(), now)).toEqual(naive(2026, 12, 9, 8));
  });

  it('shortcuts: whole minutes from now, the next full hour, the coming midnight', () => {
    expect(shortcutTime({ in: 600 }, now)).toEqual(naive(2026, 12, 8, 21, 48));
    expect(shortcutTime({ in: 3600 }, now)).toEqual(naive(2026, 12, 8, 22, 38));
    expect(shortcutTime({ at: 'next-hour' }, now)).toEqual(naive(2026, 12, 8, 22));
    expect(shortcutTime({ at: 'next-day' }, now)).toEqual(naive(2026, 12, 9, 0));
    expect(shortcutTime({ at: 'next-day' }, naive(2026, 12, 31, 23, 59))).toEqual(naive(2027, 1, 1, 0));
  });
});

describe('edits', () => {
  it('the form from the settings is not an edit; each changed field is', () => {
    const c = config();
    const f = formFromConfig(c, now);
    expect(isFormDirty(f, c, now)).toBe(false);
    expect(isFormDirty({ ...f, mode: StartMode.FromComputer }, c, now)).toBe(true);
    expect(isFormDirty({ ...f, memoryFull: MemoryFullPolicy.Overwrite }, c, now)).toBe(true);
    expect(isFormDirty({ ...f, interval: ['0', '0', '2', '0'] }, c, now)).toBe(true);
  });

  it('the start time counts only for Scheduled; nothing counts while recording', () => {
    const c = config();
    const f = formFromConfig(c, now);
    expect(isFormDirty({ ...f, at: '2030-01-01T00:00:00' }, c, now)).toBe(false);
    const s = config({ startMode: StartMode.Scheduled, scheduledStart: naive(2027, 1, 1) });
    expect(isFormDirty({ ...formFromConfig(s, now), at: '2030-01-01T00:00:00' }, s, now)).toBe(true);
    const rec = config({ isLogging: true });
    expect(isFormDirty({ ...formFromConfig(rec, now), mode: StartMode.Scheduled }, rec, now)).toBe(false);
  });
});

describe('time to the start', () => {
  it('hours and minutes, rounded up; days before that; "in the past" when not in the future', () => {
    expect(startsIn(naive(2026, 12, 8, 23, 0, 0), now)).toBe('in 01:23'); // 1 h 22 min 40 s
    expect(startsIn(naive(2026, 12, 8, 21, 38), now)).toBe('in 00:01');
    expect(startsIn(naive(2026, 12, 10, 0, 0), now)).toBe('in 1 d 02:23');
    expect(startsIn(now, now)).toBe('in the past');
    expect(startsIn(naive(2026, 12, 5, 1), now)).toBe('in the past');
    expect(startsIn(null, now)).toBeNull();
  });
});

describe('estimate', () => {
  const f = (o: Partial<RecordingForm>): RecordingForm => ({ ...formFromConfig(config(), now), ...o });

  it('one line each: capacity, the start (Scheduled), when memory is full, what happens then', () => {
    expect(estimateLines(f({}), 16000, now)).toEqual([
      '16,000 samples × 00:01:00 = 11 d 2 h',
      'Memory full around 2026-12-20 00:17, if started now',
      'Then recording stops',
    ]);
    expect(estimateLines(f({ memoryFull: MemoryFullPolicy.Overwrite }), 16000, now)?.at(-1)).toBe('Then it overwrites the oldest samples');
    expect(estimateLines(f({ memoryFull: MemoryFullPolicy.Overwrite }), 16000, now, undefined, true)?.at(-1)).toBe('Then it starts over from empty');
    expect(estimateLines(f({ mode: StartMode.Scheduled, at: '2026-12-10T08:00:00' }), 16000, now)).toEqual([
      '16,000 samples × 00:01:00 = 11 d 2 h',
      'Starts 2026-12-10 08:00',
      'Memory full around 2026-12-21 10:40',
      'Then recording stops',
    ]);
  });

  it('none for an invalid interval', () => {
    expect(estimateLines(f({ interval: ['0', '0', '0', '0'] }), 16000)).toBeNull();
  });
});
