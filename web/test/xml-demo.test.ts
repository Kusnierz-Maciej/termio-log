// @vitest-environment happy-dom
// The XML mock's simulation (clock, live values, recording into the data file) and the XML demo:
// the real XML device on that mock, as Demo mode runs it. Mirrored in
// src/TermioLog.Hal.Tests/XmlMockTransportTests.cs (simulation).
import { afterEach, describe, expect, it } from 'vitest';
import { createXmlDemo } from '../src/app/demo';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { naive } from '../src/hal/time';
import { XmlLoggerDevice } from '../src/hal/xml-device';
import { parseDataFile } from '../src/hal/xml-files';
import { xmlSampleMock } from '../src/hal/xml-samples';
import { XmodemCommandClient } from '../src/hal/xmodem';

const fast = { replyTimeoutMs: 5, commandRetries: 1 };
const T0 = naive(2026, 12, 17, 12, 0, 0);
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

/** A live sample mock with no recordings, measuring 4 °C plus a hundredth per second. */
function simulated() {
  const mock = xmlSampleMock(true);
  mock.recordings = [];
  mock.measure = (t) => [4 + (t.getTime() - T0.getTime()) / 100_000, null];
  mock.advanceTo(T0);
  return mock;
}

afterEach(() => resetSessionForTests());

describe('XML mock simulation', () => {
  it('advanceTo sets the clock and the live value, and keeps the MIN / MAX', () => {
    const mock = simulated();
    mock.advanceTo(at(60));
    const t = mock.tree;
    expect(t.time('status/device/time')).toEqual(at(60));
    expect(t.int('status/sensor0/value/aktual')).toBe(4600);
    expect(t.int('status/sensor0/value/min')).toBe(2310); // the tree's, lower than any measured
    expect(t.int('status/sensor0/value/max')).toBe(11080);
  });

  it('R records at the interval from the logger time; S ends it; the data file and counts follow', async () => {
    const mock = simulated();
    const device = new XmlLoggerDevice(new XmodemCommandClient(mock, fast));
    await device.connect();
    await device.startLoggingNow();
    mock.advanceTo(at(150)); // 1-min interval: samples at 0, 60, 120 s
    await device.stopLoggingNow();
    mock.advanceTo(at(300));
    const [r] = parseDataFile(mock.files.get('f')!);
    expect([r.start, r.intervalSeconds, r.startEvent, r.stopEvent]).toEqual([T0, 60, 'PC', 'PC']);
    expect(r.values).toEqual([4000, 4600, 5200]);
    expect(mock.tree.int('devinfo/logger/reccnt')).toBe(32000); // the memory's size, fixed
    expect(mock.tree.int('status/logger/free_records')).toBe(32000 - 3);
    expect(await device.readStoredSampleCount()).toBe(3);
  });

  it('a full memory stops the recording (EOM)', async () => {
    const mock = simulated();
    mock.capacity = 2;
    const device = new XmlLoggerDevice(new XmodemCommandClient(mock, fast));
    await device.connect();
    await device.startLoggingNow();
    mock.advanceTo(at(600));
    const [r] = parseDataFile(mock.files.get('f')!);
    expect([r.values.length, r.stopEvent]).toEqual([2, 'EOM']);
    expect((await device.readLive()).isLogging).toBe(false);
  });
});

describe('XML demo', () => {
  it('runs the real XML device over the XML mock', async () => {
    const { session } = useSession();
    await session.useDemo('xml');
    const device = await session.run(async (d) => d);
    expect(device).toBeInstanceOf(XmlLoggerDevice);
    expect(session.line).toBe('xml');
    expect(session.profile).toMatchObject({ line: 'xml', channels: { humidity: false }, maxSamples: 32000 });
    expect(session.info?.name).toBe('DEMO XML');
    const recordings = await session.run((d) => d.listRecordings());
    expect(recordings.map((r) => [r.sampleCount, r.intervalSeconds, r.startedBy])).toEqual([
      [1440, 60, 'button'],
      [48, 300, 'computer'],
    ]);
  });

  it('with humidity: a humidity channel, 16,000 samples, both values in the recordings', async () => {
    const { session } = useSession();
    await session.useDemo('xml-hum');
    expect(session.profile).toMatchObject({ channels: { humidity: true }, maxSamples: 16000 });
    expect((await session.readLive()).humidity).toEqual(expect.any(Number));
    const samples = [];
    for await (const s of await session.run(async (d) => d.download())) samples.push(s);
    expect(samples[0].humidity).toEqual(expect.any(Number));
  });

  it('lends its link to XML tools only: the Modbus tools are refused before sending', async () => {
    const { session } = useSession();
    await session.useDemo('xml');
    expect(await session.runRaw(async (t) => t.isOpen, undefined, 'xml')).toBe(true);
    await expect(session.runLinkTest(1)).rejects.toThrow(/logger with USB port/);
  });

  it('a start adds a third recording, timed from the logger clock', async () => {
    const mock = createXmlDemo();
    const device = new XmlLoggerDevice(new XmodemCommandClient(mock, fast));
    await device.connect();
    await device.startLoggingNow();
    mock.advanceTo(new Date(mock.time!.getTime() + 125_000));
    await device.stopLoggingNow();
    const r = (await device.listRecordings()).at(-1)!;
    expect([r.number, r.sampleCount, r.startedBy, r.stoppedBy]).toEqual([3, 3, 'computer', 'computer']);
  });
});
