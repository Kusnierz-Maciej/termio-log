// The Live page's rules, without the page: the lowest and highest readings seen, the readings
// handed to the Data page, and the alarm threshold form (one decimal, two on a logger with hundredths, steps of 0.1 within the
// logger's limits, what counts as an edit, what Apply writes).

import type { DeviceInfo, Sample, Thresholds } from '../hal/models';
import { type DeviceProfile, ThresholdLimits, type ValueRange } from '../hal/models';
import { threshold } from '../format';
import type { LoadedSamples } from '../composables/shell';

/** Readings kept for the chart (Dynamic can show them all): 6 hours at one per second. */
export const MaxPoints = 6 * 3600;

/** A chart point: time (ms, naive) and value. */
export interface Point {
  x: number;
  y: number;
}

/** The lowest and highest value seen; both null before the first. */
export interface Seen {
  min: number | null;
  max: number | null;
}

export const seenNothing = (): Seen => ({ min: null, max: null });
export const seenWith = (s: Seen, v: number): Seen => ({ min: Math.min(s.min ?? v, v), max: Math.max(s.max ?? v, v) });

/**
 * The readings as samples for the Data page, to trim, add notes and save as CSV. Readings are not
 * evenly spaced: the CSV's Interval is the average step. Null when there are none.
 */
export function liveSamples(temps: readonly Point[], hums: readonly Point[], info: DeviceInfo | null, hasHumidity: boolean, temperatureDecimals = 1): LoadedSamples | null {
  if (temps.length === 0) return null;
  const samples: Sample[] = temps.map((p, i) => ({
    recording: 1,
    index: i + 1,
    timestamp: new Date(p.x),
    temperature: p.y,
    humidity: hasHumidity ? (hums[i]?.y ?? null) : null,
  }));
  const step = temps.length > 1 ? Math.round((temps[temps.length - 1].x - temps[0].x) / 1000 / (temps.length - 1)) : 0;
  return {
    samples,
    meta: {
      loggerName: info?.name ?? '',
      serialNumber: info?.serialNumber ?? '',
      firmwareVersion: info?.firmwareVersion ?? 0,
      ...(info?.firmwareText ? { firmwareText: info.firmwareText } : {}),
      start: samples[0].timestamp,
      intervalSeconds: step,
      hasHumidity,
      temperatureDecimals,
    },
    thresholds: null, // the Data page shows no thresholds (only the current ones are known)
    source: 'live',
    notes: new Map(),
  };
}

/** A threshold as shown: one decimal, two when it has them; '' for none. */
export const fmtThreshold = (v: number | null) => (v === null ? '' : threshold(v));

/** The four threshold fields, as typed: temperature min, max, humidity min, max. */
export type ThresholdFields = [string, string, string, string];

export const thresholdFields = (t: Thresholds): ThresholdFields => [fmtThreshold(t.tempMin), fmtThreshold(t.tempMax), fmtThreshold(t.humMin), fmtThreshold(t.humMax)];

/**
 * The logger's limits per field, from its profile (temperature min, max, humidity min, max); before
 * a profile is known, the Modbus line's.
 */
export function fieldLimits(profile: DeviceProfile | null): [ValueRange, ValueRange, ValueRange, ValueRange] {
  const temp = profile?.thresholds.temperature ?? { min: ThresholdLimits.TempMin, max: ThresholdLimits.TempMax };
  const hum = profile?.thresholds.humidity ?? { min: ThresholdLimits.HumMin, max: ThresholdLimits.HumMax };
  return [temp, temp, hum, hum];
}

/** A typed threshold as a number: a decimal comma counts as a point (-0,5 = -0.5); NaN if not a number. */
export const fieldNumber = (text: string) => Number(text.trim().replace(',', '.'));

/** A typed number to the logger's decimals (one: -1 → -1.0, 0,25 → 0.3); anything else as it is. */
export function tidyField(text: string, decimals = 1): string {
  const f = 10 ** decimals;
  return text.trim() !== '' && !Number.isNaN(fieldNumber(text)) ? fmtThreshold(Math.round(fieldNumber(text) * f) / f) : text;
}

/** − and +: 0.1 down or up (empty counts as 0), within the limits; unchanged when not a number. */
export function stepField(text: string, direction: -1 | 1, limits: { min: number; max: number }, decimals = 1): string {
  const f = 10 ** decimals;
  const v = text.trim() === '' ? 0 : fieldNumber(text);
  if (Number.isNaN(v)) return text;
  return fmtThreshold(Math.min(limits.max, Math.max(limits.min, Math.round(v * f + (direction * f) / 10) / f)));
}

/** The fields differ from the logger's thresholds (humidity only on humidity models). */
export function thresholdsDirty(f: ThresholdFields, t: Thresholds | null, hasHumidity: boolean): boolean {
  if (!t) return false;
  const [a, b, c, d] = thresholdFields(t);
  return f[0] !== a || f[1] !== b || (hasHumidity && (f[2] !== c || f[3] !== d));
}

/** What Apply writes; RangeError for a missing temperature threshold or a non-number. */
export function thresholdsToWrite(f: ThresholdFields, current: Thresholds, hasHumidity: boolean): Thresholds {
  const values = f.map((v) => (v.trim() === '' ? null : fieldNumber(v)));
  if (values[0] === null || values[1] === null) throw new RangeError('Give both temperature thresholds.');
  if (values.some((v) => v !== null && Number.isNaN(v))) throw new RangeError('The thresholds must be numbers.');
  return {
    tempMin: values[0],
    tempMax: values[1],
    humMin: hasHumidity ? values[2] : current.humMin,
    humMax: hasHumidity ? values[3] : current.humMax,
  };
}
