// In-memory fake logger for Demo mode and tests. Mirrors TermioLog.Hal/Transport/MockTransport.cs:
// a register bank answering functions 3/6/16 with CRC-valid replies, plus the reg-144 stream.

import { crc16 } from './modbus';
import { Reg } from './reg';
import type { HidTransport } from './transport';

export class MockTransport implements HidTransport {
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

  constructor(registerCount = 1024) {
    this.registers = new Uint16Array(registerCount);
  }

  load(start: number, ...values: number[]) {
    this.registers.set(values, start);
  }

  syncWriteIndexToRecords() {
    this.setPackedIndex(Reg.WriteIndex, this.logRecords.length);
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
