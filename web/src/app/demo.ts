// Demo mode: a MockTransport seeded with the real 29-register reply captured from the tested unit
// (WebHID spike, 2026-12-05), a name, a serial and a day of samples. Changes stay in memory.

import { encodeTempHum, encodeTempHumPair } from '../hal/codec';
import { MockTransport } from '../hal/mock-transport';
import { Reg } from '../hal/reg';

export function createDemoTransport(): MockTransport {
  const mock = new MockTransport();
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
  // A day at one-minute steps: a fridge cycling around 4 °C, with one warm spell above 10 °C.
  for (let i = 0; i < 1440; i++) {
    const base = 4 + 1.5 * Math.sin(i / 25) + 0.3 * Math.sin(i / 3.7);
    const warm = i > 900 && i < 960 ? 7 * Math.sin(((i - 900) / 60) * Math.PI) : 0;
    const [w0, w1] = encodeTempHumPair(Math.round((base + warm) * 10) / 10, 0);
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
  const t = Date.now() / 1000;
  const temp = Math.round((4.5 + 1.2 * Math.sin(t / 30) + 0.2 * Math.sin(t / 4)) * 10) / 10;
  mock.registers[Reg.LiveTempHum] = (encodeTempHum(temp) << 1) & 0xffff;

  const r = mock.registers;
  const wasLogging = (r[Reg.State] & Reg.StateLogging) !== 0;
  const logging = r[Reg.Logging] !== 0;
  let state = (r[Reg.State] & 0xff00) | (r[Reg.StartModeBit0] & 1) | (r[Reg.StartModeBit1] & 2) | (logging ? 4 : 0) | (r[Reg.WrapAround] ? 8 : 0);
  if (logging && !wasLogging) {
    state &= 0x00ff;
    mock.logRecords.length = 0;
    mock.syncWriteIndexToRecords();
    r.set(r.subarray(Reg.Clock, Reg.Clock + 4), Reg.StartTime);
  }
  r[Reg.State] = state;
}

function setDemoClock(mock: MockTransport) {
  const n = new Date();
  mock.load(Reg.Clock, n.getFullYear(), ((n.getMonth() + 1) << 8) | n.getDate(), (n.getHours() << 8) | n.getMinutes(), n.getSeconds() << 8);
}
