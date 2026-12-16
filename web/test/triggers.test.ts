// The triggers editor's rules (app/triggers.ts): what the form holds, what counts as an edit, the
// setting written and its checks, and the Overview's start and stop lines.
import { describe, expect, it } from 'vitest';
import { checkTriggers, isTriggerFormDirty, startText, stopText, triggerFormFrom, triggerSettingFrom } from '../src/app/triggers';
import type { TriggerSetting } from '../src/hal/models';
import { naive } from '../src/hal/time';

const now = naive(2026, 12, 16, 15, 0);
const buttonOnly: TriggerSetting = {
  start: { button: true, clock: false, powerOn: false },
  stop: { button: false, clock: false },
  startTime: null,
  stopTime: null,
};

describe('triggers form', () => {
  it('offers tomorrow 08:00 and 17:00 when the logger has no times, and is not an edit then', () => {
    const f = triggerFormFrom(buttonOnly, now);
    expect(f.startAt).toBe('2026-12-17T08:00:00');
    expect(f.stopAt).toBe('2026-12-17T17:00:00');
    expect(isTriggerFormDirty(f, buttonOnly)).toBe(false);
  });

  it('takes a time only with its clock trigger on; otherwise keeps the logger’s', () => {
    const loaded = { ...buttonOnly, startTime: naive(2026, 12, 20, 6) };
    const f = triggerFormFrom(loaded, now);
    f.startAt = '2026-12-21T06:00:00';
    expect(isTriggerFormDirty(f, loaded)).toBe(false); // the clock trigger is off: the time is not written
    f.start.clock = true;
    expect(isTriggerFormDirty(f, loaded)).toBe(true);
    expect(triggerSettingFrom(f, loaded).startTime).toEqual(naive(2026, 12, 21, 6));
    expect(triggerSettingFrom(f, loaded).stopTime).toBeNull();
  });

  it('a ticked or unticked trigger is an edit', () => {
    const f = triggerFormFrom(buttonOnly, now);
    f.stop.button = true;
    expect(isTriggerFormDirty(f, buttonOnly)).toBe(true);
    expect(isTriggerFormDirty(triggerFormFrom(buttonOnly, now), null)).toBe(false);
  });
});

describe('checkTriggers', () => {
  const clockStart = (t: Date | null): TriggerSetting => ({ ...buttonOnly, start: { button: false, clock: true, powerOn: false }, startTime: t });

  it('a clock trigger needs its time', () => {
    expect(() => checkTriggers(clockStart(null), buttonOnly, now)).toThrow('Choose the start date and time.');
    expect(() => checkTriggers({ ...buttonOnly, stop: { button: false, clock: true } }, buttonOnly, now)).toThrow('Choose the stop date and time.');
  });

  it('a new clock time must be in the future; one left as the logger has it is not checked again', () => {
    const past = naive(2026, 12, 16, 14);
    expect(() => checkTriggers(clockStart(past), buttonOnly, now)).toThrow('Choose a start time in the future.');
    expect(() => checkTriggers(clockStart(past), clockStart(past), now)).not.toThrow();
    expect(() => checkTriggers(clockStart(naive(2026, 12, 16, 16)), buttonOnly, now)).not.toThrow();
  });

  it('a clock stop comes after a clock start', () => {
    const s: TriggerSetting = {
      start: { button: false, clock: true, powerOn: false },
      stop: { button: false, clock: true },
      startTime: naive(2026, 12, 17, 8),
      stopTime: naive(2026, 12, 17, 7),
    };
    expect(() => checkTriggers(s, buttonOnly, now)).toThrow('Choose a stop time after the start time.');
    expect(() => checkTriggers({ ...s, stopTime: naive(2026, 12, 17, 17) }, buttonOnly, now)).not.toThrow();
  });
});

describe('start and stop lines', () => {
  it('list the triggers that are on, with the clock times', () => {
    const s: TriggerSetting = {
      start: { button: true, clock: true, powerOn: true },
      stop: { button: true, clock: true },
      startTime: naive(2026, 12, 17, 8),
      stopTime: naive(2026, 12, 16, 12),
    };
    expect(startText(s, now)).toBe('Button, clock at 2026-12-17 08:00:00, power-on');
    expect(stopText(s, now)).toBe('Button, clock at 2026-12-16 12:00:00 (in the past)');
  });

  it('with none on, only the computer starts and stops', () => {
    const none: TriggerSetting = { ...buttonOnly, start: { button: false, clock: false, powerOn: false } };
    expect(startText(none, now)).toBe('From computer only');
    expect(stopText(none, now)).toBe('From computer only');
  });
});
