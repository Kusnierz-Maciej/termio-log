// Modbus RTU client over a ByteTransport. Mirrors TermioLog.Hal/Modbus/ModbusClient.cs.
// Requests use slave 0xFF (the device answers as 0x01); replies are checked by function + CRC.
// Not re-entrant: callers must serialise access (see app/session.ts).

import type { ByteTransport } from './transport';

/** Standard Modbus RTU CRC-16 (init 0xFFFF, reflected, polynomial 0xA001). */
export function crc16(data: ArrayLike<number>, length = data.length): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= data[i];
    for (let b = 0; b < 8; b++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

export class ModbusError extends Error {
  override name = 'ModbusError';
}

export interface ModbusOptions {
  maxRetries: number;
  /** Max registers per function-16 frame; the logger ignores longer frames. */
  maxRegistersPerWrite: number;
  firstByteTimeoutMs: number;
  /** First-byte wait for stream batches; the logger needs ~730 ms before replying. */
  streamFirstByteTimeoutMs: number;
  /** Silence that ends a reply when its expected length was not reached. */
  interByteTimeoutMs: number;
}

export const DefaultModbusOptions: ModbusOptions = {
  maxRetries: 2,
  maxRegistersPerWrite: 4,
  firstByteTimeoutMs: 900,
  streamFirstByteTimeoutMs: 3000,
  interByteTimeoutMs: 900,
};

/** A frame on the wire, for the protocol log. `ok` is set on received frames. */
export interface FrameEvent {
  direction: 'tx' | 'rx';
  bytes: Uint8Array;
  ok?: boolean;
  error?: string;
}

export type FrameListener = (e: FrameEvent) => void;

const RequestSlave = 0xff;

export class ModbusClient {
  private readonly opt: ModbusOptions;

  constructor(
    private readonly transport: ByteTransport,
    options: Partial<ModbusOptions> = {},
    private readonly onFrame?: FrameListener,
  ) {
    this.opt = { ...DefaultModbusOptions, ...options };
  }

  /** Read `count` holding registers (function 3). */
  async readHoldingRegisters(address: number, count: number): Promise<number[]> {
    const request = buildRequest([RequestSlave, 3, address >> 8, address & 0xff, count >> 8, count & 0xff]);
    return words(await this.exchange(request, 3, undefined, undefined, undefined, count * 2));
  }

  /**
   * Read a device-sized batch from a stream register (function 3, count 0). Single attempt: the
   * device advances its pointer when it answers, so the caller must re-seek on failure.
   */
  async readStream(address: number): Promise<number[]> {
    const request = buildRequest([RequestSlave, 3, address >> 8, address & 0xff, 0, 0]);
    return words(await this.exchange(request, 3, undefined, 0, this.opt.streamFirstByteTimeoutMs));
  }

  /** Write one register (function 6). */
  async writeSingleRegister(address: number, value: number): Promise<void> {
    const request = buildRequest([RequestSlave, 6, address >> 8, address & 0xff, value >> 8, value & 0xff]);
    await this.exchange(request, 6, 8);
  }

  /** Write registers (function 16), split into chunks the device accepts. */
  async writeMultipleRegisters(address: number, values: readonly number[]): Promise<void> {
    const max = this.opt.maxRegistersPerWrite;
    for (let offset = 0; offset < values.length; offset += max) {
      const chunk = values.slice(offset, offset + max);
      const a = address + offset;
      const n = chunk.length;
      const body = [RequestSlave, 16, a >> 8, a & 0xff, n >> 8, n & 0xff, n * 2];
      for (const v of chunk) body.push((v >> 8) & 0xff, v & 0xff);
      await this.exchange(buildRequest(body), 16, 8);
    }
  }

  /** Send a request and read its reply, resending on timeout or a garbled reply. */
  private async exchange(
    request: Uint8Array,
    fn: number,
    fixedLength?: number,
    maxRetries = this.opt.maxRetries,
    firstByteTimeoutMs = this.opt.firstByteTimeoutMs,
    byteCount?: number,
  ): Promise<Uint8Array> {
    let last: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      this.transport.purge();
      this.onFrame?.({ direction: 'tx', bytes: request });
      await this.transport.write(request);
      try {
        return await this.readResponse(fn, fixedLength, firstByteTimeoutMs, byteCount);
      } catch (e) {
        if (!(e instanceof ModbusError)) throw e;
        last = e;
      }
    }
    throw new ModbusError(`No valid response after ${maxRetries + 1} attempt(s): ${(last as Error).message}`);
  }

  /**
   * Read one reply. A read reply whose byte count differs from `byteCount` answers another request
   * (another program talking to the logger at the same time gets its replies too): rejected.
   */
  private async readResponse(fn: number, fixedLength: number | undefined, firstByteTimeoutMs: number, byteCount?: number) {
    const buf: number[] = [];
    let expected = fixedLength ?? Number.MAX_SAFE_INTEGER;
    const fail = (msg: string): never => {
      this.onFrame?.({ direction: 'rx', bytes: Uint8Array.from(buf), ok: false, error: msg });
      throw new ModbusError(msg);
    };

    const first = await this.transport.readByte(firstByteTimeoutMs);
    if (first < 0) fail('Timed out waiting for response.');
    buf.push(first);

    while (buf.length < expected) {
      if (buf.length === 5 && buf[1] === (fn | 0x80)) break; // exception reply
      if (buf.length === 3 && fixedLength === undefined && buf[1] === fn) expected = 5 + buf[2];
      const b = await this.transport.readByte(this.opt.interByteTimeoutMs);
      if (b < 0) break;
      buf.push(b);
    }

    if (buf.length < 5) fail(`Response too short (${buf.length} bytes).`);
    if (buf[1] === (fn | 0x80)) fail(`Device returned Modbus exception code ${buf[2]}.`);
    if (buf[1] !== fn) fail(`Unexpected function 0x${hex2(buf[1])} (wanted 0x${hex2(fn)}).`);
    if (fixedLength === undefined && buf.length !== 5 + buf[2])
      fail(`Length mismatch (${buf.length} bytes, byte count ${buf[2]}).`);
    const want = buf[buf.length - 2] | (buf[buf.length - 1] << 8);
    const got = crc16(buf, buf.length - 2);
    if (want !== got) fail(`CRC mismatch (calc 0x${hex4(got)}, got 0x${hex4(want)}).`);
    if (byteCount !== undefined && buf[2] !== byteCount)
      fail(`Reply for another request (${buf[2]} bytes, wanted ${byteCount}): is another program using the logger?`);

    const frame = Uint8Array.from(buf);
    this.onFrame?.({ direction: 'rx', bytes: frame, ok: true });
    return frame;
  }
}

export function buildRequest(body: readonly number[]): Uint8Array {
  const crc = crc16(body);
  return Uint8Array.from([...body.map((b) => b & 0xff), crc & 0xff, crc >> 8]);
}

function words(response: Uint8Array): number[] {
  const n = response[2] >> 1;
  const regs: number[] = [];
  for (let i = 0; i < n; i++) regs.push((response[3 + i * 2] << 8) | response[4 + i * 2]);
  return regs;
}

const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

export const toHex = (bytes: ArrayLike<number>) => Array.from(bytes, hex2).join(' ');
