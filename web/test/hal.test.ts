// Mirrors src/TermioLog.Hal.Tests: codec, Modbus client, device round trips, calibration and
// thresholds, alarms, download and the link test, against the in-memory MockTransport.
import { describe, expect, it } from 'vitest';
import * as C from '../src/hal/codec';
import { linkVerdict, runLinkTest } from '../src/hal/link-test';
import { LoggerDevice, RefusedError, createLoggerDevice, maxSamplesFor } from '../src/hal/logger-device';
import { MockTransport } from '../src/hal/mock-transport';
import { ModbusClient, ModbusError, buildRequest } from '../src/hal/modbus';
import { MemoryFullPolicy, StartMode, inRange, isContinuous, rangeForTimes, sampleTime } from '../src/hal/models';
import { Reg } from '../src/hal/reg';
import { naive } from '../src/hal/time';
import type { ByteTransport } from '../src/hal/transport';
import { createDemoTransport, tickDemo } from '../src/app/demo';

function mockUnit(deviceType = 0x0310) {
  const mock = new MockTransport();
  mock.registers[Reg.DeviceType] = deviceType;
  mock.load(Reg.Clock, 2026, 0x0c04, 0x1008, 0x2400);
  return mock;
}

async function connect(mock: MockTransport) {
  return createLoggerDevice(new ModbusClient(mock));
}

describe('codec', () => {
  it('packs words and longs', () => {
    expect(C.makeWord(0x12, 0x34)).toBe(0x1234);
    expect(C.makeLong(0x1234, 0x5678)).toBe(0x12345678);
    expect(C.hiWord(0x12345678)).toBe(0x1234);
    expect(C.loWord(0x12345678)).toBe(0x5678);
  });

  it('decodes the production and activation dates in the vendor layout', () => {
    expect(C.decodeProductionDate(0xaa20, 0x1903, 0x13bb)).toEqual(naive(2019, 3, 13));
    expect(C.decodeActivationDate(0xcc19, 0x0313)).toEqual(naive(2019, 3, 13));
  });

  it.each([
    [0x0000, 0x0000, 0x0000],
    [0xffff, 0xffff, 0xffff],
    [0x0020, 0x1913, 0x0100],
  ])('invalid production date %#  is null, not an exception', (a, b, c) => {
    expect(C.decodeProductionDate(a, b, c)).toBeNull();
  });

  it('correction encode keeps the high byte and rounds to the nearest tenth', () => {
    expect(C.encodeCorrection(0xab00, 1.2)).toBe(0xab8c);
    expect(C.decodeCorrection(C.encodeCorrection(0, -0.7))).toBeCloseTo(-0.7, 5);
    expect(() => C.encodeCorrection(0, 10.1)).toThrow(RangeError);
  });

  it('name round-trips through UTF-8 words, up to 44 bytes', () => {
    expect(C.decodeName(C.encodeName('Lodówka 2'))).toBe('Lodówka 2');
    expect(C.nameByteCount('ąę')).toBe(4);
  });

  it('packed index round-trips and keeps the low byte of the second word', () => {
    const [w0, w1] = C.encodePackedIndex(70000, 0x5a);
    expect(C.decodePackedIndex([w0, w1])).toBe(70000);
    expect(w1 & 0xff).toBe(0x5a);
  });
});

describe('Modbus client', () => {
  it('splits a long write into chunks the device accepts', async () => {
    const mock = new MockTransport();
    const values = Array.from({ length: 22 }, (_, i) => i + 1);
    await new ModbusClient(mock).writeMultipleRegisters(Reg.Name, values);
    expect(Array.from(mock.registers.subarray(Reg.Name, Reg.Name + 22))).toEqual(values);
  });

  it('resends a dropped frame', async () => {
    const mock = new MockTransport();
    mock.registers[5] = 0xbeef;
    mock.dropNextFrames = 1;
    expect(await new ModbusClient(mock).readHoldingRegisters(5, 1)).toEqual([0xbeef]);
  });

  it('gives up after the retries are used', async () => {
    const mock = new MockTransport();
    mock.dropNextFrames = 3;
    await expect(new ModbusClient(mock).readHoldingRegisters(0, 1)).rejects.toBeInstanceOf(ModbusError);
  });
});

describe('Modbus client: replies to another request', () => {
  it('a read reply of the wrong size (another program polling the logger) is rejected and retried', async () => {
    const mock = new MockTransport();
    mock.load(0, 0x1111, 0x2222);
    // A one-register reply, as for another program's request, arrives before ours.
    let stray = true;
    const transport: ByteTransport = {
      get isOpen() {
        return mock.isOpen;
      },
      open: () => mock.open(),
      close: () => mock.close(),
      purge: () => mock.purge(),
      write: (f) => mock.write(f),
      readByte: async () => {
        if (stray) {
          stray = false;
          (mock as unknown as { tx: number[] }).tx.unshift(...strayReply);
        }
        return mock.readByte();
      },
    };
    const strayReply = Array.from(buildRequest([0xff, 3, 2, 0x06, 0x00]));
    const frames: string[] = [];
    const client = new ModbusClient(transport, {}, (f) => frames.push(`${f.direction}${f.ok === false ? `: ${f.error}` : ''}`));
    expect(await client.readHoldingRegisters(0, 2)).toEqual([0x1111, 0x2222]);
    expect(frames.some((f) => f.includes('Reply for another request (2 bytes, wanted 4)'))).toBe(true);
  });
});

describe('device', () => {
  it('selects the humidity variant for type 0x02xx only', async () => {
    expect((await connect(mockUnit(0x0201))).hasHumidity).toBe(true);
    expect((await connect(mockUnit(0x0310))).hasHumidity).toBe(false);
  });

  it('clock, name and interval round-trip', async () => {
    const d = await connect(mockUnit());
    const t = naive(2027, 1, 2, 3, 4, 5);
    await d.setClock(t);
    expect(await d.readClock()).toEqual(t);
    await d.setName('Fridge');
    expect(await d.readName()).toBe('Fridge');
    await d.setInterval(300);
    expect((await d.readLoggingConfig()).intervalSeconds).toBe(300);
  });

  it('start mode sets the vendor register bits', async () => {
    const mock = mockUnit();
    const d = await connect(mock);
    await d.setStart(StartMode.Scheduled, naive(2027, 1, 1, 8));
    expect([mock.registers[Reg.StartModeBit0], mock.registers[Reg.StartModeBit1]]).toEqual([0, 2]);
    expect(C.decodeDateTime(Array.from(mock.registers.subarray(Reg.StartTime, Reg.StartTime + 4)))).toEqual(naive(2027, 1, 1, 8));
  });

  it('decodes start mode, logging and wrap from reg 0', async () => {
    const mock = mockUnit();
    mock.registers[Reg.State] = 0x000d; // mode 1, logging, overwrite
    const c = await (await connect(mock)).readLoggingConfig();
    expect(c.startMode).toBe(StartMode.FromComputer);
    expect(c.isLogging).toBe(true);
    expect(c.memoryFull).toBe(MemoryFullPolicy.Overwrite);
  });

  it('start now switches to FromComputer and writes reg 82; stop writes the start mode back', async () => {
    const mock = mockUnit(); // reg 0 = 0: button mode
    const d = await connect(mock);
    await d.startLoggingNow();
    expect(mock.registers[Reg.StartModeBit0]).toBe(1);
    expect(mock.registers[Reg.Logging]).toBe(1);
    mock.registers[Reg.StartModeBit0] = 0xffff; // to see the stop write them
    mock.registers[Reg.StartModeBit1] = 0xffff;
    await d.stopLoggingNow();
    // Reg 82 = 0 stops only in From computer mode; a start-mode write ends any recording.
    expect(mock.registers[Reg.Logging]).toBe(1);
    expect([mock.registers[Reg.StartModeBit0], mock.registers[Reg.StartModeBit1]]).toEqual([1, 0]);
    expect((await d.readLive()).isLogging).toBe(false);
  });

  it('capacity estimate uses the model constant and the interval', async () => {
    const d = await connect(mockUnit());
    const c = d.estimateCapture(
      { startMode: StartMode.Scheduled, scheduledStart: naive(2026, 1, 1), intervalSeconds: 60, memoryFull: MemoryFullPolicy.Stop, isLogging: false },
      100,
    );
    expect(c.maxSamples).toBe(32000);
    expect(c.remainingSamples).toBe(31900);
    expect(c.estimatedEnd).toEqual(new Date(naive(2026, 1, 1).getTime() + 32000 * 60_000));
    expect(maxSamplesFor(0x9999)).toBe(32000);
    // Temperature + humidity models (0x02xx): 16000 pairs, from the TERMIOPLUS datasheet.
    expect(maxSamplesFor(0x0210)).toBe(16000);
    expect(maxSamplesFor(0x0200)).toBe(16000);
    const o = d.estimateCapture({ startMode: StartMode.Button, scheduledStart: null, intervalSeconds: 60, memoryFull: MemoryFullPolicy.Overwrite, isLogging: false }, 0);
    expect(isContinuous(o)).toBe(true);
    expect(o.estimatedEnd).toBeNull();
  });
});

describe('calibration and thresholds', () => {
  it('saving changes only the low byte of reg 300; unset returns it to 0xFFFF', async () => {
    const mock = mockUnit();
    mock.registers[Reg.TempCorrection] = 0xffff;
    mock.registers[Reg.HumCorrection] = 0xffff;
    const d = await connect(mock);
    await d.setCalibration({ tempOffset: -2.5, humOffset: 1 });
    expect(mock.registers[Reg.TempCorrection]).toBe(0xff67);
    expect(mock.registers[Reg.HumCorrection]).toBe(0xffff); // temp-only unit never writes humidity
    await d.unsetCalibration();
    expect(mock.registers[Reg.TempCorrection]).toBe(0xffff);
  });

  it('a null offset leaves that register untouched; a humidity unit saves both', async () => {
    const mock = mockUnit(0x0201);
    mock.load(Reg.TempCorrection, 0x1180, 0x2280);
    const d = await connect(mock);
    await d.setCalibration({ tempOffset: null, humOffset: 0.5 });
    expect(mock.registers[Reg.TempCorrection]).toBe(0x1180);
    expect(mock.registers[Reg.HumCorrection]).toBe(0x2285);
  });

  it('thresholds round-trip on a humidity unit', async () => {
    const d = await connect(mockUnit(0x0201));
    await d.setThresholds({ tempMin: -5.5, tempMax: 8, humMin: 30, humMax: 70.5 });
    expect(await d.readThresholds()).toEqual({ tempMin: -5.5, tempMax: 8, humMin: 30, humMax: 70.5 });
  });

  it('a temperature-only unit keeps the stored humidity bits', async () => {
    const mock = mockUnit();
    mock.load(Reg.LowerThreshold, ...C.encodeTempHumPair(1, 33.3));
    const d = await connect(mock);
    await d.setThresholds({ tempMin: 2, tempMax: 9, humMin: null, humMax: null });
    const [w0, w1] = mock.registers.subarray(Reg.LowerThreshold, Reg.LowerThreshold + 2);
    expect(C.decodeTempHumPair(w0, w1)).toEqual({ temp: 2, hum: 33.3 });
  });

  it('thresholds cannot change while recording, nor be out of range or crossed', async () => {
    const mock = mockUnit();
    const d = await connect(mock);
    await expect(d.setThresholds({ tempMin: 5, tempMax: 1, humMin: null, humMax: null })).rejects.toBeInstanceOf(RangeError);
    await expect(d.setThresholds({ tempMin: -100.1, tempMax: 1, humMin: null, humMax: null })).rejects.toBeInstanceOf(RangeError);
    mock.registers[Reg.State] = Reg.StateLogging;
    await expect(d.setThresholds({ tempMin: 1, tempMax: 5, humMin: null, humMax: null })).rejects.toBeInstanceOf(RefusedError);
  });
});

describe('device profile', () => {
  it('temperature-only logger: Modbus limits, capacity from the device type', async () => {
    const p = (await connect(mockUnit(0x0310))).profile;
    expect(p).toEqual({
      line: 'modbus',
      channels: { temperature: true, humidity: false },
      resolution: { temperature: 0.1, humidity: null },
      interval: { minSeconds: 1, maxSeconds: 0xffffff },
      thresholds: { temperature: { min: -100, max: 300 }, humidity: null },
      nameMaxBytes: 44,
      battery: 'percent',
      liveRefreshSeconds: 30,
      maxSamples: 32000,
      multipleRecordings: false,
    });
  });

  it('humidity logger: humidity resolution and limits, 16000 samples', async () => {
    const p = (await connect(mockUnit(0x0210))).profile;
    expect(p.channels.humidity).toBe(true);
    expect(p.resolution.humidity).toBe(0.1);
    expect(p.thresholds.humidity).toEqual({ min: 0, max: 100 });
    expect(p.maxSamples).toBe(16000);
  });

  it('the capture estimate uses the profile capacity', async () => {
    const d = await connect(mockUnit(0x0210));
    const c = d.estimateCapture({ startMode: StartMode.Button, scheduledStart: null, intervalSeconds: 60, memoryFull: MemoryFullPolicy.Stop, isLogging: false }, 0);
    expect(c.maxSamples).toBe(d.profile.maxSamples);
  });

  it('value ranges are inclusive and refuse NaN', () => {
    const r = { min: -100, max: 300 };
    expect([-100, 300, -100.1, NaN].map((v) => inRange(r, v))).toEqual([true, true, false, false]);
  });
});

describe('alarms', () => {
  it('decodes the arrows and the recording bit from reg 0', async () => {
    const mock = mockUnit();
    mock.registers[Reg.State] = 0x0604;
    const live = await (await connect(mock)).readLive();
    expect([live.alarms.tempAboveMax, live.alarms.tempBelowMin, live.isLogging]).toEqual([true, true, true]);
  });

  it('keeps the raw state word on the Modbus device, for diagnostics', async () => {
    const mock = mockUnit();
    mock.registers[Reg.State] = 0x1a0d;
    const d = await connect(mock);
    expect(await d.readStateWord()).toBe(0x1a0d);
    expect((await d.readLive()).alarms).toEqual({ tempAboveMax: false, tempBelowMin: true, humAboveMax: true, humBelowMin: true });
  });

  it('reports the battery as a percentage', async () => {
    const mock = mockUnit();
    mock.registers[Reg.BatteryStatus] = 0x4b00;
    expect((await (await connect(mock)).readLive()).battery).toEqual({ kind: 'percent', percent: 75 });
  });

  it('reset clears only the high byte of reg 0, and is refused while recording', async () => {
    const mock = mockUnit();
    mock.registers[Reg.State] = 0x060a;
    const d = await connect(mock);
    await d.resetAlarms();
    expect(mock.registers[Reg.State]).toBe(0x000a);
    mock.registers[Reg.State] = 0x0604;
    await expect(d.resetAlarms()).rejects.toBeInstanceOf(RefusedError);
  });
});

describe('download', () => {
  /** The logger records n samples: temperature i/10 °C. */
  function store(mock: MockTransport, n: number) {
    for (let i = 0; i < n; i++) mock.logRecords.push(C.encodeTempHumPair(i / 10, 0));
    mock.syncWriteIndexToRecords();
  }
  function withRecords(n: number) {
    const mock = mockUnit();
    store(mock, n);
    mock.load(Reg.StartTime, 2026, 0x0c01, 0x0000, 0x0000);
    mock.load(Reg.Interval, ...C.encodeInterval(60));
    return mock;
  }
  async function all(d: LoggerDevice) {
    const out = [];
    for await (const s of d.download()) out.push(s);
    return out;
  }

  it('downloads every sample across batches, in order, with timestamps', async () => {
    const samples = await all(await connect(withRecords(150)));
    expect(samples).toHaveLength(150);
    expect(samples.map((s) => s.index)).toEqual(Array.from({ length: 150 }, (_, i) => i + 1));
    expect(samples[149].temperature).toBeCloseTo(14.9, 5);
    expect(samples[1].timestamp).toEqual(naive(2026, 12, 1, 0, 1));
  });

  it('puts every sample in recording 1', async () => {
    const samples = await all(await connect(withRecords(70)));
    expect(samples.every((s) => s.recording === 1)).toBe(true);
  });

  it('lists one recording, timed from the current settings', async () => {
    const d = await connect(withRecords(150));
    await d.setStart(StartMode.Scheduled);
    expect(await d.listRecordings()).toEqual([
      {
        number: 1,
        start: naive(2026, 12, 1),
        intervalSeconds: 60,
        channels: { temperature: true, humidity: false },
        startedBy: 'clock',
        stoppedBy: 'unknown',
        sampleCount: 150,
        timesReconstructed: true,
      },
    ]);
  });

  it('a running recording is still recording and started by its mode', async () => {
    const mock = withRecords(0);
    const d = await connect(mock);
    await d.startLoggingNow(); // from the computer
    store(mock, 10);
    const [r] = await d.listRecordings();
    expect([r.startedBy, r.stoppedBy]).toEqual(['computer', 'stillRecording']);
  });

  it('lists no recording when nothing is stored', async () => {
    expect(await (await connect(withRecords(0))).listRecordings()).toEqual([]);
  });

  it('recovers a lost batch reply by re-seeking, without skipping', async () => {
    const mock = withRecords(150);
    const d = await connect(mock);
    mock.dropNextStreamReplies = 1;
    const samples = await all(d);
    expect(samples.map((s) => s.index)).toEqual(Array.from({ length: 150 }, (_, i) => i + 1));
  });

  it('downloads only a range: seeks to its first sample, keeps the full download\'s indexes and times', async () => {
    const mock = withRecords(200);
    const d = await connect(mock);
    const progress: number[] = [];
    const out = [];
    for await (const s of d.download((p) => progress.push(p.total), undefined, { first: 70, last: 140 })) out.push(s);
    expect(out.map((s) => s.index)).toEqual(Array.from({ length: 71 }, (_, i) => i + 70));
    expect(out[0].temperature).toBeCloseTo(6.9, 5);
    expect(out[0].timestamp).toEqual(naive(2026, 12, 1, 1, 9));
    expect(progress.every((t) => t === 71)).toBe(true);
  });

  it('a range recovers a lost batch by re-seeking within it', async () => {
    const mock = withRecords(200);
    const d = await connect(mock);
    mock.dropNextStreamReplies = 1;
    const out = [];
    for await (const s of d.download(undefined, undefined, { first: 100, last: 200 })) out.push(s);
    expect(out.map((s) => s.index)).toEqual(Array.from({ length: 101 }, (_, i) => i + 100));
  });

  it('a range past the stored samples is cut to them', async () => {
    const out = [];
    for await (const s of (await connect(withRecords(50))).download(undefined, undefined, { first: 40, last: 999 })) out.push(s);
    expect(out.map((s) => s.index)).toEqual(Array.from({ length: 11 }, (_, i) => i + 40));
  });

  it('reads the plan from the current settings', async () => {
    const plan = await (await connect(withRecords(50))).readDownloadPlan();
    expect(plan).toEqual({ total: 50, start: naive(2026, 12, 1), intervalSeconds: 60 });
  });

  it('gives up after repeated batch failures', async () => {
    const mock = withRecords(150);
    const d = await connect(mock);
    mock.dropNextStreamReplies = 10;
    await expect(all(d)).rejects.toBeInstanceOf(ModbusError);
  });
});

describe('download range by time', () => {
  const plan = { total: 100, start: naive(2026, 12, 1), intervalSeconds: 60 };

  it('takes the samples timed within From and To, inclusive', () => {
    expect(rangeForTimes(plan, naive(2026, 12, 1, 0, 10), naive(2026, 12, 1, 0, 20))).toEqual({ first: 11, last: 21 });
  });

  it('rounds inward between samples', () => {
    expect(rangeForTimes(plan, naive(2026, 12, 1, 0, 10, 1), naive(2026, 12, 1, 0, 20, 59))).toEqual({ first: 12, last: 21 });
  });

  it('clamps to the stored samples', () => {
    expect(rangeForTimes(plan, naive(2026, 11, 30), naive(2026, 12, 2))).toEqual({ first: 1, last: 100 });
    expect(sampleTime(plan, 100)).toEqual(naive(2026, 12, 1, 1, 39));
  });

  it('is null when no sample is in range, To is before From, or nothing is stored', () => {
    expect(rangeForTimes(plan, naive(2026, 12, 1, 0, 10, 1), naive(2026, 12, 1, 0, 10, 59))).toBeNull();
    expect(rangeForTimes(plan, naive(2026, 12, 1, 0, 20), naive(2026, 12, 1, 0, 10))).toBeNull();
    expect(rangeForTimes(plan, naive(2026, 12, 2), naive(2026, 12, 3))).toBeNull();
    expect(rangeForTimes({ ...plan, total: 0 }, naive(2026, 11, 30), naive(2026, 12, 2))).toBeNull();
  });
});

describe('optional features', () => {
  // Mirrors FeatureTests.cs: the Modbus features are there and do what the device's own methods
  // do; the XML-line ones are null (docs/hal-split.md, "Optional features").

  it.each([0x0310, 0x0210])('a Modbus logger (type %s) has the Modbus features, not the XML ones', async (type) => {
    const d = await connect(mockUnit(type));
    expect(d.startMode).not.toBeNull();
    expect(d.memoryFull).not.toBeNull();
    expect(d.partialDownload).not.toBeNull();
    expect(d.captureEstimate).not.toBeNull();
    expect(d.offsetCalibration).not.toBeNull();
    expect(d.rawAccess?.kind).toBe('registers');
    expect([d.triggers, d.displayMinMax, d.erase, d.lowBattery]).toEqual([null, null, null, null]);
  });

  it('start mode writes the vendor bits and reads them back', async () => {
    const mock = mockUnit();
    const d = await connect(mock);
    const when = naive(2027, 1, 1, 8);
    await d.startMode.set(StartMode.Scheduled, when);
    expect([mock.registers[Reg.StartModeBit0], mock.registers[Reg.StartModeBit1]]).toEqual([0, 2]);
    expect(await d.startMode.read()).toEqual({ mode: StartMode.Scheduled, scheduledStart: when });
    await d.startMode.set(StartMode.Button);
    expect(await d.startMode.read()).toEqual({ mode: StartMode.Button, scheduledStart: null });
  });

  it('memory full writes reg 83 and reads reg 0 bit 3', async () => {
    const mock = mockUnit();
    const d = await connect(mock);
    await d.memoryFull.set(MemoryFullPolicy.Overwrite);
    expect(mock.registers[Reg.WrapAround]).toBe(1);
    mock.registers[Reg.State] = 0x0008;
    expect(await d.memoryFull.read()).toBe(MemoryFullPolicy.Overwrite);
    mock.registers[Reg.State] = 0x0000;
    expect(await d.memoryFull.read()).toBe(MemoryFullPolicy.Stop);
  });

  it('the capture estimate is the device estimate', async () => {
    const d = await connect(mockUnit(0x0210));
    const config = { startMode: StartMode.Scheduled, scheduledStart: naive(2026, 1, 1), intervalSeconds: 60, memoryFull: MemoryFullPolicy.Stop, isLogging: false };
    expect(d.captureEstimate.estimate(config, 100)).toEqual(d.estimateCapture(config, 100));
  });

  it('offset calibration round-trips and unsets', async () => {
    const mock = mockUnit(0x0210);
    mock.load(Reg.TempCorrection, 0xffff, 0xffff);
    const cal = (await connect(mock)).offsetCalibration;
    await cal.set({ tempOffset: 1.5, humOffset: -0.5 });
    const read = await cal.read();
    expect([read.tempOffset, read.humOffset]).toEqual([1.5, -0.5]);
    await cal.unset();
    const unset = await cal.read();
    expect([unset.tempOffset, unset.humOffset]).toEqual([null, null]);
  });

  it('raw access reads holding registers', async () => {
    const mock = mockUnit();
    mock.load(300, 0x1234, 0xabcd);
    expect(await (await connect(mock)).rawAccess.readRegisters(300, 2)).toEqual([0x1234, 0xabcd]);
  });

  it('partial download: the plan, and a range with the full download\'s indexes and times', async () => {
    const mock = mockUnit();
    for (let i = 0; i < 150; i++) mock.logRecords.push(C.encodeTempHumPair(i / 10, 0));
    mock.syncWriteIndexToRecords();
    mock.load(Reg.StartTime, 2026, 0x0c01, 0x0000, 0x0000);
    mock.load(Reg.Interval, ...C.encodeInterval(60));
    const d = await connect(mock);
    expect(await d.partialDownload.readPlan()).toEqual({ total: 150, start: naive(2026, 12, 1), intervalSeconds: 60 });
    const progress: number[] = [];
    const out = [];
    for await (const s of d.partialDownload.download({ first: 70, last: 140 }, (p) => progress.push(p.total))) out.push(s);
    expect(out.map((s) => s.index)).toEqual(Array.from({ length: 71 }, (_, i) => i + 70));
    expect(out[0].timestamp).toEqual(naive(2026, 12, 1, 1, 9));
    expect(progress.every((t) => t === 71)).toBe(true);
  });
});

describe('link test', () => {
  it('a healthy link passes every read', async () => {
    const steps = await runLinkTest(new MockTransport(), 3);
    expect(linkVerdict(steps)).toBe('ok');
  });

  it('a silent device is reported as no reply', async () => {
    const mock = new MockTransport();
    mock.dropNextFrames = 1000;
    expect(linkVerdict(await runLinkTest(mock, 3))).toBe('noReply');
  });

  it('long replies losing bytes are reported as byte loss', async () => {
    expect(linkVerdict(await runLinkTest(new TruncatingTransport(20), 3))).toBe('losesBytes');
  });

  it('uses no retries, so a single drop is visible', async () => {
    const mock = new MockTransport();
    mock.dropNextFrames = 1;
    const steps = await runLinkTest(mock, 3);
    expect(steps[0].attempts.map((a) => a.outcome)).toEqual(['noReply', 'ok', 'ok']);
  });
});

/** Delivers at most `limit` bytes of each reply, like the Apple Silicon byte loss. */
class TruncatingTransport implements ByteTransport {
  private readonly inner = new MockTransport();
  private delivered = 0;
  constructor(private readonly limit: number) {}
  get isOpen() {
    return true;
  }
  async open() {}
  async close() {}
  purge() {
    this.delivered = 0;
    this.inner.purge();
  }
  write(frame: Uint8Array) {
    return this.inner.write(frame);
  }
  async readByte() {
    if (this.delivered >= this.limit) return -1;
    const b = await this.inner.readByte();
    if (b >= 0) this.delivered++;
    return b;
  }
}

describe('countdown to the next measurement (as read on the TERMIO 15)', () => {
  it.each([
    // recording, interval, regs 35-37, seconds
    [false, 300, [0x0000, 0x0800, 0x0701], 7], // idle: reg 37
    [true, 10, [0x0000, 0x0a00, 0x1401], 10], // up to 30 s: the next sample; reg 37 stands still
    [true, 30, [0x0000, 0x1e00, 0x1101], 30],
    [true, 31, [0x0000, 0x1f00, 0x0101], 1], // above: reg 37, every 15 s
    [true, 300, [0x0001, 0x2c00, 0x0701], 7], // over 255 s too
  ])('recording %s at %i s', async (recording, interval, regs, seconds) => {
    const mock = mockUnit();
    mock.load(Reg.SampleCountdown, ...regs);
    const d = await connect(mock);
    expect(await d.measurementCountdown!.secondsToNext(recording, interval)).toBe(seconds);
  });

  it('the demo recording every 5 min counts down to a measurement every 15 s', async () => {
    const mock = createDemoTransport();
    const d = await connect(mock);
    await d.setInterval(300);
    await d.startLoggingNow();
    tickDemo(mock);
    const left = await d.measurementCountdown!.secondsToNext(true, 300);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left).toBeLessThanOrEqual(15);
    // The next sample's countdown does not fit one byte: both words are used.
    expect(C.decodeInterval([mock.registers[35], mock.registers[36]])).toBeGreaterThan(255);
  });
});

describe('demo loggers', () => {
  it('Demo defaults to temperature + humidity: type 0x02xx, humidity live, in thresholds and samples', async () => {
    const mock = createDemoTransport();
    tickDemo(mock);
    const d = await connect(mock);
    expect(d.info.hasHumidity).toBe(true);
    expect(d.info.deviceType >> 8).toBe(0x02);
    const live = await d.readLive();
    expect(live.humidity).toBeGreaterThan(40);
    expect(live.humidity).toBeLessThan(70);
    expect(await d.readThresholds()).toEqual({ tempMin: 0, tempMax: 10, humMin: 30, humMax: 70 });
    const samples = [];
    for await (const s of d.download()) samples.push(s);
    expect(samples).toHaveLength(1440);
    expect(samples.every((s) => s.humidity !== null && s.humidity >= 0 && s.humidity <= 100)).toBe(true);
    // The warm spell (door open) takes humidity above its upper threshold.
    expect(Math.max(...samples.map((s) => s.humidity!))).toBeGreaterThan(70);
  });

  it('the temperature-only demo is the tested unit: type 0x0310, no humidity anywhere', async () => {
    const mock = createDemoTransport('temp');
    tickDemo(mock);
    const d = await connect(mock);
    expect(d.info.deviceType).toBe(0x0310);
    expect(d.info.hasHumidity).toBe(false);
    expect((await d.readLive()).humidity).toBeNull();
    expect(await d.readThresholds()).toEqual({ tempMin: 0, tempMax: 10, humMin: null, humMax: null });
    for await (const s of d.download()) expect(s.humidity).toBeNull();
  });

  it('the demo records after a start, with its own readings', async () => {
    const mock = createDemoTransport();
    const d = await connect(mock);
    await d.startLoggingNow();
    expect(mock.logRecords).toHaveLength(0);
    const clock = await d.readClock();
    mock.advanceTo(new Date(clock.getTime() + 2 * 60_000));
    const samples = [];
    for await (const s of d.download()) samples.push(s);
    expect(samples.map((s) => s.timestamp)).toEqual([0, 1, 2].map((m) => new Date(clock.getTime() + m * 60_000)));
    expect(samples.every((s) => s.temperature > 2 && s.temperature < 7 && s.humidity! > 45 && s.humidity! < 65)).toBe(true);
  });

  it('humidity thresholds of the demo are written and read back', async () => {
    const d = await connect(createDemoTransport());
    await d.setThresholds({ tempMin: -2, tempMax: 8, humMin: 35.5, humMax: 65 });
    expect(await d.readThresholds()).toEqual({ tempMin: -2, tempMax: 8, humMin: 35.5, humMax: 65 });
  });
});

// The mock acts on reg 0 for writes to the control registers 80–83, as the firmware does
// (register-map.md, "Control registers"). Mirrors MockTransportTests.cs.
describe('MockTransport control registers', () => {
  function newMock(reg0 = 0) {
    const mock = new MockTransport();
    mock.registers[Reg.State] = reg0;
    return { mock, modbus: new ModbusClient(mock) };
  }
  function store(mock: MockTransport, n: number) {
    for (let i = 0; i < n; i++) mock.logRecords.push([0, 0]);
    mock.syncWriteIndexToRecords();
  }
  const writeIndex = (mock: MockTransport) => C.decodePackedIndex([mock.registers[Reg.WriteIndex], mock.registers[Reg.WriteIndex + 1]]);

  it('start mode and wrap writes set the low byte and keep the arrows', async () => {
    const { mock, modbus } = newMock(0x0600);
    await modbus.writeSingleRegister(Reg.StartModeBit0, 0);
    await modbus.writeSingleRegister(Reg.StartModeBit1, 2);
    await modbus.writeSingleRegister(Reg.WrapAround, 1);
    expect(mock.registers[Reg.State]).toBe(0x060a);
    await modbus.writeSingleRegister(Reg.StartModeBit0, 1);
    await modbus.writeSingleRegister(Reg.StartModeBit1, 0);
    await modbus.writeSingleRegister(Reg.WrapAround, 0);
    expect(mock.registers[Reg.State]).toBe(0x0601);
  });

  it('start in from-computer mode clears the arrows and the samples; stop keeps them', async () => {
    const { mock, modbus } = newMock(0x0609); // from computer, overwrite, ↑ and ↓ latched
    store(mock, 5);
    await modbus.writeSingleRegister(Reg.Logging, 1);
    expect(mock.registers[Reg.State]).toBe(0x000d);
    expect(mock.logRecords).toHaveLength(0);
    expect(writeIndex(mock)).toBe(0);
    store(mock, 3);
    await modbus.writeSingleRegister(Reg.Logging, 1); // already running: nothing changes
    expect(mock.logRecords).toHaveLength(3);
    await modbus.writeSingleRegister(Reg.Logging, 0);
    expect(mock.registers[Reg.State]).toBe(0x0009);
    expect(mock.logRecords).toHaveLength(3);
  });

  it.each([0x0600, 0x0602])('start is ignored unless in from-computer mode (reg 0 %s)', async (reg0) => {
    const { mock, modbus } = newMock(reg0);
    store(mock, 5);
    await modbus.writeSingleRegister(Reg.Logging, 1);
    expect(mock.registers[Reg.State]).toBe(reg0);
    expect(mock.logRecords).toHaveLength(5);
  });
});

// Time moves only through advanceTo. Mirrors the recording tests in MockTransportTests.cs.
describe('MockTransport recording', () => {
  const T0 = naive(2026, 12, 1, 8);
  const min = (n: number) => new Date(T0.getTime() + n * 60_000);

  /** A temperature-only logger at T0, 1-minute interval, that measures the minute / 10 °C. */
  async function recorder() {
    const mock = new MockTransport();
    mock.measure = (t) => [(C.encodeTempHum(t.getUTCMinutes() / 10) << 1) & 0xffff, 0];
    const d = new LoggerDevice(new ModbusClient(mock));
    await d.setClock(T0);
    await d.setInterval(60);
    return { d, mock };
  }
  async function all(d: LoggerDevice) {
    const out = [];
    for await (const s of d.download()) out.push(s);
    return out;
  }

  it('records a sample every interval from the start', async () => {
    const { d, mock } = await recorder();
    mock.measure = null; // the live reading
    mock.registers[Reg.LiveTempHum] = C.encodeTempHum(4.5) << 1;
    await d.startLoggingNow();
    expect(C.decodeDateTime(Array.from(mock.registers.subarray(Reg.StartTime, Reg.StartTime + 4)))).toEqual(T0); // start time = clock
    mock.advanceTo(new Date(min(2).getTime() + 30_000));
    mock.registers[Reg.LiveTempHum] = C.encodeTempHum(5) << 1;
    mock.advanceTo(min(3));
    const samples = await all(d);
    expect(samples.map((s) => s.timestamp)).toEqual([T0, min(1), min(2), min(3)]);
    expect(samples.map((s) => s.temperature)).toEqual([4.5, 4.5, 4.5, 5]);
    expect(await d.readClock()).toEqual(min(3));
    expect((await d.readLive()).isLogging).toBe(true);
  });

  it('without a recording time passes and nothing is stored', async () => {
    const { d, mock } = await recorder();
    mock.advanceTo(min(10));
    expect(mock.logRecords).toHaveLength(0);
    expect(await d.readClock()).toEqual(min(10));
  });

  it('a scheduled recording starts when the clock passes its time', async () => {
    const { d, mock } = await recorder();
    for (let i = 0; i < 4; i++) mock.logRecords.push([0, 0]); // an old recording
    mock.syncWriteIndexToRecords();
    await d.setStart(StartMode.Scheduled, min(5));
    mock.advanceTo(min(4));
    expect((await d.readLive()).isLogging).toBe(false);
    expect(mock.logRecords).toHaveLength(4);
    mock.advanceTo(min(7));
    expect((await d.readLive()).isLogging).toBe(true);
    const samples = await all(d);
    expect(samples.map((s) => s.timestamp)).toEqual([min(5), min(6), min(7)]);
    expect(samples.map((s) => s.temperature)).toEqual([0.5, 0.6, 0.7]);
    const [r] = await d.listRecordings();
    expect([r.startedBy, r.stoppedBy]).toEqual(['clock', 'stillRecording']);
  });

  it('stop ends a recording started by the button and keeps the start mode', async () => {
    const { d, mock } = await recorder();
    await d.setStart(StartMode.Button);
    mock.pressButton();
    mock.advanceTo(min(2));
    await d.stopLoggingNow();
    mock.advanceTo(min(5));
    expect((await d.readLive()).isLogging).toBe(false);
    expect((await d.readLoggingConfig()).startMode).toBe(StartMode.Button);
    expect(mock.logRecords).toHaveLength(3);
  });

  it('a button recording ignores reg 82 = 0 but ends on a start-mode write (as a TERMIO 15)', async () => {
    const { mock } = await recorder();
    mock.registers[Reg.State] = 0;
    mock.pressButton();
    const m = new ModbusClient(mock);
    await m.writeSingleRegister(Reg.Logging, 0);
    expect(mock.registers[Reg.State]).toBe(0x0004);
    await m.writeSingleRegister(Reg.StartModeBit0, 0); // the mode it already has
    expect(mock.registers[Reg.State]).toBe(0);
  });

  it('a passed scheduled time does not start again after a stop', async () => {
    const { d, mock } = await recorder();
    await d.setStart(StartMode.Scheduled, min(1));
    mock.advanceTo(min(2));
    await d.stopLoggingNow();
    mock.advanceTo(min(5));
    expect((await d.readLive()).isLogging).toBe(false);
    expect(mock.logRecords).toHaveLength(2);
  });

  it('full memory stops the recording when wrap is off', async () => {
    const { d, mock } = await recorder();
    mock.capacity = 5;
    await d.startLoggingNow();
    mock.advanceTo(min(9));
    expect((await d.readLive()).isLogging).toBe(false);
    expect((await all(d)).map((s) => s.temperature)).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
  });

  it('full memory starts over from empty when wrap is on', async () => {
    const { d, mock } = await recorder();
    mock.capacity = 5;
    await d.setMemoryFullPolicy(MemoryFullPolicy.Overwrite);
    await d.startLoggingNow();
    mock.advanceTo(min(6));
    mock.advanceTo(min(9));
    expect((await d.readLive()).isLogging).toBe(true);
    expect(await d.readStoredSampleCount()).toBe(5);
    mock.advanceTo(min(11)); // as the TERMIO 15 (2026-12-19): sample 11 is number 1 again
    expect((await all(d)).map((s) => [s.temperature, s.timestamp])).toEqual([
      [1, min(10)],
      [1.1, min(11)],
    ]);
  });

  it('wrap over several memories keeps only the last run', async () => {
    const { d, mock } = await recorder();
    mock.capacity = 3;
    await d.setMemoryFullPolicy(MemoryFullPolicy.Overwrite);
    await d.startLoggingNow();
    mock.advanceTo(min(1));
    mock.advanceTo(min(9));
    expect((await all(d)).map((s) => [s.temperature, s.timestamp])).toEqual([[0.9, min(9)]]);
  });

  it('the button starts a recording only in button mode', async () => {
    const { d, mock } = await recorder();
    await d.setStart(StartMode.FromComputer);
    mock.pressButton();
    expect((await d.readLive()).isLogging).toBe(false);
    await d.setStart(StartMode.Button);
    mock.advanceTo(min(3));
    mock.pressButton();
    mock.advanceTo(min(4));
    expect((await all(d)).map((s) => s.timestamp)).toEqual([min(3), min(4)]);
    expect((await d.listRecordings())[0].startedBy).toBe('button');
  });
});

describe('MockTransport stream delay (Demo download progress)', () => {
  it('pauses before each stream batch only, and the reply is ready when write returns', async () => {
    const mock = new MockTransport();
    for (let i = 0; i < 100; i++) mock.logRecords.push([0, 0]);
    mock.syncWriteIndexToRecords();
    mock.streamDelayMs = 40;
    const client = new ModbusClient(mock);
    let t = performance.now();
    await client.readHoldingRegisters(0, 1);
    expect(performance.now() - t).toBeLessThan(30);
    t = performance.now();
    expect((await client.readStream(144)).length).toBe(62 * 2);
    expect(performance.now() - t).toBeGreaterThanOrEqual(35);
  });
});
