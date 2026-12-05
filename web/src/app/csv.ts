// CSV in the same format as the CLI and TUI (TermioLog.Application/Export/CsvSampleExporter.cs and
// CsvSampleReader.cs), so files are interchangeable: "# Key: value" header lines, the column header,
// one sample per line, invariant culture ('.' decimals), timestamps in C#'s "O" format.
//
// Notes (markers set on the chart) go in an extra last column, "Note", written only when there are
// any; it is empty on most lines. The CLI/TUI reader finds the columns by name and ignores it.

import type { Sample } from '../hal/models';
import { formatRoundTrip, formatTimeSpan, parseNaive, parseTimeSpan } from '../hal/time';

export interface ExportMetadata {
  loggerName: string;
  serialNumber: string;
  firmwareVersion: number;
  /** Naive device time of the first sample. */
  start: Date | null;
  intervalSeconds: number;
  hasHumidity: boolean;
  /** Name given to the measurement on the Data page ("# Measurement:"); optional. */
  measurement?: string;
}

/** Notes by sample index (Sample.index). */
export type Notes = ReadonlyMap<number, string>;

export function writeCsv(meta: ExportMetadata, samples: readonly Sample[], notes: Notes = new Map()): string {
  const withNotes = samples.some((s) => notes.get(s.index));
  const lines = [
    ...(meta.measurement ? [`# Measurement: ${meta.measurement.replace(/[\r\n]+/g, ' ')}`] : []),
    `# Logger: ${meta.loggerName}`,
    `# Serial: ${meta.serialNumber}`,
    `# Firmware: ${meta.firmwareVersion}`,
  ];
  if (meta.start) lines.push(`# Start: ${formatRoundTrip(meta.start)}`);
  lines.push(`# Interval: ${formatTimeSpan(meta.intervalSeconds)}`);
  lines.push(['Index', 'Timestamp', 'Temperature', ...(meta.hasHumidity ? ['Humidity'] : []), ...(withNotes ? ['Note'] : [])].join(','));
  for (const s of samples) {
    let line = `${s.index},${formatRoundTrip(s.timestamp)},${s.temperature.toFixed(1)}`;
    if (meta.hasHumidity) line += `,${(s.humidity ?? 0).toFixed(1)}`;
    if (withNotes) line += `,${field(notes.get(s.index) ?? '')}`;
    lines.push(line);
  }
  return lines.join('\r\n') + '\r\n';
}

/** Quote a field that holds a comma or quote; line breaks become spaces (one sample per line). */
function field(value: string): string {
  const v = value.replace(/[\r\n]+/g, ' ');
  return /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Split one CSV line, honouring "quoted, fields" with "" for a quote. */
function splitLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') out.push(cur), (cur = '');
    else cur += c;
  }
  out.push(cur);
  return out;
}

export class CsvFormatError extends Error {
  override name = 'CsvFormatError';
}

/**
 * Read a file written by writeCsv (or the CLI). Missing header lines leave defaults; a sample
 * line that does not parse is an error with its line number, so a damaged file is never shown
 * as if it were complete.
 */
export function readCsv(text: string): { meta: ExportMetadata; samples: Sample[]; notes: Map<number, string> } {
  let name = '';
  let measurement = '';
  let serial = '';
  let firmware = 0;
  let start: Date | null = null;
  let interval = 0;
  let hasHumidity: boolean | null = null;
  let humCol = -1;
  let noteCol = -1;
  const samples: Sample[] = [];
  const notes = new Map<number, string>();

  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((line, i) => {
    const lineNo = i + 1;
    if (!line.trim()) return;
    if (line.startsWith('#')) {
      const colon = line.indexOf(':');
      if (colon < 0) return;
      const key = line.slice(1, colon).trim();
      const value = line.slice(colon + 1).trim();
      if (key === 'Logger') name = value;
      else if (key === 'Measurement') measurement = value;
      else if (key === 'Serial') serial = value;
      else if (key === 'Firmware') firmware = Number.parseInt(value, 10) || 0;
      else if (key === 'Start') start = parseNaive(value);
      else if (key === 'Interval') interval = parseTimeSpan(value) ?? 0;
      return;
    }
    const f = splitLine(line);
    if (hasHumidity === null) {
      if (f[0].trim().toLowerCase() !== 'index')
        throw new CsvFormatError(`Line ${lineNo}: expected the column header (Index,Timestamp,Temperature...), found "${line}".`);
      const names = f.map((n) => n.trim().toLowerCase());
      humCol = names.indexOf('humidity');
      noteCol = names.indexOf('note');
      hasHumidity = humCol >= 0;
      return;
    }
    const bad = () => new CsvFormatError(`Line ${lineNo}: not a sample: "${line}".`);
    if (f.length < Math.max(3, humCol + 1)) throw bad();
    const index = Number(f[0]);
    const time = parseNaive(f[1].replace(/"/g, ''));
    const temp = Number(f[2]);
    if (!Number.isInteger(index) || !time || f[2].trim() === '' || Number.isNaN(temp)) throw bad();
    let hum: number | null = null;
    if (hasHumidity) {
      hum = Number(f[humCol]);
      if (f[humCol].trim() === '' || Number.isNaN(hum)) throw bad();
    }
    samples.push({ index, timestamp: time, temperature: temp, humidity: hum });
    const note = noteCol >= 0 ? (f[noteCol] ?? '').trim() : '';
    if (note) notes.set(index, note);
  });

  if (hasHumidity === null) throw new CsvFormatError('No column header (Index,Timestamp,Temperature...): not a TermioLog CSV file.');
  return {
    meta: {
      loggerName: name,
      serialNumber: serial,
      firmwareVersion: firmware,
      start: start ?? samples[0]?.timestamp ?? null,
      intervalSeconds: interval,
      hasHumidity,
      ...(measurement ? { measurement } : {}),
    },
    samples,
    notes,
  };
}
