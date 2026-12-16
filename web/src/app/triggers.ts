// Start and stop triggers (the triggers feature, XML line), without the pages: the Recording
// page's triggers editor (what the form holds, what counts as an edit, the setting to write and
// its checks) and the Overview's start and stop lines.

import type { TriggerSetting } from '../hal/models';
import { formatDateTime, naive, naiveNow, parseNaive, toInputValue } from '../hal/time';

/** What the triggers editor holds; the times as in the datetime-local fields. */
export interface TriggerForm {
  start: { button: boolean; clock: boolean; powerOn: boolean };
  stop: { button: boolean; clock: boolean };
  startAt: string;
  stopAt: string;
}

/** A time to offer when the logger has none: tomorrow 08:00 to start, 17:00 to stop. */
function offered(hour: number, now: Date): Date {
  return naive(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate() + 1, hour);
}

export function triggerFormFrom(s: TriggerSetting, now: Date = naiveNow()): TriggerForm {
  return {
    start: { ...s.start },
    stop: { ...s.stop },
    startAt: toInputValue(s.startTime ?? offered(8, now)),
    stopAt: toInputValue(s.stopTime ?? offered(17, now)),
  };
}

/**
 * The setting the form stands for. A time is taken from the form only with its clock trigger on;
 * otherwise the logger's stays (it does nothing without its trigger). A clock trigger with no
 * valid time gives a null time (refused by checkTriggers).
 */
export function triggerSettingFrom(f: TriggerForm, loaded: TriggerSetting): TriggerSetting {
  return {
    start: { ...f.start },
    stop: { ...f.stop },
    startTime: f.start.clock ? parseNaive(f.startAt) : loaded.startTime,
    stopTime: f.stop.clock ? parseNaive(f.stopAt) : loaded.stopTime,
  };
}

const same = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/** The form differs from the logger's triggers. */
export function isTriggerFormDirty(f: TriggerForm, loaded: TriggerSetting | null): boolean {
  if (!loaded) return false;
  const s = triggerSettingFrom(f, loaded);
  return (
    s.start.button !== loaded.start.button ||
    s.start.clock !== loaded.start.clock ||
    s.start.powerOn !== loaded.start.powerOn ||
    s.stop.button !== loaded.stop.button ||
    s.stop.clock !== loaded.stop.clock ||
    !same(s.startTime, loaded.startTime) ||
    !same(s.stopTime, loaded.stopTime)
  );
}

/**
 * Refuses (RangeError) what the logger would not act on: a clock trigger without its time, a
 * changed clock time not in the future, a clock stop not after the clock start. A clock time
 * left as the logger has it is not checked again (it may have passed already).
 */
export function checkTriggers(s: TriggerSetting, loaded: TriggerSetting, now: Date = naiveNow()) {
  if (s.start.clock && !s.startTime) throw new RangeError('Choose the start date and time.');
  if (s.stop.clock && !s.stopTime) throw new RangeError('Choose the stop date and time.');
  const changed = (on: boolean, t: Date | null, was: Date | null, wasOn: boolean) => on && t !== null && (!wasOn || !same(t, was));
  if (changed(s.start.clock, s.startTime, loaded.startTime, loaded.start.clock) && s.startTime! <= now)
    throw new RangeError('Choose a start time in the future.');
  if (changed(s.stop.clock, s.stopTime, loaded.stopTime, loaded.stop.clock) && s.stopTime! <= now)
    throw new RangeError('Choose a stop time in the future.');
  if (s.start.clock && s.stop.clock && s.stopTime! <= s.startTime!) throw new RangeError('Choose a stop time after the start time.');
}

/** "at 2026-12-17 08:00:00", with "(in the past)" once passed. */
const clockText = (t: Date | null, now: Date) => (t ? `clock at ${formatDateTime(t)}${t <= now ? ' (in the past)' : ''}` : 'clock (no time set)');

const sentence = (parts: string[]) => parts.join(', ').replace(/^./, (c) => c.toUpperCase());

/** How a recording starts, for the Overview: the triggers that are on, besides the computer. */
export function startText(s: TriggerSetting, now: Date = naiveNow()): string {
  const parts = [
    ...(s.start.button ? ['button'] : []),
    ...(s.start.clock ? [clockText(s.startTime, now)] : []),
    ...(s.start.powerOn ? ['power-on'] : []),
  ];
  return parts.length ? sentence(parts) : 'From computer only';
}

/** How a recording stops, for the Overview: the triggers that are on, besides the computer and a full memory. */
export function stopText(s: TriggerSetting, now: Date = naiveNow()): string {
  const parts = [...(s.stop.button ? ['button'] : []), ...(s.stop.clock ? [clockText(s.stopTime, now)] : [])];
  return parts.length ? sentence(parts) : 'From computer only';
}
