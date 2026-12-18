// Demo mode: a MockTransport seeded with the real 29-register reply captured from the tested unit
// (WebHID spike, 2026-12-05), a name, a serial and a day of samples. Changes stay in memory.
//
// Two models: temperature only (the tested unit, type 0x0310), or temperature + humidity. The
// humidity model's device type is a stand-in: any 0x02xx means humidity (as in the vendor app);
// the real TERMIOPLUS value is not known yet.

import { decodeDateTime, decodeInterval, encodeDateTime, encodeInterval, encodeTempHum, encodeTempHumPair } from '../hal/codec';
import { MockTransport } from '../hal/mock-transport';
import { Reg } from '../hal/reg';
import { naiveNow } from '../hal/time';
import { type XmlRecording, dataFileXml } from '../hal/xml-files';
import type { XmlMockTransport } from '../hal/xml-mock-transport';
import { withHumidity, xmlSampleMock } from '../hal/xml-samples';

/**
 * Which simulated logger Demo mode runs, by line and sensors: the Modbus device on the Modbus mock
 * (`temp`, `temp-hum`), or the XML device on the XML mock (`xml`, `xml-hum`): both the real device
 * code over a byte-level mock, the XML one as seen on a TERMIOPLUS and documented.
 */
export type DemoModel = 'temp' | 'temp-hum' | 'xml' | 'xml-hum';
export const DemoModels = ['temp', 'temp-hum', 'xml', 'xml-hum'] as const satisfies readonly DemoModel[];

/** The logger family of the Demo dialog. */
export type DemoLine = 'modbus' | 'xml';

/** The model for a family and sensors. */
export const demoModel = (line: DemoLine, humidity: boolean): DemoModel =>
  line === 'xml' ? (humidity ? 'xml-hum' : 'xml') : humidity ? 'temp-hum' : 'temp';

export const isXmlDemo = (m: DemoModel) => m === 'xml' || m === 'xml-hum';

/** How the toast and the dialog name a model. */
export function demoModelText(m: DemoModel): string {
  const sensors = m === 'temp' || m === 'xml' ? 'temperature only' : 'temperature and humidity';
  return isXmlDemo(m) ? `with USB port, ${sensors}` : `with docking station, ${sensors}`;
}

/**
 * Demo mode's XML logger: the real XML device (hal/xml-device.ts) over the byte-level XML mock in
 * live mode, on the synthetic files (testdata/xml-synthetic), temperature only like the TERMIO-1 /
 * -2, or with humidity. Two finished recordings, then idle; R records at the tree's interval.
 */
export function createXmlDemo(humidity = false): XmlMockTransport {
  const mock = xmlSampleMock(true);
  if (humidity) mock.files.set('a', withHumidity(mock.files.get('a')!));
  const now = naiveNow();
  const day = 86400_000;
  // Humidity rises a little as the fridge warms, to one decimal.
  const fridge = (t: Date): [number, number | null] => {
    const temp = fridgeTemp(t.getTime() / 1000);
    return [temp, humidity ? Math.round((55 + 4 * (temp - 4.5)) * 10) / 10 : null];
  };
  const recording = (number: number, start: Date, intervalSeconds: number, count: number, startEvent: string, stopEvent: string): XmlRecording => ({
    number,
    channels: { temperature: true, humidity },
    start,
    intervalSeconds,
    startEvent,
    stopEvent,
    values: Array.from({ length: count }, (_, i) => fridge(new Date(start.getTime() + i * intervalSeconds * 1000))).flatMap(([t, h]) =>
      humidity ? [Math.round(t * 1000), Math.round((h ?? 0) * 1000)] : [Math.round(t * 1000)],
    ),
  });
  // A day two days ago at 1 min (started and stopped by the button), an afternoon yesterday at 5 min.
  const start1 = new Date(Math.floor((now.getTime() - 2 * day) / 60_000) * 60_000);
  const start2 = new Date(start1.getTime() + day + 6 * 3600_000);
  mock.recordings = [recording(1, start1, 60, 1440, 'BTN', 'BTN'), recording(2, start2, 300, 48, 'PC', 'PC')];
  mock.files.set('f', dataFileXml(mock.recordings));
  mock.capacity = humidity ? 16000 : 32000;
  mock.measure = fridge;
  mock.setValues([
    ['config/device/name', 'DEMO XML'],
    ['status/device/alarm/lobatt_detected', true],
  ]);
  mock.advanceTo(now);
  return mock;
}

/** Keep the XML demo alive: its time follows this computer (once a second), so it records once started. */
export function tickXmlDemo(mock: XmlMockTransport) {
  const now = naiveNow();
  if (!mock.time || Math.floor(now.getTime() / 1000) !== Math.floor(mock.time.getTime() / 1000)) mock.advanceTo(now);
}

/** The demo fridge around 4.5 °C at a time (seconds), to two decimals as an XML logger sends. */
function fridgeTemp(at: number): number {
  return Math.round((4.5 + 1.2 * Math.sin(at / 300) + 0.2 * Math.sin(at / 40)) * 100) / 100;
}

/** Device type (reg 17) of the simulated temperature + humidity logger: high byte 0x02. */
export const DemoTempHumType = 0x0210;

/** Humidity thresholds of the humidity demo (%RH). */
const DemoHumMin = 30;
const DemoHumMax = 70;

/**
 * Pause per download batch of the demo logger: the day of samples (24 batches) then takes about
 * 3.6 s, so the download dialog's progress shows. Tests set it to 0 (test/setup.ts).
 */
export const demoTiming = { streamDelayMs: 150 };

export function createDemoTransport(model: 'temp' | 'temp-hum' = 'temp-hum'): MockTransport {
  const mock = new MockTransport();
  mock.streamDelayMs = demoTiming.streamDelayMs;
  const humid = model === 'temp-hum';
  // Config block 1 (regs 0..28): stopped, scheduled start, overwrite, 60 s interval, ↑ latched,
  // thresholds 0..10 °C, type 0x0310, firmware 286, battery 100 %, produced 2019-03-13.
  mock.load(0,
    0x040a, 0x07ea, 0x0c05, 0x131d, 0x3300, 0x07ea, 0x0c05, 0x0100,
    0x0000, 0x0000, 0x3c00, 0x0004, 0x5200, 0x0004, 0x5300, 0x02ac,
    0x0000, 0x0310, 0x0000, 0x0000, 0x0200, 0x0000, 0x011e, 0x6400,
    0x0037, 0x7120, 0x1903, 0x1300, 0xaa55);
  mock.load(Reg.Name, 0x4445, 0x4d4f); // "DEMO"
  mock.load(Reg.SerialNumber, 0x0000, 0x1234, 0x1903);
  mock.load(Reg.ActivationDate, 0x0019, 0x0313);
  mock.load(Reg.TempCorrection, 0xffff, 0xffff);
  if (humid) {
    mock.load(Reg.DeviceType, DemoTempHumType);
    // The warm spell also took humidity above its max: humidity's own ↑ is latched too.
    mock.registers[Reg.State] |= Reg.StateHumAboveMax;
    // Thresholds 0..10 °C and 30..70 %RH, packed as on the device.
    mock.load(Reg.LowerThreshold, ...encodeTempHumPair(0, DemoHumMin));
    mock.load(Reg.UpperThreshold, ...encodeTempHumPair(10, DemoHumMax));
  }
  // A day at one-minute steps: a fridge cycling around 4 °C, with one warm spell above 10 °C
  // (the door left open: humidity rises with it, above the upper humidity threshold).
  for (let i = 0; i < 1440; i++) {
    const base = 4 + 1.5 * Math.sin(i / 25) + 0.3 * Math.sin(i / 3.7);
    const spell = i > 900 && i < 960 ? Math.sin(((i - 900) / 60) * Math.PI) : 0;
    const rh = humid ? 55 + 6 * Math.sin(i / 40) + 1.5 * Math.sin(i / 5.3) + 25 * spell : 0;
    const [w0, w1] = encodeTempHumPair(Math.round((base + 7 * spell) * 10) / 10, Math.round(rh * 10) / 10);
    mock.logRecords.push([w0, w1]);
  }
  mock.syncWriteIndexToRecords();
  // Control registers matching reg 0 (scheduled start, overwrite), as last written.
  mock.load(Reg.StartModeBit0, 0, 2, 0, 1);
  mock.load(Reg.Clock, ...encodeDateTime(naiveNow()));
  mock.measure = (time) => demoReading(mock, time.getTime() / 1000);
  return mock;
}

/**
 * Keep the demo alive: the logger's time follows this computer (the mock then starts a scheduled
 * recording and records samples, as the device does) and the live reading drifts. Writes to the
 * control registers (80–83) act on reg 0 in the mock itself.
 */
export function tickDemo(mock: MockTransport) {
  const now = naiveNow();
  mock.advanceTo(now);
  const r = mock.registers;
  const logging = (r[Reg.State] & Reg.StateLogging) !== 0;

  // Measure as the logger does: every 30 s (at :10 and :40) when not recording; while recording only
  // at each saved sample up to a 30-s interval, every 15 s at a longer one. The countdowns in regs
  // 35-36 (next sample) and 37 (next measurement) say how long until the next one.
  const t = now.getTime() / 1000;
  const interval = Math.max(1, decodeInterval([r[Reg.Interval], r[Reg.Interval + 1]]) || 60);
  let measuredAt: number;
  if (logging) {
    const since = decodeDateTime(Array.from(r.subarray(Reg.StartTime, Reg.StartTime + 4))).getTime() / 1000;
    const left = interval - ((((t - since) % interval) + interval) % interval);
    r.set(encodeInterval(Math.floor(left)), Reg.SampleCountdown);
    const period = interval > 30 ? 15 : interval;
    const next = period - ((((t - since) % period) + period) % period);
    if (interval > 30) r[Reg.MeasureCountdown] = next << 8;
    measuredAt = t - (period - next);
  } else {
    const left = 30 - ((((t - 10) % 30) + 30) % 30);
    r[Reg.MeasureCountdown] = left << 8;
    measuredAt = t - (30 - left);
  }
  r.set(demoReading(mock, measuredAt), Reg.LiveTempHum);
}

/** What the demo logger measures at a time (seconds): a fridge around 4.5 °C, humidity around 55 %RH. */
function demoReading(mock: MockTransport, at: number): [number, number] {
  const temp = Math.round((4.5 + 1.2 * Math.sin(at / 300) + 0.2 * Math.sin(at / 40)) * 10) / 10;
  if (mock.registers[Reg.DeviceType] >> 8 !== 0x02) return [(encodeTempHum(temp) << 1) & 0xffff, 0];
  const rh = Math.round((55 + 5 * Math.sin(at / 420) + 0.8 * Math.sin(at / 55)) * 10) / 10;
  return encodeTempHumPair(temp, rh);
}
