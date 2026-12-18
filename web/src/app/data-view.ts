// The Data page's rules, without the page: the summary of the trimmed samples, the nearest sample
// to a click, the saved file's name, the partial download's range, the custom CSV format (kept in
// the browser, its example line), and the question before replacing what is shown.

import { type CsvFormat, CsvPresets } from './csv';
import type { LoadedSamples } from '../composables/shell';
import { type DownloadPlan, type Sample, type SampleRange, rangeForTimes, sampleTime } from '../hal/models';
import { formatDateTime, formatTimeSpan } from '../hal/time';
import { plural } from '../format';

/** Position of the sample nearest to time x within [from, to]; samples are in time order. */
export function nearest(samples: readonly Sample[], x: number, from: number, to: number): number {
  let lo = from;
  let hi = to;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].timestamp.getTime() < x) lo = mid + 1;
    else hi = mid;
  }
  if (lo > from && Math.abs(samples[lo - 1].timestamp.getTime() - x) <= Math.abs(samples[lo].timestamp.getTime() - x)) return lo - 1;
  return lo;
}

/** The trimmed range [from, to] that fits inside the shown time range [min, max]. */
export function trimToTimes(samples: readonly Sample[], from: number, to: number, min: number, max: number): [number, number] {
  let f = from;
  while (f < to && samples[f].timestamp.getTime() < min) f++;
  let t = to;
  while (t > f && samples[t].timestamp.getTime() > max) t--;
  return [f, t];
}

/** yyyyMMdd-HHmm of a naive time, for file names. */
export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

/** A name usable as a file name on Windows, macOS and Linux. */
export function fileSafe(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'termiolog';
}

/** Measurement (or logger) name, first and last sample time: Fridge-20261205-0100-20261206-0100.csv */
export const csvFileName = (measurement: string, loggerName: string, samples: readonly Sample[]) =>
  `${fileSafe(measurement || loggerName || 'termiolog')}-${stamp(samples[0].timestamp)}-${stamp(samples[samples.length - 1].timestamp)}.csv`;

/** The most common gap between samples, in seconds; 0 when there is none. */
export function spacing(samples: readonly { timestamp: Date }[]): number {
  const counts = new Map<number, number>();
  for (let i = 1; i < samples.length; i++) {
    const gap = Math.round((samples[i].timestamp.getTime() - samples[i - 1].timestamp.getTime()) / 1000);
    if (gap > 0) counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  let best = 0;
  let most = 0;
  for (const [gap, n] of counts) if (n > most) [best, most] = [gap, n];
  return best;
}

/**
 * The Data summary: label / value rows for the trimmed samples (at least one). With several
 * recordings, the summary is of one: `recording` says which ("2 of 3") and `all` is its count.
 */
export function summaryRows(
  loaded: LoadedSamples,
  samples: readonly Sample[],
  fileName: string | undefined,
  all = loaded.samples.length,
  recording?: string,
): [string, string][] {
  const { meta } = loaded;
  let lo = Infinity;
  let hi = -Infinity;
  let hLo = Infinity;
  let hHi = -Infinity;
  for (const s of samples) {
    lo = Math.min(lo, s.temperature);
    hi = Math.max(hi, s.temperature);
    if (s.humidity !== null) {
      hLo = Math.min(hLo, s.humidity);
      hHi = Math.max(hHi, s.humidity);
    }
  }
  // No-break space between date and time, so a wrap never splits them.
  const at = (d: Date) => formatDateTime(d, false).replace(' ', ' ');
  // The interval only for a download: from a CSV file or Live, the gaps between samples need not
  // be the logger's interval.
  const gap = loaded.source === 'download' ? spacing(samples) : 0;
  const rows: ([string, string] | null)[] = [
    // From a CSV file, the file stands in for the logger.
    loaded.source === 'file' ? (fileName ? ['File', fileName] : null) : meta.loggerName ? ['Logger', meta.loggerName] : null,
    recording ? ['Recording', recording] : null,
    ['Samples', `${samples.length.toLocaleString('en')}${samples.length < all ? ` (trimmed from ${all.toLocaleString('en')})` : ''}`],
    ['From', at(samples[0].timestamp)],
    ['To', at(samples[samples.length - 1].timestamp)],
    gap ? ['Interval', formatTimeSpan(gap)] : null,
    ['Temperature', `${lo.toFixed(meta.temperatureDecimals ?? 1)} to ${hi.toFixed(meta.temperatureDecimals ?? 1)} °C`],
    meta.hasHumidity && hLo <= hHi ? ['Humidity', `${hLo.toFixed(1)} to ${hHi.toFixed(1)} %RH`] : null,
  ];
  return rows.filter((r): r is [string, string] => r !== null);
}

/** "Sample #12: 4.5 °C, 51.0 %RH", for the note dialog. */
export const sampleText = (s: Sample, decimals = 1) =>
  `Sample #${s.index}: ${s.temperature.toFixed(decimals)} °C${s.humidity !== null ? `, ${s.humidity.toFixed(1)} %RH` : ''}`;

/** The question before new samples replace those shown. */
export const replaceText = (shown: number, unsavedEdits: boolean) =>
  unsavedEdits
    ? `The ${plural(shown, 'sample')} shown are replaced, and their trim and notes are not saved yet. Save CSV first to keep them.`
    : `The ${plural(shown, 'sample')} shown here are replaced. Save them as CSV first if you need them.`;

/** A partial download's From and To: the range, or what is wrong, with the text under the fields. */
export function partialRange(plan: DownloadPlan, from: Date | null, to: Date | null): { range: SampleRange | null; text: string; error: boolean } {
  if (!from || !to) return { range: null, text: 'Enter both times.', error: true };
  const r = rangeForTimes(plan, from, to);
  if (!r) return { range: null, text: to < from ? 'To is before From.' : 'No samples in this range.', error: true };
  return {
    range: r,
    text:
      `${plural(r.last - r.first + 1, 'sample')} (no. ${r.first.toLocaleString('en')}–${r.last.toLocaleString('en')}): ` +
      `${formatDateTime(sampleTime(plan, r.first))} to ${formatDateTime(sampleTime(plan, r.last))}`,
    error: false,
  };
}

export type PresetName = keyof typeof CsvPresets | 'custom';

/** A CSV format saved in the browser as JSON, or null when there is none (or it is damaged). */
export function parseCsvFormat(json: string | null): CsvFormat | null {
  try {
    const f = JSON.parse(json ?? 'null') as CsvFormat | null;
    if (f && [',', ';', '\t'].includes(f.separator) && ['.', ','].includes(f.decimal) && ['iso', 'spreadsheet'].includes(f.timestamps)) {
      // Settings from before an option: off.
      const { recordingColumn, ...rest } = f;
      return { ...rest, bom: !!f.bom, infoLines: f.infoLines === true, ...(recordingColumn === true ? { recordingColumn } : {}) };
    }
  } catch {
    // ignore a damaged setting
  }
  return null;
}

/** The values of a named preset, or null for Custom (or none). */
export const presetValues = (name: string | null): CsvFormat | null =>
  name && Object.hasOwn(CsvPresets, name) ? CsvPresets[name as keyof typeof CsvPresets] : null;

/** The custom dialog's example: an info line when chosen, the header and one sample. */
export function csvExample(f: CsvFormat): string {
  const time = f.timestamps === 'iso' ? '2026-12-05T01:00:00' : '2026-12-05 01:00:00';
  const num = (v: string) => (f.decimal === ',' ? v.replace('.', ',') : v);
  const sep = f.separator === '\t' ? '→' : f.separator; // a visible stand-in for the tab
  const rec = f.recordingColumn ? 1 : 0;
  return (
    (f.infoLines ? '# Logger: …\n' : '') +
    ['Index', 'Timestamp', 'Temperature', 'Recording'].slice(0, 3 + rec).join(sep) +
    '\n' +
    ['1', time, num('21.5'), '1'].slice(0, 3 + rec).join(sep)
  );
}
