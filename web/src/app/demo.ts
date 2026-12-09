// Demo mode: a MockTransport seeded with the real 29-register reply captured from the tested unit
// (WebHID spike, 2026-12-05), a name, a serial and a day of samples. Changes stay in memory.
//
// Two models: temperature only (the tested unit, type 0x0310), or temperature + humidity. The
// humidity model's device type is a stand-in: any 0x02xx means humidity (as in the vendor app);
// the real TERMIOPLUS value is not known yet.

import { encodeTempHum, encodeTempHumPair } from '../hal/codec';
import { MockTransport } from '../hal/mock-transport';
import { Reg } from '../hal/reg';

/** Which simulated logger Demo mode runs. */
export type DemoModel = 'temp' | 'temp-hum';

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

export function createDemoTransport(model: DemoModel = 'temp-hum'): MockTransport {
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
  // Control registers matching reg 0 (scheduled start, overwrite), mirrored by tickDemo.
  mock.load(Reg.StartModeBit0, 0, 2, 0, 1);
  setDemoClock(mock);
  return mock;
}

/**
 * Keep the demo alive: the clock follows this computer, the reading drifts, and the control
 * registers (80–83) act on reg 0 as on the device. A new recording clears the stored samples and
 * the alarm arrows; no new samples are recorded.
 */
export function tickDemo(mock: MockTransport) {
  setDemoClock(mock);
  const r = mock.registers;
  const wasLogging = (r[Reg.State] & Reg.StateLogging) !== 0;
  const logging = r[Reg.Logging] !== 0;
  if (logging && !wasLogging) recordingSince.set(mock, Math.floor(Date.now() / 1000));

  // Measure as the logger does: every 30 s (at :10 and :40) when not recording, only at each saved
  // sample while recording; the countdowns in regs 36/37 say how long until the next one.
  const now = Math.floor(Date.now() / 1000);
  const interval = Math.max(1, (((r[Reg.Interval] << 16) | r[Reg.Interval + 1]) >>> 8) || 60);
  let measuredAt: number;
  if (logging) {
    const since = recordingSince.get(mock) ?? now;
    const left = interval - ((now - since) % interval);
    if (interval <= 255) r[Reg.SampleCountdown] = left << 8;
    measuredAt = now - (interval - left);
  } else {
    const left = 30 - ((((now - 10) % 30) + 30) % 30);
    r[Reg.MeasureCountdown] = left << 8;
    measuredAt = now - (30 - left);
  }
  const temp = Math.round((4.5 + 1.2 * Math.sin(measuredAt / 300) + 0.2 * Math.sin(measuredAt / 40)) * 10) / 10;
  if (r[Reg.DeviceType] >> 8 === 0x02) {
    const rh = Math.round((55 + 5 * Math.sin(measuredAt / 420) + 0.8 * Math.sin(measuredAt / 55)) * 10) / 10;
    r.set(encodeTempHumPair(temp, rh), Reg.LiveTempHum);
  } else r[Reg.LiveTempHum] = (encodeTempHum(temp) << 1) & 0xffff;

  let state = (r[Reg.State] & 0xff00) | (r[Reg.StartModeBit0] & 1) | (r[Reg.StartModeBit1] & 2) | (logging ? 4 : 0) | (r[Reg.WrapAround] ? 8 : 0);
  if (logging && !wasLogging) {
    state &= 0x00ff;
    mock.logRecords.length = 0;
    mock.syncWriteIndexToRecords();
    r.set(r.subarray(Reg.Clock, Reg.Clock + 4), Reg.StartTime);
  }
  r[Reg.State] = state;
}

/** When each demo logger's recording started (seconds), for its sample countdown. */
const recordingSince = new WeakMap<MockTransport, number>();

function setDemoClock(mock: MockTransport) {
  const n = new Date();
  mock.load(Reg.Clock, n.getFullYear(), ((n.getMonth() + 1) << 8) | n.getDate(), (n.getHours() << 8) | n.getMinutes(), n.getSeconds() << 8);
}
