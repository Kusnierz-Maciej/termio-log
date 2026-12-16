// The Data page's rules: nearest sample, trimming to the shown range, file names, the summary,
// the partial download's range, and the custom CSV format.
import { describe, expect, it } from 'vitest';
import { CsvPresets } from '../src/app/csv';
import { csvExample, csvFileName, fileSafe, nearest, parseCsvFormat, partialRange, presetValues, replaceText, summaryRows, trimToTimes } from '../src/app/data-view';
import type { LoadedSamples } from '../src/composables/shell';
import type { Sample } from '../src/hal/models';
import { naive } from '../src/hal/time';

const t0 = naive(2026, 12, 5, 1);
const samples: Sample[] = Array.from({ length: 6 }, (_, i) => ({
  recording: 1,
  index: i + 1,
  timestamp: new Date(t0.getTime() + i * 60_000),
  temperature: 4 + i / 10,
  humidity: 50 + i,
}));
const at = (minutes: number) => t0.getTime() + minutes * 60_000;

describe('chart positions', () => {
  it('nearest sample within the trimmed range; a tie goes to the earlier', () => {
    expect(nearest(samples, at(2.4), 0, 5)).toBe(2);
    expect(nearest(samples, at(2.5), 0, 5)).toBe(2);
    expect(nearest(samples, at(2.6), 0, 5)).toBe(3);
    expect(nearest(samples, at(-5), 1, 4)).toBe(1);
    expect(nearest(samples, at(99), 1, 4)).toBe(4);
  });

  it('trim to the shown range keeps at least one sample', () => {
    expect(trimToTimes(samples, 0, 5, at(1.5), at(3.5))).toEqual([2, 3]);
    expect(trimToTimes(samples, 0, 5, at(2.2), at(2.4))).toEqual([3, 3]);
  });
});

describe('file names', () => {
  it('measurement, else logger name, then first and last sample time', () => {
    expect(csvFileName('Fridge A', 'DEMO', samples)).toBe('Fridge A-20261205-0100-20261205-0105.csv');
    expect(csvFileName('', 'DEMO', samples)).toBe('DEMO-20261205-0100-20261205-0105.csv');
    expect(csvFileName('', '', samples)).toBe('termiolog-20261205-0100-20261205-0105.csv');
  });

  it('characters not allowed in file names are replaced', () => {
    expect(fileSafe('a/b:c*d  e')).toBe('a_b_c_d e');
    expect(fileSafe('///')).toBe('_');
    expect(fileSafe('   ')).toBe('termiolog');
  });
});

describe('summary', () => {
  const loaded = (source: LoadedSamples['source']): LoadedSamples => ({
    samples,
    meta: { loggerName: 'DEMO', serialNumber: '1', firmwareVersion: 0, start: t0, intervalSeconds: 60, hasHumidity: true },
    thresholds: null,
    source,
    notes: new Map(),
  });

  it('a download: logger, count (with the trim), times, interval, ranges', () => {
    expect(summaryRows(loaded('download'), samples.slice(1, 4), undefined)).toEqual([
      ['Logger', 'DEMO'],
      ['Samples', '3 (trimmed from 6)'],
      ['From', '2026-12-05 01:01'],
      ['To', '2026-12-05 01:03'],
      ['Interval', '00:01:00'],
      ['Temperature', '4.1 to 4.3 °C'],
      ['Humidity', '51.0 to 53.0 %RH'],
    ]);
  });

  it('a file: the file instead of the logger, and no interval', () => {
    const rows = summaryRows(loaded('file'), samples, 'x.csv');
    expect(rows[0]).toEqual(['File', 'x.csv']);
    expect(rows.map((r) => r[0])).not.toContain('Interval');
  });

  it('one of several recordings: which one, and its own count', () => {
    const rows = summaryRows(loaded('download'), samples.slice(0, 3), undefined, 4, '2 of 3');
    expect(rows.slice(0, 3)).toEqual([
      ['Logger', 'DEMO'],
      ['Recording', '2 of 3'],
      ['Samples', '3 (trimmed from 4)'],
    ]);
  });

  it('the replace question mentions unsaved trim and notes', () => {
    expect(replaceText(6, false)).toBe('The 6 samples shown here are replaced. Save them as CSV first if you need them.');
    expect(replaceText(1, true)).toContain('their trim and notes are not saved yet');
  });
});

describe('partial download', () => {
  const plan = { total: 10, start: t0, intervalSeconds: 60 };
  it('the samples between From and To, or what is wrong', () => {
    expect(partialRange(plan, new Date(at(2)), new Date(at(4)))).toMatchObject({ range: { first: 3, last: 5 }, error: false });
    expect(partialRange(plan, new Date(at(2)), new Date(at(4))).text).toBe('3 samples (no. 3–5): 2026-12-05 01:02:00 to 2026-12-05 01:04:00');
    expect(partialRange(plan, null, new Date(at(4)))).toEqual({ range: null, text: 'Enter both times.', error: true });
    expect(partialRange(plan, new Date(at(4)), new Date(at(2))).text).toBe('To is before From.');
    expect(partialRange(plan, new Date(at(30)), new Date(at(40))).text).toBe('No samples in this range.');
  });
});

describe('custom CSV format', () => {
  it('a saved format is read back; damaged or unknown values give none; older saves get the new options off', () => {
    expect(parseCsvFormat(JSON.stringify(CsvPresets['excel-comma']))).toEqual(CsvPresets['excel-comma']);
    expect(parseCsvFormat('{bad')).toBeNull();
    expect(parseCsvFormat(JSON.stringify({ ...CsvPresets.iso, recordingColumn: true }))?.recordingColumn).toBe(true);
    expect(parseCsvFormat(JSON.stringify({ ...CsvPresets.iso, recordingColumn: 'yes' }))).toEqual(CsvPresets.iso);
    expect(parseCsvFormat(null)).toBeNull();
    expect(parseCsvFormat(JSON.stringify({ separator: '|', decimal: '.', timestamps: 'iso' }))).toBeNull();
    expect(parseCsvFormat(JSON.stringify({ separator: ';', decimal: ',', timestamps: 'iso' }))).toEqual({
      separator: ';',
      decimal: ',',
      timestamps: 'iso',
      bom: false,
      infoLines: false,
    });
  });

  it('named presets only', () => {
    expect(presetValues('excel-dot')).toBe(CsvPresets['excel-dot']);
    expect(presetValues('custom')).toBeNull();
    expect(presetValues('toString')).toBeNull();
  });

  it('the example line shows the separators (tab as →) and the info line', () => {
    expect(csvExample(CsvPresets['excel-comma'])).toBe('Index;Timestamp;Temperature\n1;2026-12-05 01:00:00;21,5');
    expect(csvExample({ ...CsvPresets.iso, separator: '\t', infoLines: true })).toBe('# Logger: …\nIndex→Timestamp→Temperature\n1→2026-12-05T01:00:00→21.5');
  });

  it('the example line shows the Recording column when it is asked for', () => {
    expect(csvExample({ ...CsvPresets.iso, recordingColumn: true })).toBe('Index,Timestamp,Temperature,Recording\n1,2026-12-05T01:00:00,21.5,1');
  });
});
