// Formatting shared by the pages: values with units, colours (Bootstrap text tones) by threshold,
// and short texts. Pure functions, no DOM.

import { type AlarmState, type DeviceProfile, type Thresholds, StartMode } from './hal/models';

export type Tone = 'success' | 'danger' | 'warning' | 'primary' | 'secondary' | null;

/** The decimals a temperature is shown and saved with: 1, or 2 on a logger that gives hundredths (Termio-2). */
export const temperatureDecimals = (profile: DeviceProfile | null) =>
  profile ? Math.min(3, Math.max(1, Math.round(-Math.log10(profile.resolution.temperature)))) : 1;
export const temp = (v: number, decimals = 1) => `${v.toFixed(decimals)} °C`;
/** An alarm threshold: one decimal, or two when it has them (4.0, 4.25). */
export const threshold = (v: number) => v.toFixed(2).replace(/0$/, '');
export const hum = (v: number) => `${v.toFixed(1)} %RH`;
export const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

/** The stored count: "3 samples", or "up to 126 samples" on a logger that counts whole records (profile.samplesPerRecord). */
export const storedText = (n: number, profile: DeviceProfile | null) =>
  `${n > 0 && (profile?.samplesPerRecord ?? 1) > 1 ? 'up to ' : ''}${plural(n, 'sample')}`;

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
export function alarmsText(a: AlarmState): string {
  const temp = arrowsText(a.tempAboveMax, a.tempBelowMin);
  const hum = arrowsText(a.humAboveMax, a.humBelowMin);
  if (!hum) return temp ? `${temp} (latched)` : 'none';
  return temp ? `temperature ${temp}, humidity ${hum} (latched)` : `humidity ${hum} (latched)`;
}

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
