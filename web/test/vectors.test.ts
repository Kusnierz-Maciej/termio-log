// Shared vectors (repo testdata/), also read by the C# tests: both ports must agree on them.
import { describe, expect, it } from 'vitest';
import vectors from '../../testdata/protocol-vectors.json';
import * as C from '../src/hal/codec';
import { createLoggerDevice } from '../src/hal/logger-device';
import { ModbusClient, buildRequest, crc16, toHex } from '../src/hal/modbus';
import { MemoryFullPolicy, wentAboveMax, wentBelowMin } from '../src/hal/models';
import { formatDate, formatRoundTrip } from '../src/hal/time';
import type { HidTransport } from '../src/hal/transport';

const bytes = (hex: string) => hex.split(' ').map((h) => parseInt(h, 16));

describe('shared protocol vectors', () => {
  it.each(vectors.crc)('CRC of $bytes', (v) => expect(crc16(bytes(v.bytes))).toBe(v.crc));

  it.each(vectors.tempHum)('temp/hum $value <-> $raw', (v) => {
    expect(C.encodeTempHum(v.value)).toBe(v.raw);
    expect(C.decodeTempHum(v.raw)).toBeCloseTo(v.value, 5);
  });

  it.each(vectors.bcd)('BCD $bcd = $value', (v) => expect(C.bcdToInt(v.bcd)).toBe(v.value));

  it.each(vectors.battery)('battery $raw = $percent %', (v) => expect(C.decodeBatteryPercent(v.raw)).toBe(v.percent));

  it.each(vectors.correction)('correction $raw = $value', (v) => {
    const decoded = C.decodeCorrection(v.raw);
    if (v.value === null) expect(decoded).toBeNull();
    else {
      expect(decoded).toBeCloseTo(v.value, 5);
      expect(C.encodeCorrection(v.raw, v.value)).toBe(v.raw);
    }
  });

  it('poll request matches the captured frame', () => {
    expect(toHex(buildRequest([0xff, 3, 0, 0, 0, 0x1d]))).toBe(vectors.pollExchange.request);
  });

  it('captured poll reply decodes to the expected device state', async () => {
    const p = vectors.pollExchange;
    const reply = bytes(p.response);
    const block1: number[] = [];
    for (let i = 0; i < 29; i++) block1.push((reply[3 + i * 2] << 8) | reply[4 + i * 2]);

    // A device that answers any read of regs 0..28 from the captured reply, zeros elsewhere.
    const device = await createLoggerDevice(new ModbusClient(new ReplayTransport(block1)));
    const d = p.decoded;
    const live = await device.readLive();
    const config = await device.readLoggingConfig();
    const thresholds = await device.readThresholds();

    expect(live.stateWord).toBe(d.stateWord);
    expect(config.startMode).toBe(d.startMode);
    expect(config.memoryFull === MemoryFullPolicy.Overwrite).toBe(d.memoryFullOverwrite);
    expect(config.isLogging).toBe(d.isLogging);
    expect(wentAboveMax(live)).toBe(d.wentAboveMax);
    expect(wentBelowMin(live)).toBe(d.wentBelowMin);
    expect(formatRoundTrip(await device.readClock())).toBe(d.clock + '.0000000');
    expect(formatRoundTrip(config.scheduledStart!)).toBe(d.scheduledStart + '.0000000');
    expect(config.intervalSeconds).toBe(d.intervalSeconds);
    expect(await device.readStoredSampleCount()).toBe(d.storedSamples);
    expect(live.temperature).toBeCloseTo(d.temperature, 5);
    expect(device.info.deviceType).toBe(d.deviceType);
    expect(thresholds.tempMin).toBeCloseTo(d.tempMin, 5);
    expect(thresholds.tempMax).toBeCloseTo(d.tempMax, 5);
    expect(device.info.firmwareVersion).toBe(d.firmwareVersion);
    expect(live.batteryPercent).toBe(d.batteryPercent);
    expect(formatDate(device.info.productionDate!)).toBe(d.productionDate);
    expect(device.info.isActivated).toBe(d.isActivated);
  });
});

/** Answers function-3 reads from a fixed register image (read-only). */
class ReplayTransport implements HidTransport {
  isOpen = true;
  private out: number[] = [];
  constructor(private readonly regs: number[]) {}
  async open() {}
  async close() {}
  purge() {
    this.out = [];
  }
  async write(frame: Uint8Array) {
    const addr = (frame[2] << 8) | frame[3];
    const count = (frame[4] << 8) | frame[5];
    const body = [1, 3, count * 2];
    for (let i = 0; i < count; i++) {
      const w = this.regs[addr + i] ?? 0;
      body.push(w >> 8, w & 0xff);
    }
    const crc = crc16(body);
    this.out = [...body, crc & 0xff, crc >> 8];
  }
  async readByte() {
    return this.out.length ? this.out.shift()! : -1;
  }
}
