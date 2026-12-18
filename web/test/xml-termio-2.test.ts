// @vitest-environment happy-dom
// The XML device on the files of a real Termio-2 (testdata/xml-termio-2-131226): temperature only,
// hundredths, its converters' values as props. Mirrors C# XmlTermio2Tests.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DefaultCsvFormat, readCsv, writeCsv } from '../src/app/csv';
import { stepField, thresholdFields, tidyField } from '../src/app/live-readings';
import { temperatureDecimals } from '../src/format';
import { XmlLoggerDevice } from '../src/hal/xml-device';
import { applyUnit, parseConfiguration } from '../src/hal/xml-files';
import { XmlMockTransport } from '../src/hal/xml-mock-transport';
import { XmodemCommandClient } from '../src/hal/xmodem';

const file = (name: string) => readFileSync(resolve(process.cwd(), '../testdata/xml-termio-2-131226', name), 'utf8');

async function connected() {
  const mock = new XmlMockTransport();
  mock.live = true;
  mock.files.set('c', file('conf.xml'));
  mock.files.set('a', file('tree.xml'));
  mock.files.set('f', '<files/>');
  const device = new XmlLoggerDevice(new XmodemCommandClient(mock, { replyTimeoutMs: 5 }));
  await device.connect();
  return device;
}

describe('Termio-2 (real files)', () => {
  it('the converters are read from props', () => {
    const units = parseConfiguration(file('conf.xml')).converters.get('sensor0')!;
    expect(units).toEqual([
      { unit: '°C', precision: 2, mul: 1, div: 1, offset: 0 },
      { unit: '°F', precision: 2, mul: 9, div: 5, offset: 160000 },
    ]);
    expect(applyUnit(units[1], 23000) / 1000).toBeCloseTo(73.4, 6); // in thousandths, like the raw value
  });

  it('the profile comes from the tree', async () => {
    const device = await connected();
    expect(device.info.serialNumber).toBe('131226');
    const p = device.profile;
    expect(p.channels.humidity).toBe(false);
    expect(temperatureDecimals(p)).toBe(2);
    expect(p.interval.stepSeconds).toBe(30);
    expect(p.liveRefreshSeconds).toBe(30);
    expect(p.thresholds.temperature).toEqual({ min: -100, max: 350 });
    expect(p.samplesPerRecord).toBe(252); // one value per sample
    expect(p.maxSamples).toBe(127 * 252); // the manual's 32,000
    expect((await device.alarmMode!.read()).humidity).toBeNull();
  });

  it('CSV keeps the hundredths, and an opened file keeps them too', () => {
    const at = new Date(Date.UTC(2026, 11, 18, 16, 0, 0));
    const meta = { loggerName: 'T', serialNumber: '1', firmwareVersion: 0, start: at, intervalSeconds: 30, hasHumidity: false };
    const samples = [23.179, 23.1].map((temperature, i) => ({ recording: 1, index: i + 1, timestamp: at, temperature, humidity: null }));
    const text = writeCsv({ ...meta, temperatureDecimals: 2 }, samples);
    expect(text).toContain(',23.18');
    expect(text).toContain(',23.10');
    const back = readCsv(text);
    expect(back.meta.temperatureDecimals).toBe(2);
    expect(writeCsv(back.meta, back.samples)).toBe(text);
    expect(writeCsv(meta, samples)).toContain(',23.2'); // a logger of tenths
  });

  it('CSV info lines give the firmware as the logger writes it, also after opening the file', () => {
    const at = new Date(Date.UTC(2026, 11, 18, 16, 0, 0));
    const meta = { loggerName: 'T', serialNumber: '1', firmwareVersion: 0x012a, start: at, intervalSeconds: 30, hasHumidity: false };
    const samples = [{ recording: 1, index: 1, timestamp: at, temperature: 21.4, humidity: null }];
    const format = { ...DefaultCsvFormat, infoLines: true };
    const text = writeCsv({ ...meta, firmwareText: '1.4.2' }, samples, new Map(), format);
    expect(text).toContain('# Revision: 1.4.2');
    const back = readCsv(text);
    expect(writeCsv(back.meta, back.samples, new Map(), format)).toBe(text);
    // With docking station as before: reg 22 as "1:30".
    const modbus = writeCsv({ ...meta, firmwareVersion: 286 }, samples, new Map(), format);
    expect(modbus).toContain('# Revision: 1:30');
    expect(readCsv(modbus).meta).toMatchObject({ firmwareVersion: 286 });
    expect(readCsv(modbus).meta.firmwareText).toBeUndefined();
  });

  it('thresholds take hundredths, and − / + still step by 0.1', () => {
    expect(thresholdFields({ tempMin: 4.25, tempMax: 8, humMin: null, humMax: null })).toEqual(['4.25', '8.0', '', '']);
    expect(tidyField('4,256', 2)).toBe('4.26');
    expect(tidyField('4,25')).toBe('4.3');
    expect(stepField('4.25', 1, { min: -100, max: 350 }, 2)).toBe('4.35');
  });
});
