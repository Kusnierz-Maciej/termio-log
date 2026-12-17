// In-memory fake logger for Demo mode and tests. Mirrors TermioLog.Hal/Transport/MockTransport.cs:
// a register bank answering functions 3/6/16 with CRC-valid replies, plus the reg-144 stream.
// Like the firmware, single writes to the control registers 80–83 act on reg 0's low byte (start
// mode, recording, wrap-around); reg 0 can still be set directly to fake any state. Time moves
// only when asked (advanceTo): then the mock starts a scheduled recording and records samples.

import * as C from './codec';
import { maxSamplesFor } from './logger-device';
import { crc16 } from './modbus';
import { Reg } from './reg';
import type { ByteTransport } from './transport';

export class MockTransport implements ByteTransport {
  readonly registers: Uint16Array;
  private rx: number[] = [];
  private tx: number[] = [];
  isOpen = false;

  /** Largest function-16 write accepted; the real logger ignores longer frames (no reply). */
  maxRegistersPerWrite = 4;
  /** Stored log records (two words each) served by the reg-144 stream. */
  readonly logRecords: [number, number][] = [];
  /** Records per stream batch; the tested logger returns 62. */
  streamBatchSize = 62;
  /** Serve the next N stream batches (pointer advances) but lose the reply. */
  dropNextStreamReplies = 0;
  /** Pause before answering each stream batch, so a download takes time (Demo shows its progress). */
  streamDelayMs = 0;
  /** Lose the next N request frames (no reply). */
  dropNextFrames = 0;
  /** Addresses a register read may not touch: answered with Modbus exception 2 (illegal address). */
  readonly illegalAddresses = new Set<number>();
  /** Optional rule for which register reads are accepted; refused ones get exception 2. */
  acceptRead: ((address: number, count: number) => boolean) | null = null;

  /** Most samples the memory holds; null = the model's (maxSamplesFor, reg 17). */
  capacity: number | null = null;
  /**
   * What the logger measures at a time, as the two words of a stored record. Default: the live
   * reading (regs 15–16; temperature-only models store the second word as 0).
   */
  measure: ((time: Date) => [number, number]) | null = null;
  /** Samples of this recording dropped by wrap-around. */
  private overwritten = 0;

  constructor(registerCount = 1024) {
    this.registers = new Uint16Array(registerCount);
  }

  load(start: number, ...values: number[]) {
    this.registers.set(values, start);
  }

  syncWriteIndexToRecords() {
    this.setPackedIndex(Reg.WriteIndex, this.logRecords.length);
  }

  /**
   * Let the logger's time run to `time` (regs 1–4, a naive date). In start mode 2 a recording
   * starts when the clock passes the set start time (regs 5–8). While recording, sample n is
   * measured at start time + interval × (n − 1), as the download reconstructs it; when the memory
   * is full, the oldest is overwritten (wrap bit set) or the recording stops.
   */
  advanceTo(time: Date) {
    const before = this.tryDate(Reg.Clock);
    this.load(Reg.Clock, ...C.encodeDateTime(time));
    const state = this.registers[Reg.State];
    const at = this.tryDate(Reg.StartTime);
    if ((state & 0x3) === 2 && !(state & Reg.StateLogging) && at && before && before < at && at <= time)
      this.beginRecording(false);
    this.recordDueSamples(time);
  }

  /** The button on the logger: starts a recording in start mode 0, when none is running. */
  pressButton() {
    const state = this.registers[Reg.State];
    if ((state & 0x3) === 0 && !(state & Reg.StateLogging)) this.beginRecording(true);
  }

  async open() {
    this.isOpen = true;
  }
  async close() {
    this.isOpen = false;
  }
  purge() {
    this.rx = [];
    this.tx = [];
  }

  async write(frame: Uint8Array) {
    if (this.dropNextFrames > 0) {
      this.dropNextFrames--;
      return;
    }
    this.rx.push(...frame);
    // The reply is ready when write() returns, so the client never waits past its read timeout.
    if (this.streamDelayMs > 0 && isStreamRead(this.rx)) await new Promise((r) => setTimeout(r, this.streamDelayMs));
    this.handle();
  }

  async readByte(): Promise<number> {
    return this.tx.length ? this.tx.shift()! : -1;
  }

  private handle() {
    const rx = this.rx;
    if (rx.length < 8) return;
    const [slave, fn] = rx;
    const addr = (rx[2] << 8) | rx[3];
    const count = (rx[4] << 8) | rx[5];
    switch (fn) {
      case 3:
        if (addr === Reg.LogStream && count === 0) {
          const batch = this.streamBatch(slave);
          if (this.dropNextStreamReplies > 0) this.dropNextStreamReplies--;
          else this.respond(batch);
        } else if (
          Array.from({ length: count }, (_, i) => addr + i).some((a) => this.illegalAddresses.has(a)) ||
          (this.acceptRead && !this.acceptRead(addr, count))
        ) {
          this.respond([slave, 0x83, 2]);
        } else {
          const body = [slave, 3, count * 2];
          for (let i = 0; i < count; i++) {
            const w = this.registers[addr + i] ?? 0;
            body.push(w >> 8, w & 0xff);
          }
          this.respond(body);
        }
        break;
      case 6:
        if (addr < this.registers.length) this.registers[addr] = count;
        this.applyControlWrite(addr, count);
        this.respond(rx.slice(0, 6));
        break;
      case 16: {
        if (rx.length < 9 + count * 2) return;
        if (count <= this.maxRegistersPerWrite) {
          for (let i = 0; i < count; i++) this.registers[addr + i] = (rx[7 + i * 2] << 8) | rx[8 + i * 2];
          this.respond([slave, 16, rx[2], rx[3], rx[4], rx[5]]);
        }
        break;
      }
    }
    this.rx = [];
  }

  /**
   * Firmware behaviour of the control registers (register-map.md, "Control registers"): regs 80
   * and 81 set start-mode bits 0 and 1, reg 83 the wrap-around bit 3. A write to reg 80 or 81 also
   * ends a running recording, whatever started it and even when it writes the mode already set
   * (tested on a TERMIO 15, 2026-12-17). Reg 82 = 1 starts a recording only in start mode 1 (From
   * computer) and only when none is running: it sets bit 2, clears the alarm arrows (high byte) and
   * resets the write index (no samples stored). Reg 82 = 0 stops a recording only in start mode 1:
   * one started by the button runs on. The stored samples stay.
   */
  private applyControlWrite(addr: number, value: number) {
    let state = this.registers[Reg.State];
    const bit = (b: number, on: boolean) => (on ? state | b : state & ~b);
    switch (addr) {
      case Reg.StartModeBit0:
        state = bit(0x0001, value !== 0) & ~Reg.StateLogging;
        break;
      case Reg.StartModeBit1:
        state = bit(0x0002, value !== 0) & ~Reg.StateLogging;
        break;
      case Reg.WrapAround:
        state = bit(0x0008, value !== 0);
        break;
      case Reg.Logging:
        if (value === 0) {
          if ((state & 0x3) === 1) state = bit(Reg.StateLogging, false);
        }
        else if ((state & 0x3) === 1 && !(state & Reg.StateLogging)) {
          this.beginRecording(true);
          return;
        }
        break;
      default:
        return;
    }
    this.registers[Reg.State] = state;
  }

  /**
   * A new recording: bit 2 set, arrows cleared, memory emptied. Started now (from the computer or
   * the button) it takes the clock as its start time; a scheduled one keeps its set time.
   */
  private beginRecording(fromClock: boolean) {
    const r = this.registers;
    r[Reg.State] = (r[Reg.State] & 0x00ff) | Reg.StateLogging;
    this.logRecords.length = 0;
    this.overwritten = 0;
    this.syncWriteIndexToRecords();
    if (fromClock) r.copyWithin(Reg.StartTime, Reg.Clock, Reg.Clock + 4);
  }

  private recordDueSamples(time: Date) {
    const r = this.registers;
    const state = r[Reg.State];
    const start = this.tryDate(Reg.StartTime);
    if (!(state & Reg.StateLogging) || !start || time < start) return;
    const intervalMs = C.decodeInterval([r[Reg.Interval], r[Reg.Interval + 1]]) * 1000;
    if (intervalMs <= 0) return;
    const capacity = this.capacity ?? maxSamplesFor(r[Reg.DeviceType]);
    const wrap = (state & 0x0008) !== 0;

    let recorded = this.logRecords.length + this.overwritten;
    let due = Math.floor((time.getTime() - start.getTime()) / intervalMs) + 1;
    if (!wrap) due = Math.min(due, capacity);
    else if (due - recorded > capacity) {
      // More than a memory's worth: only the last `capacity` samples survive.
      this.overwritten += this.logRecords.length + (due - recorded - capacity);
      this.logRecords.length = 0;
      recorded = due - capacity;
    }
    for (let n = recorded; n < due; n++) this.logRecords.push(this.measureAt(new Date(start.getTime() + intervalMs * n)));
    if (this.logRecords.length > capacity) this.overwritten += this.logRecords.splice(0, this.logRecords.length - capacity).length;
    if (!wrap && this.logRecords.length >= capacity) r[Reg.State] = state & ~Reg.StateLogging;
    this.syncWriteIndexToRecords();
  }

  private measureAt(time: Date): [number, number] {
    if (this.measure) return this.measure(time);
    const r = this.registers;
    return [r[Reg.LiveTempHum], r[Reg.DeviceType] >> 8 === 0x02 ? r[Reg.LiveTempHum + 1] : 0];
  }

  /** The date in regs address..address+3, or null when they hold no valid date (e.g. all zero). */
  private tryDate(address: number): Date | null {
    const w = Array.from(this.registers.subarray(address, address + 4));
    const [month, day, hour, minute, second] = [w[1] >> 8, w[1] & 0xff, w[2] >> 8, w[2] & 0xff, w[3] >> 8];
    if (w[0] === 0 || hour > 23 || minute > 59 || second > 59) return null;
    const d = C.decodeDateTime(w);
    return d.getUTCMonth() + 1 === month && d.getUTCDate() === day ? d : null;
  }

  /** Serve a batch from readIndex (1-based) and advance it, like the device. */
  private streamBatch(slave: number): number[] {
    const readIndex = this.getPackedIndex(Reg.ReadIndex);
    const from = Math.max(readIndex, 1) - 1;
    const n = Math.min(Math.max(this.logRecords.length - from, 0), this.streamBatchSize);
    const body = [slave, 3, n * 4];
    for (const [w0, w1] of this.logRecords.slice(from, from + n)) body.push(w0 >> 8, w0 & 0xff, w1 >> 8, w1 & 0xff);
    this.setPackedIndex(Reg.ReadIndex, from + n + 1);
    return body;
  }

  private getPackedIndex(address: number): number {
    const w0 = this.registers[address];
    const w1 = this.registers[address + 1];
    return ((w0 >> 8) << 16) | ((w0 & 0xff) << 8) | (w1 >> 8);
  }

  private setPackedIndex(address: number, index: number) {
    this.registers[address] = (((index >> 16) & 0xff) << 8) | ((index >> 8) & 0xff);
    this.registers[address + 1] = ((index & 0xff) << 8) | (this.registers[address + 1] & 0xff);
  }

  private respond(body: number[]) {
    const crc = crc16(body);
    this.tx.push(...body, crc & 0xff, crc >> 8);
  }
}

/** A read of the log stream (reg 144, count 0): one download batch. */
const isStreamRead = (rx: number[]) => rx.length >= 8 && rx[1] === 3 && ((rx[2] << 8) | rx[3]) === Reg.LogStream && ((rx[4] << 8) | rx[5]) === 0;
