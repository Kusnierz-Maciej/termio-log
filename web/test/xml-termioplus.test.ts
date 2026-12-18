// @vitest-environment happy-dom
// The XML device on the files of a real TERMIOPLUS (testdata/xml-termioplus-1301126), served by the
// byte-level mock. Mirrors XmlTermioplusTests.cs. happy-dom for DOMParser.
import { describe, expect, it } from 'vitest';
import { storedText } from '../src/format';
import { RefusedError } from '../src/hal/logger-device';
import { AlarmMode, MemoryFullPolicy, type Sample } from '../src/hal/models';
import { naive } from '../src/hal/time';
import { XmlLoggerDevice, XmlPaths } from '../src/hal/xml-device';
import { InfoTree } from '../src/hal/xml-files';
import { XmlTransferCancelledError, XmodemCommandClient } from '../src/hal/xmodem';
import { termioplusFile, termioplusMock } from './termioplus-mock';

async function connected(reuseMs = 0) {
  const mock = termioplusMock();
  const device = new XmlLoggerDevice(new XmodemCommandClient(mock, { replyTimeoutMs: 5, commandRetries: 1 }), reuseMs);
  await device.connect();
  mock.commands.length = 0;
  return { device, mock };
}

describe('XML device on a real TERMIOPLUS’s files', () => {
  it('the identity and the profile come from the tree', async () => {
    const { device } = await connected();
    expect(device.info).toMatchObject({ modelName: 'TPlogA1', firmwareText: '1.4.2', firmwareVersion: 0x012a, serialNumber: '1301126', hasHumidity: true });
    expect(device.profile).toMatchObject({
      interval: { minSeconds: 15, maxSeconds: 30 * 86400, stepSeconds: 15 }, // it would take 0
      liveRefreshSeconds: 15,
      nameMaxBytes: 31,
      thresholds: { temperature: { min: -40, max: 125 }, humidity: { min: 0, max: 100 } },
      samplesPerRecord: 126, // recsize 252 values, two per sample
      maxSamples: 127 * 126, // the manual's 16,000
    });
  });

  it('an empty memory is 0 samples and a used record counts in full', async () => {
    const { device, mock } = await connected();
    expect(await device.readStoredSampleCount()).toBe(0); // reccnt is 127 all the same
    mock.setValues([['status/logger/free_records', 125]]);
    expect(await device.readStoredSampleCount()).toBe(252);
    expect(storedText(252, device.profile)).toBe('up to 252 samples');
    expect(storedText(0, device.profile)).toBe('0 samples');
  });

  it('the recordings have their own times and both channels', async () => {
    const { device } = await connected();
    const samples: Sample[] = [];
    for await (const s of device.download()) samples.push(s);
    expect(samples[0]).toEqual({ recording: 1, index: 1, timestamp: naive(2026, 12, 18, 14, 43, 0), temperature: 23.25, humidity: 51.766 });
    expect(samples[3]).toEqual({ recording: 2, index: 1, timestamp: naive(2026, 12, 18, 14, 43, 45), temperature: 23.221, humidity: 52.562 });
    const recordings = await device.listRecordings();
    expect(recordings.map((r) => [r.sampleCount, r.startedBy, r.stoppedBy])).toEqual([
      [3, 'computer', 'computer'],
      [1, 'computer', 'computer'],
    ]);
  });

  it('the changing values leave the rest of the tree', () => {
    const tree = InfoTree.parse(termioplusFile('tree.xml'));
    const now = tree.with(InfoTree.parse(termioplusFile('changes.xml')));
    expect(now.time(XmlPaths.clock)).toEqual(naive(2012, 2, 2, 19, 31, 21));
    expect(now.enum(XmlPaths.logMode)?.name).toBe('Circular');
  });

  it('the latched alarms are read per channel', async () => {
    const { device, mock } = await connected();
    expect(Object.values((await device.readLive()).alarms).some(Boolean)).toBe(false);
    mock.setValues([
      ['status/sensor0/alarm/max', true],
      ['status/sensor1/alarm/min', true],
    ]);
    expect((await device.readLive()).alarms).toEqual({ tempAboveMax: true, tempBelowMin: false, humAboveMax: false, humBelowMin: true });
  });

  it('the flash on alarm is written and read back', async () => {
    const { device, mock } = await connected();
    expect(await device.alarmFlash!.read()).toBe(false); // as delivered
    mock.treeChanges.length = 0;
    await device.alarmFlash!.set(true);
    expect(mock.treeChanges).toHaveLength(1);
    expect(await device.alarmFlash!.read()).toBe(true);
    await device.alarmFlash!.set(false);
    expect(await device.alarmFlash!.read()).toBe(false);
  });

  it('memory full and alarm mode are written and read back', async () => {
    const { device, mock } = await connected();
    expect(await device.memoryFull!.read()).toBe(MemoryFullPolicy.Overwrite);
    await device.memoryFull!.set(MemoryFullPolicy.Stop);
    expect(await device.memoryFull!.read()).toBe(MemoryFullPolicy.Stop);

    expect(await device.alarmMode!.read()).toEqual({ temperature: AlarmMode.Off, humidity: AlarmMode.Off });
    mock.treeChanges.length = 0;
    await device.alarmMode!.set({ temperature: AlarmMode.Always, humidity: null }); // humidity kept
    expect(mock.treeChanges).toHaveLength(1);
    expect(await device.alarmMode!.read()).toEqual({ temperature: AlarmMode.Always, humidity: AlarmMode.Off });

    await device.startLoggingNow();
    await expect(device.alarmMode!.set({ temperature: AlarmMode.Off, humidity: null })).rejects.toBeInstanceOf(RefusedError);
  });

  it('an interval off the step is refused before anything is sent', async () => {
    const { device, mock } = await connected();
    await expect(device.setInterval(20)).rejects.toThrow(RangeError);
    await expect(device.setInterval(0)).rejects.toThrow(RangeError);
    expect(mock.commands).toEqual([]);
    await device.setInterval(45);
    expect(await device.readInterval()).toBe(45);
  });

  it('a lock from a recording ends with it', async () => {
    const free = '<var name="logduration" type="timeduration"><prop name="locked">f</prop>';
    const locked = free.replace('>f<', '>t<');
    const { device, mock } = await connected();
    mock.files.set('a', mock.files.get('a')!.replace(free, locked));
    mock.setValues([['status/logger/state', 2]]);
    await device.readLive(); // the session sees the lock
    await expect(device.setInterval(30)).rejects.toBeInstanceOf(RefusedError);
    expect(mock.treeChanges).toEqual([]);
    mock.files.set('a', mock.files.get('a')!.replace(locked, free)); // stopped, e.g. with the button
    await device.setInterval(30);
    expect(await device.readInterval()).toBe(30);
  });

  it('firmware 1.4.2 erases with e', async () => {
    const { device, mock } = await connected();
    await device.erase.run();
    expect(mock.erased).toEqual(['e']);
  });

  it('counts down to the next multiple of 15 s on its clock, recording or not', async () => {
    const { device, mock } = await connected();
    mock.setValues([['status/device/time', naive(2026, 12, 18, 14, 43, 52)]]);
    expect(device.measurementCountdown!.steady).toBe(true);
    expect(await device.measurementCountdown!.secondsToNext(false, 60)).toBe(8);
    expect(await device.measurementCountdown!.secondsToNext(true, 60)).toBe(8);
  });

  it('values asked for together come from one read, but the clock and a change ask the logger', async () => {
    const { device, mock } = await connected(60_000);
    await device.readLive();
    await device.readStoredSampleCount();
    await device.displayMinMax.read();
    expect(mock.commands).toEqual(['d']);
    await device.readClock();
    await device.resetAlarms();
    await device.readLive();
    expect(mock.commands).toEqual(['d', 'd', 'A', 'd']);
  });

  it('a cancelled read is done again', async () => {
    const { device, mock } = await connected();
    mock.cancelTransfers = 2;
    expect((await device.readLive()).temperature).toBe(22.997);
    expect(mock.commands).toEqual(['d', 'd', 'd']);
    mock.cancelTransfers = 100;
    await expect(device.readLive()).rejects.toBeInstanceOf(XmlTransferCancelledError);
  });

  it('a rejected change says why, and a transfer error is sent again', async () => {
    const { device, mock } = await connected();
    mock.rejectChange = true;
    await expect(device.setName('x')).rejects.toThrow(/xml ERR_VARLOCKED/);
    expect(mock.treeChanges).toEqual([]);
    mock.rejectChange = true;
    mock.errorsText = '<errors><module name="xmodem" type="enum"><err>ERR_TIME</err></module></errors>';
    await device.setName('Fridge');
    expect(await device.readName()).toBe('Fridge');
  });
});
