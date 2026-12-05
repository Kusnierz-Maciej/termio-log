import { describe, expect, it } from 'vitest';
import { CsvFormatError, readCsv, writeCsv, type ExportMetadata } from '../src/app/csv';
import type { Sample } from '../src/hal/models';
import { formatDuration, formatTimeSpan, naive, parseNaive, parseTimeSpan } from '../src/hal/time';

const meta: ExportMetadata = {
  loggerName: 'Fridge, left',
  serialNumber: '000012341903',
  firmwareVersion: 286,
  start: naive(2026, 12, 5, 1),
  intervalSeconds: 60,
  hasHumidity: true,
};
const samples: Sample[] = [
  { index: 1, timestamp: naive(2026, 12, 5, 1), temperature: 4.2, humidity: 55 },
  { index: 2, timestamp: naive(2026, 12, 5, 1, 1), temperature: -0.5, humidity: 54.9 },
];

describe('CSV', () => {
  it('writes the CLI format', () => {
    const text = writeCsv(meta, samples);
    expect(text.split('\r\n').slice(0, 7)).toEqual([
      '# Logger: Fridge, left',
      '# Serial: 000012341903',
      '# Firmware: 286',
      '# Start: 2026-12-05T01:00:00.0000000',
      '# Interval: 00:01:00',
      'Index,Timestamp,Temperature,Humidity',
      '1,2026-12-05T01:00:00.0000000,4.2,55.0',
    ]);
  });

  it('an exported file reads back unchanged', () => {
    const back = readCsv(writeCsv(meta, samples));
    expect(back.meta).toEqual(meta);
    expect(back.samples).toEqual(samples);
  });

  it('an empty download reads back as no samples', () => {
    const back = readCsv(writeCsv({ ...meta, start: null, hasHumidity: false }, []));
    expect(back.samples).toEqual([]);
    expect(back.meta.hasHumidity).toBe(false);
  });

  it('a damaged sample line is an error with its line number', () => {
    const text = writeCsv(meta, samples).replace('-0.5', 'x');
    expect(() => readCsv(text)).toThrow(/Line 8/);
  });

  it('notes go in a last Note column, quoted when needed, and read back', () => {
    const notes = new Map([[2, 'door open, "5 min"']]);
    const text = writeCsv(meta, samples, notes);
    expect(text).toContain('Index,Timestamp,Temperature,Humidity,Note\r\n');
    expect(text).toContain('1,2026-12-05T01:00:00.0000000,4.2,55.0,\r\n');
    expect(text).toContain(',54.9,"door open, ""5 min"""\r\n');
    const back = readCsv(text);
    expect(back.notes).toEqual(notes);
    expect(back.samples).toEqual(samples);
  });

  it('the measurement name is a header line that reads back', () => {
    const text = writeCsv({ ...meta, measurement: 'Fridge test 1' }, samples);
    expect(text.split('\r\n')[0]).toBe('# Measurement: Fridge test 1');
    expect(readCsv(text).meta.measurement).toBe('Fridge test 1');
    expect(writeCsv(meta, samples)).not.toContain('Measurement');
  });

  it('no Note column without notes, so files match the CLI', () => {
    expect(writeCsv(meta, samples, new Map())).not.toContain('Note');
  });

  it('a temperature-only file with notes is not taken for humidity', () => {
    const back = readCsv(writeCsv({ ...meta, hasHumidity: false }, samples, new Map([[1, 'start']])));
    expect(back.meta.hasHumidity).toBe(false);
    expect(back.samples[0].humidity).toBeNull();
    expect(back.notes.get(1)).toBe('start');
  });

  it('a file without the column header is rejected', () => {
    expect(() => readCsv('# Logger: x\n1,2,3\n')).toThrow(CsvFormatError);
  });
});

describe('time', () => {
  it('formats and parses TimeSpan "c" values', () => {
    expect(formatTimeSpan(60)).toBe('00:01:00');
    expect(formatTimeSpan(90061)).toBe('1.01:01:01');
    expect(parseTimeSpan('1.01:01:01')).toBe(90061);
    expect(parseTimeSpan('00:05')).toBe(300);
    expect(parseTimeSpan('25:00:00')).toBeNull();
    expect(parseTimeSpan('5 min')).toBeNull();
  });

  it('parses naive times and rejects impossible dates', () => {
    expect(parseNaive('2026-12-05T19:29')).toEqual(naive(2026, 12, 5, 19, 29));
    expect(parseNaive('2026-12-05T19:29:51.0000000+01:00')).toEqual(naive(2026, 12, 5, 19, 29, 51));
    expect(parseNaive('2026-02-30T00:00')).toBeNull();
  });

  it('describes durations like the TUI', () => {
    expect(formatDuration(32000 * 60)).toBe('22 d 5 h');
    expect(formatDuration(3700)).toBe('1 h 1 min');
    expect(formatDuration(12)).toBe('12 s');
  });
});
