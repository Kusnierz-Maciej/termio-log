// Small DOM and formatting helpers shared by the pages.

import {
  type LiveReading,
  type Thresholds,
  StartMode,
  wentAboveMax,
  wentBelowMin,
} from '../hal/models';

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
  const i = document.createElement('i');
  i.className = `bi bi-${icon}${iconTone ? ` ${iconTone === 'secondary' ? 'text-body-secondary' : `text-${iconTone}`}` : ''}`;
  i.setAttribute('aria-hidden', 'true');
  if (iconAfter) el.replaceChildren(`${text} `, i);
  else el.replaceChildren(i, ` ${text}`);
  el.classList.remove(...Tones);
  if (tone) el.classList.add(tone === 'secondary' ? 'text-body-secondary' : `text-${tone}`);
}

/** Recording: red dot when running (as on a recorder), stop symbol when not. */
export function showRecording(target: string | HTMLElement, recording: boolean, detail = '') {
  if (recording) setIconText(target, 'record-circle-fill', `Recording${detail}`, null, 'danger');
  else setIconText(target, 'stop-circle', `Stopped${detail}`, 'secondary');
}

/** Alarms: green check when none, red warning with the arrows when latched. */
export function showAlarms(target: string | HTMLElement, r: LiveReading, short = false) {
  if (!hasAlarm(r)) setIconText(target, 'check-circle-fill', 'none', null, 'success');
  else setIconText(target, 'exclamation-triangle-fill', short ? alarmsText(r).replace(' (latched)', '') : alarmsText(r), 'danger');
}

/** Battery: icon by level, coloured like the TUI (red < 20 %, yellow < 50 %). */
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

/** Red above the upper alarm, blue below the lower, green in range (as the TUI). */
export function tempTone(v: number, t: Thresholds | null): Tone {
  if (!t) return null;
  return v > t.tempMax ? 'danger' : v < t.tempMin ? 'primary' : 'success';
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
