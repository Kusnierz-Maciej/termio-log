// Mirrors FakeLoggerDeviceTests.cs: the device-level fake in both shapes (docs/hal-split.md,
// decision 6): the profile and features it shows, and the recording rules it keeps itself
// (Modbus-like as the Modbus mock, XML-like as docs/xml-protocol.md describes).
import { describe, expect, it } from 'vitest';
import type { CommonLoggerDevice } from '../src/hal/device';
import { readLoggingConfig } from '../src/hal/settings';
import { FakeLoggerDevice, type FakeShape, xmlLikeProfile } from '../src/hal/fake-device';
import { RefusedError, modbusProfile } from '../src/hal/logger-device';
import { MemoryFullPolicy, type Sample, StartMode } from '../src/hal/models';
import { naive } from '../src/hal/time';

const T0 = naive(2026, 1, 1, 8);
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

async function connect(shape: FakeShape, hasHumidity = false) {
  const d = new FakeLoggerDevice(shape, { hasHumidity });
  await d.connect();
  return d;
}

async function download(d: CommonLoggerDevice) {
  const list: Sample[] = [];
  for await (const s of d.download()) list.push(s);
  return list;
}

const minutesSinceT0 = (t: Date): [number, number | null] => [(t.getTime() - T0.getTime()) / 60_000, null];

describe('fake device: shapes', () => {
  it('the Modbus-like shape has the Modbus profile and features', async () => {
    const d: CommonLoggerDevice = await connect('modbusLike', true);
    expect(d.profile).toEqual(modbusProfile(0x0210, true));
    expect([d.startMode, d.memoryFull, d.partialDownload, d.captureEstimate, d.offsetCalibration].every((f) => f !== null)).toBe(true);
    expect([d.triggers, d.displayMinMax, d.erase, d.lowBattery, d.rawAccess]).toEqual([null, null, null, null, null]);
    expect((await d.readLive()).battery.kind).toBe('percent');
  });

  it('the XML-like shape has an XML profile and features', async () => {
    const d: CommonLoggerDevice = await connect('xmlLike');
    expect(d.profile.line).toBe('xml');
    expect(d.profile.battery).toBe('lowFlag');
    expect(d.profile.multipleRecordings).toBe(true);
    expect(d.profile.channels.humidity).toBe(false);
    expect([d.triggers, d.displayMinMax, d.erase, d.lowBattery, d.captureEstimate].every((f) => f !== null)).toBe(true);
    expect([d.startMode, d.memoryFull, d.partialDownload, d.offsetCalibration, d.rawAccess]).toEqual([null, null, null, null, null]);
    expect((await d.readLive()).battery).toEqual({ kind: 'lowFlag', low: false });
  });

  it('a given profile replaces the shape default', async () => {
    const profile = { ...xmlLikeProfile(true), nameMaxBytes: 8, maxSamples: 5 };
    const d = new FakeLoggerDevice('xmlLike', { hasHumidity: true, profile });
    expect(d.profile).toBe(profile);
    await expect(d.setName('123456789')).rejects.toThrow(RangeError);
  });

  it('info throws before connect', async () => {
    const d = new FakeLoggerDevice('modbusLike');
    expect(() => d.info).toThrow();
    await d.connect();
    expect([d.info.deviceType, d.info.name]).toEqual([0x0310, 'FAKE']);
  });

  it('settings round-trip and are checked against the profile', async () => {
    const d = await connect('xmlLike', true);
    await d.setName('Fridge');
    await d.setInterval(30);
    await d.setThresholds({ tempMin: 2, tempMax: 8, humMin: null, humMax: 60 });
    await d.setClock(T0);
    expect(await d.readName()).toBe('Fridge');
    expect(d.info.name).toBe('Fridge');
    expect(await d.readInterval()).toBe(30);
    expect(await d.readThresholds()).toEqual({ tempMin: 2, tempMax: 8, humMin: 30, humMax: 60 }); // null humidity kept
    expect(await d.readClock()).toEqual(T0);

    await expect(d.setName('x'.repeat(33))).rejects.toThrow(RangeError);
    await expect(d.setInterval(31 * 86400)).rejects.toThrow(RangeError);
    await expect(d.setThresholds({ tempMin: -200, tempMax: 8, humMin: null, humMax: null })).rejects.toThrow(RangeError);
  });

  it('a temperature-only logger reads no humidity', async () => {
    const d = await connect('modbusLike');
    d.humidity = 40;
    expect((await d.readLive()).humidity).toBeNull();
    const t = await d.readThresholds();
    expect([t.humMin, t.humMax]).toEqual([null, null]);
  });

  it('Modbus-only members are refused on the XML-like shape', async () => {
    const d = await connect('xmlLike');
    await expect(d.setStart(StartMode.Button)).rejects.toThrow('This logger has no start mode.');
    await expect(d.setMemoryFullPolicy(MemoryFullPolicy.Overwrite)).rejects.toThrow();
    await expect(d.readCalibration()).rejects.toThrow();
  });

  it('the capture estimate uses the profile capacity in both shapes', async () => {
    for (const shape of ['modbusLike', 'xmlLike'] as const) {
      const d = await connect(shape);
      const e = d.captureEstimate!.estimate(await readLoggingConfig(d), 100);
      expect([e.maxSamples, e.remainingSamples]).toEqual([d.profile.maxSamples, d.profile.maxSamples - 100]);
    }
  });
});

describe('fake device: Modbus-like recording (as the Modbus mock)', () => {
  it('start now switches the mode and records from the clock', async () => {
    const d = await connect('modbusLike');
    await d.setClock(T0);
    d.measure = minutesSinceT0;
    await d.startLoggingNow();
    d.advanceTo(at(2.5));

    const config = await readLoggingConfig(d);
    expect([config.startMode, config.isLogging]).toEqual([StartMode.FromComputer, true]);
    expect(await d.listRecordings()).toEqual([
      {
        number: 1,
        start: T0,
        intervalSeconds: 60,
        channels: { temperature: true, humidity: false },
        startedBy: 'computer',
        stoppedBy: 'stillRecording',
        sampleCount: 3,
        timesReconstructed: true,
      },
    ]);
    expect((await download(d)).map((s) => s.temperature)).toEqual([0, 1, 2]);
  });

  it('a new recording empties the memory and clears the arrows', async () => {
    const d = await connect('modbusLike');
    d.addRecording(T0, 60, [[1, null], [2, null]]);
    d.alarms = { tempAboveMax: true, tempBelowMin: false, humAboveMax: false, humBelowMin: false };
    await d.startLoggingNow();
    expect((await d.readLive()).alarms.tempAboveMax).toBe(false);
    expect(await d.readStoredSampleCount()).toBe(1); // sample 1 at the start
  });

  it('a scheduled start waits for the clock', async () => {
    const d = await connect('modbusLike');
    await d.setClock(T0);
    await d.startMode!.set(StartMode.Scheduled, at(10));
    d.advanceTo(at(9));
    expect(await d.listRecordings()).toEqual([]);
    d.advanceTo(at(12));
    const [rec] = await d.listRecordings();
    expect([rec.start, rec.startedBy, rec.sampleCount]).toEqual([at(10), 'clock', 3]);
    expect(await d.startMode!.read()).toEqual({ mode: StartMode.Scheduled, scheduledStart: at(10) });
  });

  it('the button starts only in button mode, and does not stop', async () => {
    const d = await connect('modbusLike');
    await d.startMode!.set(StartMode.FromComputer);
    d.pressButton();
    expect((await d.readLive()).isLogging).toBe(false);
    await d.startMode!.set(StartMode.Button);
    d.pressButton();
    expect((await d.readLive()).isLogging).toBe(true);
    d.pressButton();
    expect((await d.readLive()).isLogging).toBe(true);
  });

  it('stop keeps the samples, and the times follow the current settings', async () => {
    const d = await connect('modbusLike');
    await d.setClock(T0);
    await d.startLoggingNow();
    d.advanceTo(at(4));
    await d.stopLoggingNow();
    d.advanceTo(at(10));
    await d.setInterval(120); // the logger keeps no copy
    const [rec] = await d.listRecordings();
    expect([rec.sampleCount, rec.stoppedBy, rec.intervalSeconds]).toEqual([5, 'unknown', 120]);
    expect((await download(d)).at(-1)!.timestamp).toEqual(at(8));
  });

  it.each([
    [MemoryFullPolicy.Stop, false, [0, 1, 2]],
    [MemoryFullPolicy.Overwrite, true, [9]],
  ])('memory full (policy %s) stops or starts over', async (policy, stillLogging, kept) => {
    const d = new FakeLoggerDevice('modbusLike', { profile: { ...modbusProfile(0x0310, false), maxSamples: 3 } });
    await d.connect();
    await d.setClock(T0);
    await d.memoryFull!.set(policy);
    d.measure = minutesSinceT0;
    await d.startLoggingNow();
    d.advanceTo(at(9));
    expect((await d.readLive()).isLogging).toBe(stillLogging);
    expect((await download(d)).map((s) => s.temperature)).toEqual(kept);
    expect((await download(d))[0].timestamp).toEqual(at(kept[0]));
  });

  it('alarm reset and thresholds are refused while recording', async () => {
    const d = await connect('modbusLike');
    await d.startLoggingNow();
    await expect(d.resetAlarms()).rejects.toThrow(RefusedError);
    await expect(d.setThresholds({ tempMin: 0, tempMax: 5, humMin: null, humMax: null })).rejects.toThrow(RefusedError);
  });

  it('a partial download gives a range with the full download indexes', async () => {
    const d = await connect('modbusLike');
    d.addRecording(T0, 60, Array.from({ length: 10 }, (_, i): [number, null] => [i + 1, null]));
    expect(await d.partialDownload!.readPlan()).toEqual({ total: 10, start: T0, intervalSeconds: 60 });
    const part: Sample[] = [];
    for await (const s of d.partialDownload!.download({ first: 4, last: 20 })) part.push(s);
    expect(part.map((s) => s.index)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(part[0].timestamp).toEqual(at(3));
  });

  it('calibration round-trips and unsets', async () => {
    const d = await connect('modbusLike', true);
    await d.offsetCalibration!.set({ tempOffset: 0.5, humOffset: null });
    await d.offsetCalibration!.set({ tempOffset: null, humOffset: -1 });
    expect(await d.offsetCalibration!.read()).toEqual({ tempOffset: 0.5, humOffset: -1 });
    await d.offsetCalibration!.unset();
    expect(await d.offsetCalibration!.read()).toEqual({ tempOffset: null, humOffset: null });
  });
});

describe('fake device: XML-like recording (docs/xml-protocol.md, not seen on hardware)', () => {
  it('keeps each recording with its own start and interval', async () => {
    const d = await connect('xmlLike', true);
    await d.setClock(T0);
    d.measure = (t) => [(t.getTime() - T0.getTime()) / 60_000, 50];
    await d.startLoggingNow();
    d.advanceTo(at(2));
    await d.stopLoggingNow();
    await d.setInterval(300);
    d.advanceTo(at(10));
    d.pressButton(); // the default start trigger is the button
    d.advanceTo(at(20));

    const recs = await d.listRecordings();
    const channels = { temperature: true, humidity: true };
    expect(recs).toEqual([
      { number: 1, start: T0, intervalSeconds: 60, channels, startedBy: 'computer', stoppedBy: 'computer', sampleCount: 3, timesReconstructed: false },
      { number: 2, start: at(10), intervalSeconds: 300, channels, startedBy: 'button', stoppedBy: 'stillRecording', sampleCount: 3, timesReconstructed: false },
    ]);
    const samples = await download(d);
    expect(samples.map((s) => [s.recording, s.index])).toEqual([[1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [2, 3]]);
    expect(samples.at(-1)).toMatchObject({ timestamp: at(20), temperature: 20, humidity: 50 });
  });

  it('the clock triggers start and stop at their times', async () => {
    const d = await connect('xmlLike');
    await d.setClock(T0);
    const setting = { start: { button: false, clock: true, powerOn: false }, stop: { button: false, clock: true }, startTime: at(10), stopTime: at(13) };
    await d.triggers!.set(setting);
    expect(await d.triggers!.read()).toEqual(setting);

    d.advanceTo(at(60)); // both times passed in one step
    const [rec] = await d.listRecordings();
    expect([rec.start, rec.startedBy, rec.stoppedBy, rec.sampleCount]).toEqual([at(10), 'clock', 'clock', 4]);
    expect((await d.readLive()).isLogging).toBe(false);
    // The settings summary has no start time without a start mode (the clock trigger is in triggers).
    expect((await readLoggingConfig(d)).scheduledStart).toBeNull();
  });

  it('a clock trigger needs its time', async () => {
    const d = await connect('xmlLike');
    const none = { button: false, clock: false };
    await expect(d.triggers!.set({ start: { button: false, clock: true, powerOn: false }, stop: none, startTime: null, stopTime: null })).rejects.toThrow(RangeError);
    await expect(d.triggers!.set({ start: { button: true, clock: false, powerOn: false }, stop: { button: false, clock: true }, startTime: null, stopTime: null })).rejects.toThrow(RangeError);
  });

  it('the button and power-on follow the triggers', async () => {
    const d = await connect('xmlLike');
    await d.triggers!.set({ start: { button: false, clock: false, powerOn: true }, stop: { button: true, clock: false }, startTime: null, stopTime: null });
    d.pressButton();
    expect((await d.readLive()).isLogging).toBe(false);
    d.powerOn();
    expect((await d.readLive()).isLogging).toBe(true);
    d.pressButton();
    expect((await d.readLive()).isLogging).toBe(false);
    const [rec] = await d.listRecordings();
    expect([rec.startedBy, rec.stoppedBy]).toEqual(['powerOn', 'button']);
  });

  it('memory full stops across recordings and refuses a start', async () => {
    const d = new FakeLoggerDevice('xmlLike', { profile: { ...xmlLikeProfile(false), maxSamples: 5 } });
    await d.connect();
    d.addRecording(T0, 60, [[1, null], [2, null]]);
    await d.startLoggingNow();
    d.advanceTo(new Date(d.now.getTime() + 3600_000));
    const recs = await d.listRecordings();
    expect([recs[1].sampleCount, recs[1].stoppedBy]).toEqual([3, 'memoryFull']);
    expect(await d.readStoredSampleCount()).toBe(5);
    await expect(d.startLoggingNow()).rejects.toThrow(RefusedError);
  });

  it('erase empties the memory and is refused while recording', async () => {
    const d = await connect('xmlLike');
    d.addRecording(T0, 60, [[1, null]]);
    await d.startLoggingNow();
    await expect(d.erase!.run()).rejects.toThrow(RefusedError);
    await d.stopLoggingNow();
    await d.erase!.run();
    expect(await d.listRecordings()).toEqual([]);
    expect(await download(d)).toEqual([]);
  });

  it('the low-battery flag reads and clears', async () => {
    const d = await connect('xmlLike');
    d.batteryLow = true;
    expect(await d.lowBattery!.read()).toBe(true);
    expect((await d.readLive()).battery).toEqual({ kind: 'lowFlag', low: true });
    await d.lowBattery!.clear();
    expect(await d.lowBattery!.read()).toBe(false);
    expect((await d.readLive()).battery).toEqual({ kind: 'lowFlag', low: false });
  });

  it('the display MIN / MAX default to the live value', async () => {
    const d = await connect('xmlLike', true);
    d.temperature = 4.25;
    d.humidity = 60;
    expect(await d.displayMinMax!.read()).toEqual({ tempMin: 4.25, tempMax: 4.25, humMin: 60, humMax: 60 });
    d.displayValues = { tempMin: -1, tempMax: 12.5, humMin: 40, humMax: 80 };
    expect(await d.displayMinMax!.read()).toEqual({ tempMin: -1, tempMax: 12.5, humMin: 40, humMax: 80 });
  });

  it('the alarm reset works while recording', async () => {
    const d = await connect('xmlLike');
    await d.startLoggingNow();
    d.alarms = { tempAboveMax: false, tempBelowMin: true, humAboveMax: false, humBelowMin: false };
    await d.resetAlarms();
    expect((await d.readLive()).alarms.tempBelowMin).toBe(false);
  });
});
