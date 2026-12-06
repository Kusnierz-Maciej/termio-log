// Small DOM and formatting helpers shared by the pages.

import {
  type LiveReading,
  type Thresholds,
  StartMode,
  wentAboveMax,
  wentBelowMin,
} from '../hal/models';
import { formatDuration } from '../hal/time';

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from index.html`);
  return el as T;
}

export type Tone = 'success' | 'danger' | 'warning' | 'primary' | 'secondary' | null;

const Tones = ['text-success', 'text-danger', 'text-warning', 'text-primary', 'text-body-secondary'];

/** Set an element's text and (optionally) its Bootstrap text colour. */
export function setText(target: string | HTMLElement, text: string, tone?: Tone) {
  const el = typeof target === 'string' ? $(target) : target;
  el.textContent = text;
  if (tone !== undefined) {
    el.classList.remove(...Tones);
    if (tone) el.classList.add(tone === 'secondary' ? 'text-body-secondary' : `text-${tone}`);
  }
}

/** Text after a Bootstrap icon, both in the tone's colour (icon only coloured with iconTone). */
export function setIconText(
  target: string | HTMLElement,
  icon: string,
  text: string,
  tone: Tone,
  iconTone: Tone = tone,
  iconAfter = false,
) {
  const el = typeof target === 'string' ? $(target) : target;
  const i = statusIcon(icon);
  if (iconTone) i.classList.add(iconTone === 'secondary' ? 'text-body-secondary' : 'text-' + iconTone);
  i.setAttribute('aria-hidden', 'true');
  if (iconAfter) el.replaceChildren(`${text} `, i);
  else el.replaceChildren(i, ` ${text}`);
  el.classList.remove(...Tones);
  if (tone) el.classList.add(tone === 'secondary' ? 'text-body-secondary' : `text-${tone}`);
}

/**
 * A Bootstrap icon in a box of fixed width, so text after icons of different shapes (a wide
 * battery, a round check) lines up from row to row.
 */
function statusIcon(name: string): HTMLElement {
  const i = document.createElement('i');
  i.className = `bi bi-${name} d-inline-block text-center`;
  i.style.width = '1.25em';
  i.setAttribute('aria-hidden', 'true');
  return i;
}

/** Recording: red dot when running (as on a recorder), stop symbol when not. */
export function showRecording(target: string | HTMLElement, recording: boolean, detail = '') {
  if (recording) setIconText(target, 'record-circle-fill', `Recording${detail}`, null, 'danger');
  else setIconText(target, 'stop-circle', `Stopped${detail}`, 'secondary');
}

/**
 * Alarms as icons: a warning sign and an arrow up (above max) and/or down (below min), the same
 * size as the text around them; the words are in the tooltip.
 */
export function showAlarms(target: string | HTMLElement, r: LiveReading) {
  const el = typeof target === 'string' ? $(target) : target;
  if (!hasAlarm(r)) {
    setIconText(el, 'check-circle-fill', 'none', null, 'success');
    el.removeAttribute('title');
    return;
  }
  const icon = (name: string) => Object.assign(document.createElement('i'), { className: `bi bi-${name} me-1` });
  el.replaceChildren(
    statusIcon('exclamation-triangle-fill'),
    ' ',
    ...(wentAboveMax(r) ? [icon('arrow-up-circle')] : []),
    ...(wentBelowMin(r) ? [icon('arrow-down-circle')] : []),
  );
  el.classList.remove(...Tones);
  el.classList.add('text-danger');
  el.title = alarmsText(r);
  el.setAttribute('aria-label', alarmsText(r));
}

/** A tooltip on the icon setIconText put in an element. */
export function setIconTitle(target: string | HTMLElement, title: string) {
  const i = (typeof target === 'string' ? $(target) : target).querySelector('i');
  if (i) {
    i.title = title;
    i.setAttribute('aria-label', title);
    i.removeAttribute('aria-hidden');
  }
}

/**
 * The logger's clock with an icon for how far it is from this computer: a green check within
 * 3 s, a grey mark up to 10 s, red beyond; the difference is the icon's tooltip.
 */
export function showClock(target: string, text: string, driftSeconds: number, iconAfter = false) {
  const d = Math.abs(driftSeconds);
  setIconText(target, d < 3 ? 'check-circle-fill' : 'exclamation-circle-fill', text, null, d < 3 ? 'success' : d <= 10 ? 'secondary' : 'danger', iconAfter);
  setIconTitle(
    target,
    d < 3 ? 'Matches this computer' : `${formatDuration(driftSeconds)} ${driftSeconds < 0 ? 'behind' : 'ahead of'} this computer`,
  );
}

/** Battery: icon by level, red < 20 %, yellow < 50 %. */
export function showBattery(target: string | HTMLElement, percent: number) {
  const icon = percent < 20 ? 'battery' : percent < 70 ? 'battery-half' : 'battery-full';
  setIconText(target, icon, `${percent} %`, null, batteryTone(percent));
}

/** A yes/no value: check or cross. */
export function showYesNo(target: string | HTMLElement, yes: boolean, text: string) {
  setIconText(target, yes ? 'check-circle-fill' : 'x-circle', text, null, yes ? 'success' : 'secondary');
}

export function show(target: string | Element, visible: boolean) {
  const el = typeof target === 'string' ? $(target) : target;
  el.classList.toggle('d-none', !visible);
}

export const temp = (v: number) => `${v.toFixed(1)} °C`;
export const hum = (v: number) => `${v.toFixed(1)} %RH`;
export const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

/** Red above the upper alarm, blue below the lower, green in range. */
export function tempTone(v: number, t: Thresholds | null): Tone {
  if (!t) return null;
  return v > t.tempMax ? 'danger' : v < t.tempMin ? 'primary' : 'success';
}

/**
 * The big reading of Overview and Live (ids `<prefix>-temp`, `-hum`, `-temp-range`, `-hum-range`,
 * `-hum-col`): temperature, and humidity beside it in a column of the same width and size. The
 * unit is smaller than the number, so both fit side by side; below each, its alarm range.
 */
export function showReading(prefix: string, r: LiveReading, t: Thresholds | null) {
  const both = r.humidity !== null;
  show(`${prefix}-hum-col`, both);
  const value = (id: string, v: number, unit: string, tone: Tone) => {
    const el = $(id);
    el.replaceChildren(v.toFixed(1), Object.assign(document.createElement('span'), { className: 'fs-4 ms-1', textContent: unit }));
    // Same size for both: a little smaller when there are two, so they fit side by side.
    el.classList.toggle('display-5', !both);
    el.classList.toggle('display-6', both);
    el.classList.remove(...Tones);
    if (tone) el.classList.add(tone === 'secondary' ? 'text-body-secondary' : `text-${tone}`);
  };
  const range = (lo: number | null | undefined, hi: number | null | undefined) =>
    lo === null || lo === undefined || hi === null || hi === undefined ? '\u00a0' : `${lo.toFixed(1)} – ${hi.toFixed(1)}`;
  value(`${prefix}-temp`, r.temperature, '°C', tempTone(r.temperature, t));
  setRange(`${prefix}-temp-range`, range(t?.tempMin, t?.tempMax));
  if (both) {
    value(`${prefix}-hum`, r.humidity!, '%RH', humTone(r.humidity!, t));
    setRange(`${prefix}-hum-range`, range(t?.humMin, t?.humMax));
  }
}

/** An alarm range under a reading: a bell, then min – max. */
function setRange(id: string, text: string) {
  const el = $(id);
  if (text === '\u00a0') el.textContent = text;
  else el.replaceChildren(Object.assign(document.createElement('i'), { className: 'bi bi-bell me-1' }), text);
}

/** Humidity against its alarm thresholds, coloured like temperature; none without them. */
export function humTone(v: number, t: Thresholds | null): Tone {
  if (!t || t.humMin === null || t.humMax === null) return null;
  return v > t.humMax ? 'danger' : v < t.humMin ? 'primary' : 'success';
}

export const batteryTone = (p: number): Tone => (p < 20 ? 'danger' : p < 50 ? 'warning' : 'success');

export function alarmsText(r: LiveReading): string {
  const up = wentAboveMax(r);
  const down = wentBelowMin(r);
  if (up && down) return '↑ above max and ↓ below min (latched)';
  if (up) return '↑ above max (latched)';
  if (down) return '↓ below min (latched)';
  return 'none';
}

export const hasAlarm = (r: LiveReading) => wentAboveMax(r) || wentBelowMin(r);

export function modeText(m: StartMode): string {
  return m === StartMode.Button ? 'Button on the logger' : m === StartMode.FromComputer ? 'From computer' : 'Scheduled';
}

/** Run an async action from a button: disables it with a spinner while running. */
export async function busy<T>(button: HTMLButtonElement, action: () => Promise<T>): Promise<T | undefined> {
  if (button.disabled) return undefined;
  const html = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `<span class="spinner-border spinner-border-sm"></span> ${button.textContent?.trim() ?? ''}`;
  try {
    return await action();
  } finally {
    button.disabled = false;
    button.innerHTML = html;
  }
}

/** Offer text as a file download (Save dialog where the browser has one). */
export async function saveFile(suggestedName: string, text: string, mime: string, description: string): Promise<boolean> {
  const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  const ext = suggestedName.slice(suggestedName.lastIndexOf('.'));
  if (picker) {
    let handle: FileSystemFileHandle;
    try {
      handle = await picker({ suggestedName, types: [{ description, accept: { [mime]: [ext] } }] });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false;
      throw e;
    }
    const w = await handle.createWritable();
    await w.write(text);
    await w.close();
    return true;
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/** yyyyMMdd-HHmm of this computer's clock, for file names. */
export function fileStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
