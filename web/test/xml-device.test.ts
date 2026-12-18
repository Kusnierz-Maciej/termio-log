// @vitest-environment happy-dom
// The XML-line device against the byte-level mock in live mode (its tree follows the changes and
// commands), serving the synthetic files of testdata/xml-synthetic/. The real unit's
// files: xml-termioplus.test.ts.
// Mirrors XmlLoggerDeviceTests.cs. happy-dom for DOMParser.
import { describe, expect, it } from 'vitest';
import { RefusedError } from '../src/hal/logger-device';
import { MemoryFullPolicy, StartMode, type DownloadProgress, type Sample } from '../src/hal/models';
import { naive } from '../src/hal/time';
import { XmlLoggerDevice } from '../src/hal/xml-device';
import { dataFileXml } from '../src/hal/xml-files';
import type { XmlMockTransport } from '../src/hal/xml-mock-transport';
import { xmlSampleMock } from '../src/hal/xml-samples';
import { XmodemCommandClient } from '../src/hal/xmodem';

const fast = { replyTimeoutMs: 5, commandRetries: 1 };

async function connected(setup?: (mock: XmlMockTransport) => void) {
  const mock = xmlSampleMock(true);
  setup?.(mock);
  const device = new XmlLoggerDevice(new XmodemCommandClient(mock, fast));
  await device.connect();
  mock.commands.length = 0;
  return { device, mock };
}

/** The synthetic tree with a humidity sensor (sensor1) beside sensor0. */
function addHumidity(mock: XmlMockTransport) {
  mock.files.set(
    'a',
    mock.files
      .get('a')!
      .replace(
        '<node name="sensor0"><node name="value">',
        '<node name="sensor1"><node name="value"><var name="aktual" type="convertable">55500</var>' +
          '<var name="min" type="convertable">40000</var><var name="max" type="convertable">61200</var></node></node>' +
          '<node name="sensor0"><node name="value">',
      )
      .replace(
        '<node name="sensor0"><node name="alarm">',
        '<node name="sensor1"><node name="alarm"><var name="min" type="convertable"><prop name="min">0</prop><prop name="max">100000</prop>30000</var>' +
          '<var name="max" type="convertable"><prop name="min">0</prop><prop name="max">100000</prop>70000</var></node></node>' +
          '<node name="sensor0"><node name="alarm">',
      ),
  );
}

describe('XML logger device', () => {
  it('connect reads the configuration and the tree and builds the profile from them', async () => {
    const mock = xmlSampleMock(true);
    const device = new XmlLoggerDevice(new XmodemCommandClient(mock, fast));
    await device.connect();
    expect(mock.commands).toEqual(['c', 'a']);
    expect(device.isConnected).toBe(true);
    expect(device.info.name).toBe('Fridge 2');
    expect(device.info.serialNumber).toBe('000123456789');
    expect(device.info.firmwareVersion).toBe(0x012a); // 1.42, shown 1:42
    expect(device.info.hasHumidity).toBe(false);
    const p = device.profile;
    expect(p.line).toBe('xml');
    expect(p.channels).toEqual({ temperature: true, humidity: false });
    expect(p.resolution.temperature).toBeCloseTo(0.01, 6); // converter precision 2
    expect(p.interval).toEqual({ minSeconds: 1, maxSeconds: 30 * 86400, stepSeconds: 1 }); // logduration's min prop; no max: default
    expect(p.thresholds.temperature).toEqual({ min: -50, max: 300 }); // the alarm's min / max props
    expect(p.maxSamples).toBe(32000); // reccnt records of one sample
    expect(p.battery).toBe('lowFlag');
    expect(p.multipleRecordings).toBe(true);
  });

  it.each([
    ['<secs>0</secs><msecs>500</msecs>', false],
    ['<secs>1</secs><msecs>0</msecs>', false],
    ['<secs>2</secs><msecs>0</msecs>', true],
  ])('an interval step of %s: a countdown only above 1 s', async (step, counts) => {
    const { device } = await connected((mock) => {
      const tree = mock.files.get('a')!;
      const changed = tree.replace(/(<var name="logduration"[^>]*><prop name="step">.*?<mins>0<\/mins>)<secs>1<\/secs><msecs>0<\/msecs>/, `$1${step}`);
      expect(changed.includes(step)).toBe(true);
      mock.files.set('a', changed);
    });
    expect(device.measurementCountdown !== null).toBe(counts);
  });

  it('humidity comes from sensor1 in the tree', async () => {
    const { device } = await connected(addHumidity);
    expect(device.profile.channels.humidity).toBe(true);
    expect(device.profile.thresholds.humidity).toEqual({ min: 0, max: 100 });
    expect((await device.readLive()).humidity).toBe(55.5);
    expect(await device.readThresholds()).toEqual({ tempMin: 2, tempMax: 8, humMin: 30, humMax: 70 });
    expect(await device.displayMinMax.read()).toEqual({ tempMin: 2.31, tempMax: 11.08, humMin: 40, humMax: 61.2 });
  });

  it('live values come from the changing values', async () => {
    const { device, mock } = await connected();
    const live = await device.readLive();
    expect(mock.commands).toEqual(['d']);
    expect(live.temperature).toBe(4.375);
    expect(live.humidity).toBeNull();
    expect(live.isLogging).toBe(false);
    expect(live.battery).toEqual({ kind: 'lowFlag', low: false });
    expect(Object.values(live.alarms).some(Boolean)).toBe(false);
    expect(await device.readClock()).toEqual(naive(2026, 12, 17, 10, 15, 30));
    expect(await device.readStoredSampleCount()).toBe(7);
  });

  it('a change is one s per value, then the whole tree again', async () => {
    const { device, mock } = await connected();
    await device.setName('Fridge 3');
    expect(mock.commands).toEqual(['s', 'a']);
    expect(mock.treeChanges).toEqual([
      '<tploggerdata><node name="config"><node name="device"><var name="name" type="string">Fridge 3</var></node></node></tploggerdata>',
    ]);
    expect(await device.readName()).toBe('Fridge 3');
    expect(device.info.name).toBe('Fridge 3');
    await device.setInterval(300);
    expect(await device.readInterval()).toBe(300);
  });

  it('values outside the profile are refused before anything is sent', async () => {
    const { device, mock } = await connected();
    await expect(device.setName('x'.repeat(device.profile.nameMaxBytes + 1))).rejects.toThrow(RangeError);
    await expect(device.setInterval(0.5)).rejects.toThrow(RangeError);
    await expect(device.setThresholds({ tempMin: -60, tempMax: 8, humMin: null, humMax: null })).rejects.toThrow(RangeError);
    expect(mock.commands).toEqual([]);
  });

  it('the clock is written although the status node is locked', async () => {
    const { device, mock } = await connected();
    const at = naive(2026, 12, 18, 7, 0, 5);
    await device.setClock(at);
    expect(mock.treeChanges).toHaveLength(1);
    expect(mock.treeChanges[0]).toContain(
      '<var name="time" type="datetime"><year>2026</year><month>12</month><day>18</day><hour>7</hour><min>0</min><sec>5</sec></var>',
    );
    expect(await device.readClock()).toEqual(at);
  });

  it('only the thresholds that differ are sent, and never while recording', async () => {
    const { device, mock } = await connected();
    await device.setThresholds({ tempMin: 2, tempMax: 9.5, humMin: 40, humMax: 60 }); // humidity ignored: no sensor1
    expect(mock.treeChanges).toHaveLength(1);
    expect(mock.treeChanges[0]).toContain('<var name="max" type="convertable">9500</var>');
    expect(await device.readThresholds()).toEqual({ tempMin: 2, tempMax: 9.5, humMin: null, humMax: null });

    await device.startLoggingNow();
    await expect(device.setThresholds({ tempMin: 1, tempMax: 9.5, humMin: null, humMax: null })).rejects.toThrow(RefusedError);
    expect(mock.treeChanges).toHaveLength(1);
  });

  it('start and stop send R and S, and a stop clears the power-on trigger first', async () => {
    const { device, mock } = await connected();
    await device.startLoggingNow();
    expect((await device.readLive()).isLogging).toBe(true);

    await device.triggers.set({ start: { button: false, clock: false, powerOn: true }, stop: { button: true, clock: false }, startTime: null, stopTime: null });
    mock.commands.length = 0;
    mock.treeChanges.length = 0;
    await device.stopLoggingNow();
    expect(mock.commands).toEqual(['s', 'a', 'S', 'd']);
    expect(mock.treeChanges).toHaveLength(1);
    expect(mock.treeChanges[0]).toContain('<var name="devon" type="boolean">f</var>');
    expect((await device.readLive()).isLogging).toBe(false);

    await device.stopLoggingNow(); // power-on already off: only S
    expect(mock.treeChanges).toHaveLength(1);
  });

  it('the data file gives every recording and its samples', async () => {
    const { device, mock } = await connected();
    const reports: DownloadProgress[] = [];
    const samples: Sample[] = [];
    for await (const s of device.download((p) => reports.push(p))) samples.push(s);
    expect(samples).toHaveLength(7);
    expect(samples.map((s) => s.recording)).toEqual([1, 1, 1, 1, 2, 2, 2]);
    expect(samples[0]).toEqual({ recording: 1, index: 1, timestamp: naive(2026, 12, 14, 8, 0, 0), temperature: 4.5, humidity: null });
    expect(reports.at(-1)).toEqual({ read: 7, total: 7 });
    for (const r of reports.slice(0, -1)) expect(r.read).toBeLessThan(r.total);

    const recordings = await device.listRecordings();
    expect(mock.commands).toEqual(['f']); // served from the download
    expect(recordings.map((r) => r.sampleCount)).toEqual([4, 3, 0]);
    expect(recordings.every((r) => !r.timesReconstructed)).toBe(true);
    expect(recordings[1].stoppedBy).toBe('stillRecording');

    await device.startLoggingNow();
    mock.commands.length = 0;
    await device.listRecordings();
    expect(mock.commands).toEqual(['f']); // a start makes the list stale
  });

  it('triggers read and write the trigger flags and times', async () => {
    const { device, mock } = await connected();
    const t = await device.triggers.read();
    expect(t).toEqual({
      start: { button: true, clock: true, powerOn: false },
      stop: { button: true, clock: false },
      startTime: naive(2026, 12, 24, 8, 0, 0),
      stopTime: naive(2026, 12, 24, 17, 30, 0),
    });

    await expect(device.triggers.set({ ...t, start: { button: false, clock: false, powerOn: false }, stop: { button: false, clock: true }, stopTime: null })).rejects.toThrow(RangeError);
    expect(mock.commands).toEqual([]);

    const next = { start: { button: false, clock: true, powerOn: false }, stop: { button: false, clock: true }, startTime: naive(2026, 12, 25, 6, 0, 0), stopTime: t.stopTime };
    await device.triggers.set(next);
    expect(mock.treeChanges).toHaveLength(4); // start time, start button off, stop button off, stop clock on; the rest unchanged
    expect(mock.treeChanges[0]).toContain('start_time'); // the time before its trigger
    expect(await device.triggers.read()).toEqual(next);
  });

  it('alarms and the low-battery flag are cleared with a confirmed command', async () => {
    const { device, mock } = await connected((m) =>
      m.files.set('a', m.files.get('a')!.replace('<var name="lobatt_detected" type="boolean">f</var>', '<var name="lobatt_detected" type="boolean">t</var>')),
    );
    expect(await device.lowBattery.read()).toBe(true);
    await device.lowBattery.clear();
    await device.resetAlarms();
    expect(mock.confirmed).toEqual(['B', 'A']);
    expect(await device.lowBattery.read()).toBe(false);
  });

  it.each([
    ['1.42', 'e'],
    ['2.0', 'e'],
    ['1.41', 'D'],
  ])('erase on firmware %s sends %s (as LogSoft) and leaves no recordings', async (firmware, command) => {
    const { device, mock } = await connected((m) => {
      m.files.set('a', m.files.get('a')!.replace('>1.42</var>', `>${firmware}</var>`));
      m.recordings = [
        { number: 1, channels: { temperature: true, humidity: false }, start: naive(2026, 12, 1, 0, 0, 0), intervalSeconds: 60, startEvent: 'BTN', stopEvent: 'BTN', values: [4000, 4100] },
      ];
      m.files.set('f', dataFileXml(m.recordings));
      m.capacity = 32000;
    });
    expect(await device.listRecordings()).toHaveLength(1);
    await device.erase.run();
    expect(mock.erased).toEqual([command]);
    expect(await device.listRecordings()).toEqual([]);
    expect(await device.readStoredSampleCount()).toBe(0);
  });

  it('erase is refused while recording', async () => {
    const { device, mock } = await connected();
    await device.startLoggingNow();
    await expect(device.erase.run()).rejects.toBeInstanceOf(RefusedError);
    expect(mock.erased).toEqual([]);
  });

  it('features follow what the line can do', async () => {
    const { device } = await connected();
    expect(device.startMode).toBeNull();
    expect(device.memoryFull).not.toBeNull(); // config/logger/logmode
    expect(device.alarmMode).not.toBeNull();
    expect(device.partialDownload).toBeNull();
    expect(device.offsetCalibration).toBeNull();
    expect(device.erase).not.toBeNull(); // as LogSoft, checked on a TERMIOPLUS
    expect(device.measurementCountdown).toBeNull();
    expect(device.rawAccess.kind).toBe('tree');
    expect((await device.rawAccess.readTree()).string('config/device/name')).toBe('Fridge 2');
    const estimate = device.captureEstimate.estimate(
      { startMode: StartMode.FromComputer, scheduledStart: null, intervalSeconds: 60, memoryFull: MemoryFullPolicy.Stop, isLogging: false },
      7,
    );
    expect(estimate.remainingSamples).toBe(31993);
  });

  it('reads before connect say so', async () => {
    const device = new XmlLoggerDevice(new XmodemCommandClient(xmlSampleMock(true), fast));
    expect(device.profile.line).toBe('xml');
    expect(() => device.info).toThrow(/Not connected/);
    await expect(device.readName()).rejects.toThrow(/Not connected/);
  });
});
