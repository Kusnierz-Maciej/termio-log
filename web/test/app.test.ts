import { describe, expect, it } from 'vitest';
import { CliCsvFormat, CsvFormatError, CsvPresets, DefaultCsvFormat, measurementFromFileName, noteKey, presetOf, readCsv, recordingRuns, writeCsv, type ExportMetadata } from '../src/app/csv';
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
  { recording: 1, index: 1, timestamp: naive(2026, 12, 5, 1), temperature: 4.2, humidity: 55 },
  { recording: 1, index: 2, timestamp: naive(2026, 12, 5, 1, 1), temperature: -0.5, humidity: 54.9 },
];

describe('CSV', () => {
  it('by default writes a plain table: the column header first, no info lines', () => {
    expect(writeCsv(meta, samples).split('\r\n').slice(0, 2)).toEqual([
      'Index,Timestamp,Temperature,Humidity',
      '1,2026-12-05T01:00:00,4.2,55.0',
    ]);
  });

  it('with info lines it writes the CLI format', () => {
    const text = writeCsv(meta, samples, new Map(), CliCsvFormat);
    expect(text.split('\r\n').slice(0, 7)).toEqual([
      '# Logger: Fridge, left',
      '# Serial: 000012341903',
      '# Revision: 1:30',
      '# Start: 2026-12-05T01:00:00',
      '# Interval: 00:01:00',
      'Index,Timestamp,Temperature,Humidity',
      '1,2026-12-05T01:00:00,4.2,55.0',
    ]);
  });

  it('a file with info lines reads back unchanged', () => {
    const back = readCsv(writeCsv(meta, samples, new Map(), CliCsvFormat));
    expect(back.meta).toEqual(meta);
    expect(back.samples).toEqual(samples);
  });

  it('older files with "# Firmware: 286" still read the revision', () => {
    const old = writeCsv(meta, samples, new Map(), CliCsvFormat).replace('# Revision: 1:30', '# Firmware: 286');
    expect(old).toContain('# Firmware: 286');
    expect(readCsv(old).meta.firmwareVersion).toBe(286);
  });

  it('a plain file reads back its samples; start and interval come from the samples', () => {
    const back = readCsv(writeCsv(meta, samples));
    expect(back.samples).toEqual(samples);
    expect(back.meta.start).toEqual(meta.start);
    expect(back.meta.intervalSeconds).toBe(60);
    expect(back.meta.loggerName).toBe('');
  });

  it('an empty download reads back as no samples', () => {
    const back = readCsv(writeCsv({ ...meta, start: null, hasHumidity: false }, []));
    expect(back.samples).toEqual([]);
    expect(back.meta.hasHumidity).toBe(false);
  });

  it('a damaged sample line is an error with its line number', () => {
    const text = writeCsv(meta, samples, new Map(), CliCsvFormat).replace('-0.5', 'x');
    expect(() => readCsv(text)).toThrow(/Line 8/);
  });

  it('notes go in a last Note column, quoted when needed, and read back', () => {
    const notes = new Map([['1:2', 'door open, "5 min"']]);
    const text = writeCsv(meta, samples, notes);
    expect(text).toContain('Index,Timestamp,Temperature,Humidity,Note\r\n');
    expect(text).toContain('1,2026-12-05T01:00:00,4.2,55.0,\r\n');
    expect(text).toContain(',54.9,"door open, ""5 min"""\r\n');
    const back = readCsv(text);
    expect(back.notes).toEqual(notes);
    expect(back.samples).toEqual(samples);
  });

  it('the measurement name is a header line that reads back', () => {
    const text = writeCsv({ ...meta, measurement: 'Fridge test 1' }, samples, new Map(), CliCsvFormat);
    expect(text.split('\r\n')[0]).toBe('# Measurement: Fridge test 1');
    expect(readCsv(text).meta.measurement).toBe('Fridge test 1');
    expect(writeCsv(meta, samples)).not.toContain('Measurement');
  });

  it('the Excel preset with a decimal comma: semicolons, comma decimals, plain timestamps, BOM', () => {
    const text = writeCsv(meta, samples, new Map([['1:2', 'door; open']]), CsvPresets['excel-comma']);
    expect(text.startsWith('\uFEFFIndex;Timestamp;Temperature;Humidity;Note\r\n')).toBe(true);
    expect(text).toContain('Index;Timestamp;Temperature;Humidity;Note\r\n');
    expect(text).toContain('2;2026-12-05 01:01:00;-0,5;54,9;"door; open"\r\n');
  });

  it('every preset reads back unchanged', () => {
    for (const format of Object.values(CsvPresets)) {
      const notes = new Map([['1:1', 'a, b; c']]);
      const back = readCsv(writeCsv(meta, samples, notes, format));
      expect(back.samples).toEqual(samples);
      expect(back.notes).toEqual(notes);
      expect(back.meta.start).toEqual(meta.start);
    }
    const tab = { separator: '\t', decimal: ',', timestamps: 'iso', bom: false, infoLines: false } as const;
    expect(readCsv(writeCsv(meta, samples, new Map(), tab)).samples).toEqual(samples);
  });

  it('every custom format the dialog allows reads back unchanged', () => {
    const notes = new Map([['1:2', 'door; open, "5 min"']]);
    for (const separator of [',', ';', '\t'] as const)
      for (const decimal of ['.', ','] as const)
        for (const timestamps of ['iso', 'spreadsheet'] as const)
          for (const bom of [false, true])
          for (const infoLines of [false, true]) {
            const format = { separator, decimal, timestamps, bom, infoLines };
            if (separator === decimal) continue; // refused by the dialog
            const back = readCsv(writeCsv({ ...meta, measurement: 'Test; 1' }, samples, notes, format));
            if (infoLines) expect(back.meta, JSON.stringify(format)).toEqual({ ...meta, measurement: 'Test; 1' });
            else expect(back.meta.intervalSeconds, JSON.stringify(format)).toBe(meta.intervalSeconds);
            expect(back.samples, JSON.stringify(format)).toEqual(samples);
            expect(back.notes, JSON.stringify(format)).toEqual(notes);
          }
  });

  it('one recording has no Recording column unless the format asks', () => {
    expect(writeCsv(meta, samples).split('\r\n')[0]).toBe('Index,Timestamp,Temperature,Humidity');
    const lines = writeCsv(meta, samples, new Map(), { ...DefaultCsvFormat, recordingColumn: true }).split('\r\n');
    expect(lines.slice(0, 2)).toEqual(['Index,Timestamp,Temperature,Humidity,Recording', '1,2026-12-05T01:00:00,4.2,55.0,1']);
    expect(presetOf({ ...DefaultCsvFormat, recordingColumn: true })).toBeNull();
  });

  it('several recordings always get the column, before Note, and read back', () => {
    const two: Sample[] = [samples[0], { ...samples[1], recording: 2, index: 1 }];
    const text = writeCsv(meta, two, new Map([['1:1', 'n']]));
    expect(text.split('\r\n')[0]).toBe('Index,Timestamp,Temperature,Humidity,Recording,Note');
    expect(readCsv(text).samples).toEqual(two);
  });

  it('a note belongs to its recording, though indices start again in each', () => {
    const two: Sample[] = [samples[0], { ...samples[1], recording: 2, index: 1 }];
    const notes = new Map([[noteKey(two[1]), 'second']]);
    const lines = writeCsv(meta, two, notes).split('\r\n');
    expect(lines[1].endsWith(',1,')).toBe(true);
    expect(lines[2].endsWith(',2,second')).toBe(true);
    expect(readCsv(lines.join('\r\n')).notes).toEqual(new Map([['2:1', 'second']]));
  });

  it('recording runs: the first and last position of each recording, in order', () => {
    const at = (recording: number, index: number): Sample => ({ ...samples[0], recording, index });
    expect(recordingRuns([])).toEqual([]);
    expect(recordingRuns(samples)).toEqual([{ recording: 1, first: 0, last: samples.length - 1 }]);
    expect(recordingRuns([at(1, 1), at(1, 2), at(2, 1), at(3, 1), at(3, 2)])).toEqual([
      { recording: 1, first: 0, last: 1 },
      { recording: 2, first: 2, last: 2 },
      { recording: 3, first: 3, last: 4 },
    ]);
  });

  it('a file without the column is recording 1; a bad recording number is an error', () => {
    expect(readCsv('Index,Timestamp,Temperature\n1,2026-12-04T09:00:00,21.5\n').samples[0].recording).toBe(1);
    for (const bad of ['0', '', '1.5', 'x'])
      expect(() => readCsv(`Index,Timestamp,Temperature,Recording\n1,2026-12-04T09:00:00,21.5,${bad}\n`), bad).toThrow(CsvFormatError);
  });

  it('the same column and decimal separator is refused', () => {
    expect(() => writeCsv(meta, samples, new Map(), { separator: ',', decimal: ',', timestamps: 'iso', bom: false, infoLines: false })).toThrow(RangeError);
    expect(presetOf(CsvPresets['excel-dot'])).toBe('excel-dot');
    expect(presetOf({ separator: ';', decimal: '.', timestamps: 'iso', bom: false, infoLines: false })).toBeNull();
  });

  it('no Note column without notes, so files match the CLI', () => {
    expect(writeCsv(meta, samples, new Map())).not.toContain('Note');
  });

  it('a temperature-only file with notes is not taken for humidity', () => {
    const back = readCsv(writeCsv({ ...meta, hasHumidity: false }, samples, new Map([['1:1', 'start']])));
    expect(back.meta.hasHumidity).toBe(false);
    expect(back.samples[0].humidity).toBeNull();
    expect(back.notes.get('1:1')).toBe('start');
  });

  it('a temperature-only logger writes no Humidity column, in any format', () => {
    for (const format of [...Object.values(CsvPresets), CliCsvFormat]) {
      const text = writeCsv({ ...meta, hasHumidity: false }, samples.map((s) => ({ ...s, humidity: null })), new Map(), format);
      expect(text).not.toContain('Humidity');
      const header = text.split('\r\n').find((l) => /Index/.test(l))!;
      expect(header.replace(/^\uFEFF/, '').split(format.separator)).toEqual(['Index', 'Timestamp', 'Temperature']);
    }
  });

  it('reads temperature-only and temperature + humidity files in every format', () => {
    const tempOnly = samples.map((s) => ({ ...s, humidity: null }));
    for (const format of [...Object.values(CsvPresets), CliCsvFormat]) {
      const withHum = readCsv(writeCsv(meta, samples, new Map(), format));
      expect(withHum.meta.hasHumidity).toBe(true);
      expect(withHum.samples).toEqual(samples);
      const without = readCsv(writeCsv({ ...meta, hasHumidity: false }, tempOnly, new Map(), format));
      expect(without.meta.hasHumidity).toBe(false);
      expect(without.samples).toEqual(tempOnly);
    }
  });

  it('a humidity file with notes keeps both columns apart', () => {
    const back = readCsv(writeCsv(meta, samples, new Map([['1:2', 'door, open']])));
    expect(back.samples[1].humidity).toBe(54.9);
    expect(back.notes.get('1:2')).toBe('door, open');
  });

  it('older files with fractional seconds still read back', () => {
    const back = readCsv('# Start: 2026-12-05T01:00:00.0000000\nIndex,Timestamp,Temperature\n1,2026-12-05T01:00:00.0000000,4.2\n');
    expect(back.meta.start).toEqual(naive(2026, 12, 5, 1));
    expect(back.samples[0].timestamp).toEqual(naive(2026, 12, 5, 1));
  });

  it('a file without the column header is rejected', () => {
    expect(() => readCsv('# Logger: x\n1,2,3\n')).toThrow(CsvFormatError);
  });
});

describe('measurement from a file name', () => {
  it.each([
    ['Fridge 2-20261205-0900-20261206-1800.csv', 'Fridge 2'],
    ['Lodówka-2-20261205.csv', 'Lodówka-2'],
    ['x-20261205', 'x'],
  ])('%s → %s', (file, name) => expect(measurementFromFileName(file)).toBe(name));

  it.each(['export.csv', '-20261205.csv', 'Fridge-2026120.csv', 'Fridge-202612051.csv', 'Fridge-20261305.csv'])(
    '%s has none',
    (file) => expect(measurementFromFileName(file)).toBeNull(),
  );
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

  it('describes durations in at most two units', () => {
    expect(formatDuration(32000 * 60)).toBe('22 d 5 h');
    expect(formatDuration(3700)).toBe('1 h 1 min');
    expect(formatDuration(12)).toBe('12 s');
  });
});
