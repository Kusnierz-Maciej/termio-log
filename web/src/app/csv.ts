// CSV in the CLI's format (TermioLog.Application/Export/CsvSampleExporter.cs and
// CsvSampleReader.cs), so files are interchangeable: optional "# Key: value" info lines, the column
// header, one sample per line, '.' decimals, ISO timestamps to the second.
//
// Notes (markers set on the chart) go in an extra last column, "Note", written only when there are
// any; it is empty on most lines. The C# reader finds the columns by name and ignores it. Notes are
// kept by noteKey (recording and index: indices start again in each recording).
//
// Recordings: a file with several recordings has a "Recording" column (the 1-based recording
// number), after Humidity and before Note, so the first three columns stay where they were. A
// file with one recording has it only when the format asks (recordingColumn). Without the
// column, every sample is recording 1.
//
// "Custom" formats are for spreadsheets: another column separator, decimal comma, timestamps
// Excel recognises, a UTF-8 byte-order mark. readCsv reads those back; the CLI reads only the
// default format.

import type { Sample } from '../hal/models';
import { formatIso, formatTimeSpan, parseNaive, parseTimeSpan } from '../hal/time';

export interface ExportMetadata {
  loggerName: string;
  serialNumber: string;
  firmwareVersion: number;
  /** The firmware as the logger writes it (XML: "1.4.2"); without it, firmwareVersion as "1:30". */
  firmwareText?: string | null;
  /** Naive device time of the first sample. */
  start: Date | null;
  intervalSeconds: number;
  hasHumidity: boolean;
  /** Decimals of the temperatures (default 1): the logger's, or as found in an opened file. */
  temperatureDecimals?: number;
  /** Name given to the measurement on the Data page ("# Measurement:"); optional. */
  measurement?: string;
}

/** Notes by noteKey of their sample. */
export type Notes = ReadonlyMap<string, string>;

/** The key of a sample's note: its recording and index ("2:15"), as indices start again in each recording. */
export const noteKey = (s: { recording: number; index: number }) => `${s.recording}:${s.index}`;

/** One recording's run in a list of samples: positions of its first and last sample, inclusive. */
export interface RecordingRun {
  recording: number;
  first: number;
  last: number;
}

/**
 * The recordings in samples, in order: each run of samples with the same recording number (samples
 * come oldest recording first). Empty for no samples.
 */
export function recordingRuns(samples: readonly Sample[]): RecordingRun[] {
  const runs: RecordingRun[] = [];
  samples.forEach((s, i) => {
    const last = runs.at(-1);
    if (last && last.recording === s.recording) last.last = i;
    else runs.push({ recording: s.recording, first: i, last: i });
  });
  return runs;
}

export interface CsvFormat {
  separator: ',' | ';' | '\t';
  decimal: '.' | ',';
  /** iso: 2026-12-05T01:00:00 (the CLI's); spreadsheet: 2026-12-05 01:00:00. */
  timestamps: 'iso' | 'spreadsheet';
  /** Start with a UTF-8 byte-order mark, so Excel reads letters like ą and ° correctly. */
  bom: boolean;
  /**
   * The "# Logger: …" info lines before the column header. They let the CLI and this page read
   * back the logger, start and interval; off gives a plain table for spreadsheets.
   */
  infoLines: boolean;
  /**
   * Write the "Recording" column also when the file holds one recording. Off (or missing) by
   * default; a file with several recordings always has it.
   */
  recordingColumn?: boolean;
}

/** Plain CSV: the CLI's columns and number/time style, without the info lines. */
export const DefaultCsvFormat: CsvFormat = { separator: ',', decimal: '.', timestamps: 'iso', bom: false, infoLines: false };

/** The CLI's own file: the default plus the "# …" info lines. */
export const CliCsvFormat: CsvFormat = { ...DefaultCsvFormat, infoLines: true };

export const CsvPresets = {
  iso: DefaultCsvFormat,
  /** Excel with a comma decimal separator (e.g. Polish, German): columns split on ';'. */
  'excel-comma': { separator: ';', decimal: ',', timestamps: 'spreadsheet', bom: true, infoLines: false },
  /** Excel with a dot decimal separator (e.g. English). */
  'excel-dot': { separator: ',', decimal: '.', timestamps: 'spreadsheet', bom: true, infoLines: false },
} satisfies Record<string, CsvFormat>;

/** The preset a format equals, or null for a hand-made one. */
export function presetOf(f: CsvFormat): keyof typeof CsvPresets | null {
  for (const [name, p] of Object.entries(CsvPresets))
    if (p.separator === f.separator && p.decimal === f.decimal && p.timestamps === f.timestamps && p.bom === f.bom && p.infoLines === f.infoLines && !f.recordingColumn)
      return name as keyof typeof CsvPresets;
  return null;
}

/** A separator and a decimal separator that are the same would make the numbers unreadable. */
export const isValidFormat = (f: CsvFormat) => f.separator !== f.decimal;

export function writeCsv(
  meta: ExportMetadata,
  samples: readonly Sample[],
  notes: Notes = new Map(),
  format: CsvFormat = DefaultCsvFormat,
): string {
  if (!isValidFormat(format)) throw new RangeError('The column separator and the decimal separator must differ.');
  const sep = format.separator;
  const time = (d: Date) => (format.timestamps === 'iso' ? formatIso(d) : formatIso(d).replace('T', ' '));
  const num = (v: number, decimals = 1) => (format.decimal === ',' ? v.toFixed(decimals).replace('.', ',') : v.toFixed(decimals));
  const withNotes = samples.some((s) => notes.get(noteKey(s)));
  const withRecording = !!format.recordingColumn || samples.some((s) => s.recording !== samples[0].recording);
  const lines: string[] = [];
  if (format.infoLines) {
    if (meta.measurement) lines.push(`# Measurement: ${meta.measurement.replace(/[\r\n]+/g, ' ')}`);
    lines.push(`# Logger: ${meta.loggerName}`, `# Serial: ${meta.serialNumber}`, `# Revision: ${meta.firmwareText || formatRevision(meta.firmwareVersion)}`);
    if (meta.start) lines.push(`# Start: ${time(meta.start)}`);
    lines.push(`# Interval: ${formatTimeSpan(meta.intervalSeconds)}`);
  }
  lines.push(['Index', 'Timestamp', 'Temperature', ...(meta.hasHumidity ? ['Humidity'] : []), ...(withRecording ? ['Recording'] : []), ...(withNotes ? ['Note'] : [])].join(sep));
  for (const s of samples) {
    const f = [String(s.index), time(s.timestamp), num(s.temperature, meta.temperatureDecimals)];
    if (meta.hasHumidity) f.push(num(s.humidity ?? 0));
    if (withRecording) f.push(String(s.recording));
    if (withNotes) f.push(field(notes.get(noteKey(s)) ?? '', sep));
    lines.push(f.join(sep));
  }
  return (format.bom ? '\uFEFF' : '') + lines.join('\r\n') + '\r\n';
}

/** Quote a field that holds the separator or a quote; line breaks become spaces (one sample per line). */
function field(value: string, sep: string): string {
  const v = value.replace(/[\r\n]+/g, ' ');
  return v.includes(sep) || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Split one CSV line, honouring "quoted, fields" with "" for a quote. */
function splitLine(line: string, sep = ','): string[] {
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
    else if (c === sep) out.push(cur), (cur = '');
    else cur += c;
  }
  out.push(cur);
  return out;
}

export class CsvFormatError extends Error {
  override name = 'CsvFormatError';
}

/**
 * Read a file written by writeCsv in any format (or by the CLI). The column separator is taken
 * from the column header line; with ';' or a tab, numbers may use a decimal comma. Missing header lines leave defaults; a sample
 * line that does not parse is an error with its line number, so a damaged file is never shown
 * as if it were complete.
 */
export function readCsv(text: string): { meta: ExportMetadata; samples: Sample[]; notes: Map<string, string> } {
  let name = '';
  let measurement = '';
  let serial = '';
  let firmware = 0;
  let firmwareText = '';
  let start: Date | null = null;
  let interval = 0;
  let hasHumidity: boolean | null = null;
  let humCol = -1;
  let noteCol = -1;
  let recCol = -1;
  const samples: Sample[] = [];
  const notes = new Map<string, string>();
  let sep = ',';
  let decimals = 1;
  const number = (v: string) => (v.trim() === '' ? Number.NaN : Number(sep === ',' ? v : v.replace(',', '.')));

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
      else if (key === 'Revision') {
        // "1:30" is Modbus; anything else is the logger's own text ("1.4.2").
        const revision = parseRevision(value);
        firmware = revision ?? 0;
        firmwareText = revision === null ? value : '';
      }
      // Files written before v0.4.2: reg 22 as a plain number (286 = "1:30").
      else if (key === 'Firmware') firmware = Number.parseInt(value, 10) || 0;
      else if (key === 'Start') start = parseNaive(value);
      else if (key === 'Interval') interval = parseTimeSpan(value) ?? 0;
      return;
    }
    if (hasHumidity === null) {
      // The character after "Index" is the column separator.
      const after = /^\s*index(.)/i.exec(line)?.[1];
      if (after === ';' || after === '\t') sep = after;
    }
    const f = splitLine(line, sep);
    if (hasHumidity === null) {
      if (f[0].trim().toLowerCase() !== 'index')
        throw new CsvFormatError(`Line ${lineNo}: expected the column header (Index,Timestamp,Temperature...), found "${line}".`);
      const names = f.map((n) => n.trim().toLowerCase());
      humCol = names.indexOf('humidity');
      noteCol = names.indexOf('note');
      recCol = names.indexOf('recording');
      hasHumidity = humCol >= 0;
      return;
    }
    const bad = () => new CsvFormatError(`Line ${lineNo}: not a sample: "${line}".`);
    if (f.length < Math.max(3, humCol + 1, recCol + 1)) throw bad();
    const index = Number(f[0]);
    const time = parseNaive(f[1].replace(/"/g, ''));
    const temp = number(f[2]);
    if (!Number.isInteger(index) || !time || Number.isNaN(temp)) throw bad();
    decimals = Math.max(decimals, Math.min(3, /[.,](\d+)\s*$/.exec(f[2])?.[1].length ?? 0));
    let hum: number | null = null;
    if (hasHumidity) {
      hum = number(f[humCol]);
      if (Number.isNaN(hum)) throw bad();
    }
    const recText = recCol >= 0 ? f[recCol].trim() : '1';
    const recording = Number(recText);
    if (!/^\d+$/.test(recText) || recording < 1) throw bad();
    samples.push({ recording, index, timestamp: time, temperature: temp, humidity: hum });
    const note = noteCol >= 0 ? (f[noteCol] ?? '').trim() : '';
    if (note) notes.set(noteKey({ recording, index }), note);
  });

  if (hasHumidity === null) throw new CsvFormatError('No column header (Index,Timestamp,Temperature...): not a TermioLog CSV file.');
  return {
    meta: {
      loggerName: name,
      serialNumber: serial,
      firmwareVersion: firmware,
      ...(firmwareText ? { firmwareText } : {}),
      start: start ?? samples[0]?.timestamp ?? null,
      // Without info lines: the spacing of the first two samples.
      intervalSeconds: interval || (samples.length > 1 ? Math.round((samples[1].timestamp.getTime() - samples[0].timestamp.getTime()) / 1000) : 0),
      hasHumidity,
      ...(decimals > 1 ? { temperatureDecimals: decimals } : {}),
      ...(measurement ? { measurement } : {}),
    },
    samples,
    notes,
  };
}

/** Reg 22 as the vendor app shows it: high byte, colon, low byte (286 → "1:30"). */
export const formatRevision = (v: number) => `${v >> 8}:${v & 0xff}`;

/** "1:30" → 286, or null when it is not two bytes separated by a colon. */
export function parseRevision(text: string): number | null {
  const m = /^\s*(\d{1,3})\s*:\s*(\d{1,3})\s*$/.exec(text);
  if (!m) return null;
  const [hi, lo] = [Number(m[1]), Number(m[2])];
  return hi > 255 || lo > 255 ? null : (hi << 8) | lo;
}

/**
 * The measurement name in a file name the Data page saved: the text before "-" and a date
 * (yyyyMMdd), as in "Fridge 2-20261205-0900-20261206-1800.csv" → "Fridge 2". Null otherwise.
 */
export function measurementFromFileName(fileName: string): string | null {
  const m = /^(.+?)-(\d{4})(\d{2})(\d{2})(?!\d)/.exec(fileName);
  if (!m) return null;
  const [month, day] = [Number(m[3]), Number(m[4])];
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? m[1].trim() || null : null;
}
