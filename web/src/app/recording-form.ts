// The Recording page's form rules, without the page: the interval as day / hour / minute /
// second fields, the start time to offer, the shortcut start times, what counts as an edit, and
// the capacity estimate that follows the edits.

import { MaxIntervalSeconds } from '../hal/codec';
import { type LoggingConfig, MemoryFullPolicy, StartMode } from '../hal/models';
import { formatDateTime, formatDuration, formatTimeSpan, naive, naiveNow, parseNaive, toInputValue } from '../hal/time';

/** The interval's upper limit as the logger stores it. */
export { MaxIntervalSeconds };

/** The interval fields as typed: days, hours, minutes, seconds ('' for empty). */
export type IntervalParts = [string, string, string, string];

export function splitInterval(total: number): IntervalParts {
  return [Math.floor(total / 86400), Math.floor((total % 86400) / 3600), Math.floor((total % 3600) / 60), total % 60].map(String) as IntervalParts;
}

/** The interval limits to keep to: the logger's profile.interval (default: the Modbus line's). */
export interface IntervalLimits {
  minSeconds: number;
  maxSeconds: number;
  /** Whole multiples of this only; 1 when left out. */
  stepSeconds?: number;
}
const ModbusIntervalLimits: IntervalLimits = { minSeconds: 1, maxSeconds: MaxIntervalSeconds };

/** Seconds from the four fields; null when they don't make a valid interval within the limits. */
export function joinInterval(parts: readonly string[], limits: IntervalLimits = ModbusIntervalLimits): number | null {
  const [d, h, m, sec] = parts.map((p) => (String(p).trim() === '' ? 0 : Number(p)));
  if ([d, h, m, sec].some((v) => !Number.isInteger(v) || v < 0) || h > 23 || m > 59 || sec > 59) return null;
  const total = d * 86400 + h * 3600 + m * 60 + sec;
  return total > 0 && total >= limits.minSeconds && total <= limits.maxSeconds && total % (limits.stepSeconds ?? 1) === 0 ? total : null;
}

/** The start time to show: the scheduled one, or tomorrow 08:00 as a starting point. */
export function defaultAt(c: LoggingConfig, now: Date = naiveNow()): Date {
  if (c.startMode === StartMode.Scheduled && c.scheduledStart) return c.scheduledStart;
  return naive(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate() + 1, 8);
}

export type StartShortcut = { in: number } | { at: 'next-hour' | 'next-day' };

/** The start-time shortcut buttons. */
export const StartShortcuts: { label: string; shortcut: StartShortcut }[] = [
  { label: 'in 10 min', shortcut: { in: 600 } },
  { label: 'in 1 h', shortcut: { in: 3600 } },
  { label: 'next full hour', shortcut: { at: 'next-hour' } },
  { label: 'next day 00:00', shortcut: { at: 'next-day' } },
];

/** A start time from a shortcut: seconds from now (rounded up to a whole minute), or a named time. */
export function shortcutTime(s: StartShortcut, now: Date = naiveNow()): Date {
  if ('in' in s) return new Date(Math.ceil((now.getTime() + s.in * 1000) / 60000) * 60000);
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth() + 1;
  const d = now.getUTCDate();
  if (s.at === 'next-hour') return naive(y, mo, d, now.getUTCHours() + 1);
  return naive(y, mo, d + 1, 0); // the coming midnight
}

/** What the form holds. */
export interface RecordingForm {
  mode: StartMode;
  memoryFull: MemoryFullPolicy;
  interval: readonly string[];
  /** The start time as in the datetime-local field. */
  at: string;
}

export function formFromConfig(c: LoggingConfig, now?: Date): RecordingForm {
  return { mode: c.startMode, memoryFull: c.memoryFull, interval: splitInterval(c.intervalSeconds), at: toInputValue(defaultAt(c, now)) };
}

/** The form differs from the logger's settings (never while recording: the form is locked then). */
export function isFormDirty(f: RecordingForm, c: LoggingConfig | null, now?: Date): boolean {
  if (!c || c.isLogging) return false;
  return (
    f.mode !== c.startMode ||
    f.memoryFull !== c.memoryFull ||
    joinInterval(f.interval) !== c.intervalSeconds ||
    (f.mode === StartMode.Scheduled && parseNaive(f.at)?.getTime() !== defaultAt(c, now).getTime())
  );
}

/** The scheduled start in the form differs from the logger's. */
export const isStartEdited = (f: RecordingForm, c: LoggingConfig | null) =>
  !!c && parseNaive(f.at)?.getTime() !== c.scheduledStart?.getTime();

/** The capacity estimate for the form, one short line each: capacity, the start (Scheduled),
 * when memory is full (from the start, else "if started now"), and what happens then; null when
 * the interval is not valid. startsOver: the logger's overwriteStartsOver. */
export function estimateLines(f: RecordingForm, maxSamples: number, now: Date = naiveNow(), limits?: IntervalLimits, startsOver = false): string[] | null {
  const seconds = joinInterval(f.interval, limits);
  if (!seconds) return null;
  const full = seconds * maxSamples;
  const at = f.mode === StartMode.Scheduled ? parseNaive(f.at) : null;
  const fullAt = formatDateTime(new Date((at ?? now).getTime() + full * 1000), false);
  return [
    `${maxSamples.toLocaleString('en')} samples × ${formatTimeSpan(seconds)} = ${formatDuration(full)}`,
    ...(at ? [`Starts ${formatDateTime(at, false)}`] : []),
    at ? `Memory full around ${fullAt}` : `Memory full around ${fullAt}, if started now`,
    f.memoryFull !== MemoryFullPolicy.Overwrite ? 'Then recording stops' : startsOver ? 'Then it starts over from empty' : 'Then it overwrites the oldest samples',
  ];
}

/** How long until a start time, as "in 01:23" (hours and minutes, rounded up; days before:
 * "in 1 d 02:30"), or "in the past"; null without a time. */
export function startsIn(at: Date | null, now: Date = naiveNow()): string | null {
  if (!at) return null;
  if (at <= now) return 'in the past';
  const minutes = Math.ceil((at.getTime() - now.getTime()) / 60000);
  const d = Math.floor(minutes / 1440);
  const hm = `${String(Math.floor((minutes % 1440) / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return d > 0 ? `in ${d} d ${hm}` : `in ${hm}`;
}
