// The Live page's rules: the readings seen, the hand-off to the Data page, and the threshold form.
import { describe, expect, it } from 'vitest';
import {
  liveSamples,
  seenNothing,
  seenWith,
  stepField,
  thresholdFields,
  thresholdsDirty,
  thresholdsToWrite,
  tidyField,
} from '../src/app/live-readings';
import type { DeviceInfo, Thresholds } from '../src/hal/models';

const t: Thresholds = { tempMin: 0, tempMax: 10, humMin: 30, humMax: 70 };

describe('readings seen', () => {
  it('lowest and highest so far', () => {
    let s = seenNothing();
    for (const v of [5, 3, 8, 4]) s = seenWith(s, v);
    expect(s).toEqual({ min: 3, max: 8 });
  });
});

describe('hand-off to Data', () => {
  const info = { name: 'Fridge', serialNumber: '123', firmwareVersion: 286 } as DeviceInfo;

  it('none without readings', () => {
    expect(liveSamples([], [], info, true)).toBeNull();
  });

  it('the firmware text goes along, for the info lines', () => {
    const l = liveSamples([{ x: 0, y: 4 }], [], { ...info, firmwareText: '1.4.2' }, false)!;
    expect(l.meta.firmwareText).toBe('1.4.2');
  });

  it('samples numbered from 1, humidity paired by position, the average step as the interval', () => {
    const temps = [0, 30_000, 90_000].map((x, i) => ({ x, y: 4 + i }));
    const hums = [0, 30_000, 90_000].map((x, i) => ({ x, y: 50 + i }));
    const l = liveSamples(temps, hums, info, true)!;
    expect(l.samples.map((s) => [s.index, s.temperature, s.humidity])).toEqual([
      [1, 4, 50],
      [2, 5, 51],
      [3, 6, 52],
    ]);
    expect(l.meta).toMatchObject({ loggerName: 'Fridge', serialNumber: '123', intervalSeconds: 45, hasHumidity: true });
    expect(l.meta.start).toEqual(new Date(0));
    expect(l.source).toBe('live');
    expect(l.thresholds).toBeNull();
    expect(liveSamples(temps, hums, info, false)!.samples[0].humidity).toBeNull();
  });
});

describe('threshold form', () => {
  it('one decimal; − and + by 0.1 within the limits', () => {
    expect(thresholdFields(t)).toEqual(['0.0', '10.0', '30.0', '70.0']);
    expect(tidyField('-1')).toBe('-1.0');
    expect(tidyField('2.26')).toBe('2.3');
    expect(tidyField('abc')).toBe('abc');
    expect(tidyField('-0,26')).toBe('-0.3'); // a decimal comma, as typed on Polish keyboards
    expect(stepField('0,5', 1, { min: -100, max: 300 })).toBe('0.6');
    expect(stepField('0.0', 1, { min: -100, max: 300 })).toBe('0.1');
    expect(stepField('', -1, { min: -100, max: 300 })).toBe('-0.1');
    expect(stepField('100.0', 1, { min: 0, max: 100 })).toBe('100.0');
    expect(stepField('x', 1, { min: 0, max: 100 })).toBe('x');
  });

  it('edits: humidity counts only on humidity models', () => {
    expect(thresholdsDirty(thresholdFields(t), t, true)).toBe(false);
    expect(thresholdsDirty(['0.0', '10.5', '30.0', '70.0'], t, false)).toBe(true);
    expect(thresholdsDirty(['0.0', '10.0', '35.0', '70.0'], t, false)).toBe(false);
    expect(thresholdsDirty(['0.0', '10.0', '35.0', '70.0'], t, true)).toBe(true);
  });

  it('Apply: both temperatures needed, numbers only; humidity kept on temperature-only models', () => {
    expect(thresholdsToWrite(['-1.0', '8.0', '', ''], t, false)).toEqual({ tempMin: -1, tempMax: 8, humMin: 30, humMax: 70 });
    expect(thresholdsToWrite(['-1.0', '8.0', '40.0', ''], t, true)).toEqual({ tempMin: -1, tempMax: 8, humMin: 40, humMax: null });
    expect(thresholdsToWrite(['-0,5', '8,0', '', ''], t, false)).toMatchObject({ tempMin: -0.5, tempMax: 8 });
    expect(() => thresholdsToWrite(['', '8.0', '', ''], t, false)).toThrow('Give both temperature thresholds.');
    expect(() => thresholdsToWrite(['1', '8', 'x', ''], t, true)).toThrow('The thresholds must be numbers.');
  });
});
