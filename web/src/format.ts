// Formatting shared by the pages: values with units, colours (Bootstrap text tones) by threshold,
// and short texts. Pure functions, no DOM.

import { type LiveReading, type Thresholds, StartMode, humWentAboveMax, humWentBelowMin, wentAboveMax, wentBelowMin } from './hal/models';

export type Tone = 'success' | 'danger' | 'warning' | 'primary' | 'secondary' | null;

export const temp = (v: number) => `${v.toFixed(1)} °C`;
export const hum = (v: number) => `${v.toFixed(1)} %RH`;
export const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

/** Red above the upper alarm, blue below the lower, green in range. */
export function tempTone(v: number, t: Thresholds | null): Tone {
  if (!t) return null;
  return v > t.tempMax ? 'danger' : v < t.tempMin ? 'primary' : 'success';
}

/** Humidity against its alarm thresholds, coloured like temperature; none without them. */
export function humTone(v: number, t: Thresholds | null): Tone {
  if (!t || t.humMin === null || t.humMax === null) return null;
  return v > t.humMax ? 'danger' : v < t.humMin ? 'primary' : 'success';
}

export const batteryTone = (p: number): Tone => (p < 20 ? 'danger' : p < 50 ? 'warning' : 'success');

const arrowsText = (up: boolean, down: boolean) =>
  up && down ? '↑ above max and ↓ below min' : up ? '↑ above max' : down ? '↓ below min' : '';

/** The latched arrows in words; names the quantity only when a humidity arrow is latched. */
export function alarmsText(r: LiveReading): string {
  const temp = arrowsText(wentAboveMax(r), wentBelowMin(r));
  const hum = arrowsText(humWentAboveMax(r), humWentBelowMin(r));
  if (!hum) return temp ? `${temp} (latched)` : 'none';
  return temp ? `temperature ${temp}, humidity ${hum} (latched)` : `humidity ${hum} (latched)`;
}

export const hasAlarm = (r: LiveReading) => wentAboveMax(r) || wentBelowMin(r) || humWentAboveMax(r) || humWentBelowMin(r);

export function modeText(m: StartMode): string {
  return m === StartMode.Button ? 'Button on the logger' : m === StartMode.FromComputer ? 'From computer' : 'Scheduled';
}

/** yyyyMMdd-HHmm of this computer's clock, for file names. */
export function fileStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** The Bootstrap text-colour class of a tone ('' for none). */
export const toneClass = (tone: Tone): string =>
  tone === null ? '' : tone === 'secondary' ? 'text-body-secondary' : `text-${tone}`;
