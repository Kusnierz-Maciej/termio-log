// The XML line's protocol over a ByteTransport (docs/xml-protocol.md §§ 2–3). Mirrors
// TermioLog.Hal/Xml/XmodemCommandClient.cs: the host sends one command letter, the logger answers
// O (accepted), E (error) or P (still working, repeated until O or E). Then it sends a file with
// XMODEM-CRC (c a d f), receives one (s), waits for the host's ACK (A B), sends plain text (X x),
// or nothing more (R S). Commands that erase, enter service mode, write test files or talk to the
// bootloader are refused here, before anything is sent. Not re-entrant: callers serialise access.
// Checked on a TERMIOPLUS, firmware 1.4.2 (2026-12-18); timeouts and retries follow LogSoft and
// the vendor.

import type { ByteTransport } from './transport';
import { parseErrors, type XmlModuleError } from './xml-files';

export const Soh = 0x01;
export const Eot = 0x04;
export const Ack = 0x06;
export const Nak = 0x15;
export const Can = 0x18;
export const CrcStart = 0x43; // 'C'
export const BlockData = 128;
const BlockLength = 3 + BlockData + 2; // SOH, number, 255 − number, data, CRC

/**
 * Never sent by the general commands: D and e erase (only erase() sends them), v enters service
 * mode, F writes a debug test file, U ? r belong to the bootloader (where d loads firmware).
 */
export const Forbidden: ReadonlySet<string> = new Set(['D', 'e', 'v', 'F', 'U', '?', 'r']);

/** Commands after which the logger sends a file with XMODEM. */
export const FileCommands: ReadonlySet<string> = new Set(['c', 'a', 'd', 'f']);

/** CRC-16/XMODEM: polynomial 0x1021, initial 0, not reflected. Not the Modbus CRC. */
export function xmodemCrc16(data: ArrayLike<number>): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** A whole block: SOH, number, its complement, 128 data bytes (padded with 0x00), CRC high, low. */
export function xmodemBlock(number: number, data: Uint8Array): Uint8Array {
  if (data.length > BlockData) throw new RangeError('At most 128 data bytes.');
  const block = new Uint8Array(BlockLength);
  block[0] = Soh;
  block[1] = number & 0xff;
  block[2] = 0xff - (number & 0xff);
  block.set(data, 3);
  const crc = xmodemCrc16(block.subarray(3, 3 + BlockData));
  block[BlockLength - 2] = crc >> 8;
  block[BlockLength - 1] = crc & 0xff;
  return block;
}

/** The XML text of a file's data bytes, as LogSoft reads it: bytes below 0x20 dropped, the rest UTF-8. */
export function payloadText(data: Uint8Array): string {
  return new TextDecoder().decode(data.filter((b) => b >= 0x20));
}

export class XmlProtocolError extends Error {
  override name = 'XmlProtocolError';
}

/** The logger answered a command with E. */
export class XmlCommandRefusedError extends XmlProtocolError {
  override name = 'XmlCommandRefusedError';
}

/** The logger gave a transfer up (CAN): its timing, or a file it does not take. */
export class XmlTransferCancelledError extends XmlProtocolError {
  override name = 'XmlTransferCancelledError';
}

/** Timeouts and retries (LogSoft's values where it has them). */
export interface XmodemOptions {
  /** Wait for a reply byte (O / E / P); no reply for 1 s is an error (vendor). */
  replyTimeoutMs: number;
  /** Times a command is sent again when no reply comes (LogSoft: 10). */
  commandRetries: number;
  /** How long the logger may answer P (a whole-memory f takes up to 1.5 min, vendor). */
  busyTimeoutMs: number;
  /** Wait for the first block after C. */
  firstBlockTimeoutMs: number;
  /** Wait for the next block after an ACK or NAK (the logger allows 4 s per block). */
  blockTimeoutMs: number;
  /** Gap between bytes of one block (the logger's limit is 20 ms; USB adds its share). */
  interByteTimeoutMs: number;
  /** C sent again before the first block (LogSoft: up to 40). */
  startRetries: number;
  /** Times one block is asked for or sent again. */
  blockRetries: number;
  /** Times a whole transfer the logger cancelled is done again (seen about once in 100 reads). */
  transferRetries: number;
  /** Times a refused read (E) is asked again (seen twice in about half an hour of steady reading on a TERMIOPLUS). */
  refusedRetries: number;
  /** Wait before asking again after a refusal. */
  refusedRetryDelayMs: number;
  /** Wait for the logger's C before sending a file (it repeats it for about 4 s). */
  sendStartTimeoutMs: number;
  /** Wait for the ACK of a sent block (LogSoft: 2 s). */
  sendAckTimeoutMs: number;
  /** Silence that ends a plain-text reply (X, x). */
  textSilenceMs: number;
}

export const DefaultXmodemOptions: XmodemOptions = {
  replyTimeoutMs: 1000,
  commandRetries: 10,
  busyTimeoutMs: 180_000,
  firstBlockTimeoutMs: 1000,
  blockTimeoutMs: 4000,
  interByteTimeoutMs: 200,
  startRetries: 40,
  blockRetries: 10,
  transferRetries: 3,
  refusedRetries: 3,
  refusedRetryDelayMs: 400,
  sendStartTimeoutMs: 5000,
  sendAckTimeoutMs: 2000,
  textSilenceMs: 300,
};

const ascii = (c: string) => c.charCodeAt(0);

export class XmodemCommandClient {
  private readonly opt: XmodemOptions;

  constructor(
    private readonly transport: ByteTransport,
    options: Partial<XmodemOptions> = {},
  ) {
    this.opt = { ...DefaultXmodemOptions, ...options };
  }

  /**
   * c configuration, a the whole info tree, d its changing values, f the recorded data: every
   * block's 128 bytes in order (the last padded). payloadText turns them into the XML text.
   * onBlock gets the number of blocks received so far.
   */
  async readFile(command: string, onBlock?: (blocks: number) => void, signal?: AbortSignal): Promise<Uint8Array> {
    if (!FileCommands.has(command)) throw new RangeError(`'${command}' does not send a file.`);
    for (let attempt = 0; ; attempt++) {
      await this.readCommand(command, signal);
      try {
        return await this.receive(onBlock, signal);
      } catch (e) {
        // Now and then the logger gives a transfer up over its own timing (ERR_TIME): read it again.
        if (!(e instanceof XmlTransferCancelledError) || attempt >= this.opt.transferRetries) throw e;
      }
    }
  }

  /** s: send a change to the info tree (only the changed values with their ancestor nodes). */
  sendTreeChange(xml: string, signal?: AbortSignal): Promise<void> {
    return this.sendFile('s', new TextEncoder().encode(xml), signal);
  }

  /**
   * Send a file after its command. When the logger cancels, X says why: a transfer error (module
   * xmodem) is sent again, anything else (dt ERR_WRONGVARVALUE, xml ERR_VARLOCKED…) is the logger
   * refusing the content, and goes into the message.
   */
  private async sendFile(command: string, payload: Uint8Array, signal?: AbortSignal, erasing = false): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      await this.command(command, signal, erasing);
      try {
        return await this.send(payload, signal);
      } catch (e) {
        if (!(e instanceof XmlTransferCancelledError)) throw e;
        const errors = await this.readErrors(signal);
        const transfer = errors.length > 0 && errors.every((x) => x.module === 'xmodem');
        if (transfer && attempt < this.opt.transferRetries) continue;
        const reason = errors.length ? ` Reason: ${errors.map((x) => `${x.module} ${x.value}`).join(', ')}.` : '';
        throw new XmlProtocolError(e.message + reason, { cause: e });
      }
    }
  }

  /** The logger's errors (X); none when it does not answer or its answer cannot be read. */
  private async readErrors(signal?: AbortSignal): Promise<XmlModuleError[]> {
    try {
      return parseErrors(await this.readText('X', signal));
    } catch {
      signal?.throwIfAborted();
      return []; // the rejection itself is what matters
    }
  }

  /** R start recording, S stop: nothing follows the O. */
  async run(command: string, signal?: AbortSignal): Promise<void> {
    if (command !== 'R' && command !== 'S') throw new RangeError(`'${command}' is not a plain command (R or S).`);
    await this.command(command, signal);
  }

  /** A clear alarms, B clear the low-battery flag: the host confirms with ACK. */
  async runConfirmed(command: string, signal?: AbortSignal): Promise<void> {
    if (command !== 'A' && command !== 'B') throw new RangeError(`'${command}' is not a confirmed command (A or B).`);
    await this.command(command, signal);
    await this.transport.write(Uint8Array.of(Ack));
  }

  /**
   * Erase every recording, as LogSoft does (its "Kasuj"): firmware below 1.42 gets D, confirmed
   * with ACK; 1.42 and up gets e with the payload DELETE, sent like s. The only way D or e leave
   * this client.
   */
  async erase(beforeFirmware142: boolean, signal?: AbortSignal): Promise<void> {
    if (beforeFirmware142) {
      await this.command('D', signal, true);
      await this.transport.write(Uint8Array.of(Ack));
    } else {
      await this.sendFile('e', new TextEncoder().encode('DELETE'), signal, true);
    }
  }

  /**
   * X errors, x status report: plain text read until silence. The text comes at once, without an O
   * (firmware 1.4.2; an O before it is taken too, as the vendor documents).
   */
  async readText(command: string, signal?: AbortSignal): Promise<string> {
    return new TextDecoder().decode(await this.readTextBytes(command, signal));
  }

  /** As readText, the bytes as they came (for dumps). */
  async readTextBytes(command: string, signal?: AbortSignal): Promise<Uint8Array> {
    if (command !== 'X' && command !== 'x') throw new RangeError(`'${command}' does not answer with text (X or x).`);
    const bytes: number[] = [];
    if (await this.command(command, signal, false, true)) bytes.push(ascii('<'));
    let b = await this.transport.readByte(bytes.length ? this.opt.textSilenceMs : this.opt.replyTimeoutMs);
    while (b >= 0) {
      signal?.throwIfAborted();
      bytes.push(b);
      b = await this.transport.readByte(this.opt.textSilenceMs);
    }
    return Uint8Array.from(bytes);
  }

  // ---- command layer ----------------------------------------------------------------------

  /**
   * The command of a read. Now and then the logger refuses one (E) and takes it a moment later: ask
   * again, up to refusedRetries times. Only for reads: a refused write or erase is never repeated.
   */
  private async readCommand(command: string, signal?: AbortSignal): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.command(command, signal);
        return;
      } catch (e) {
        if (!(e instanceof XmlCommandRefusedError) || attempt >= this.opt.refusedRetries) throw e;
        await new Promise((r) => setTimeout(r, this.opt.refusedRetryDelayMs));
      }
    }
  }

  /**
   * Send the letter and wait for O. P keeps waiting; no reply sends the letter again; E is a refusal.
   * True when, with textReply, the text itself began (its < is taken).
   */
  private async command(command: string, signal?: AbortSignal, erasing = false, textReply = false): Promise<boolean> {
    if (Forbidden.has(command) && !(erasing && (command === 'D' || command === 'e'))) throw new XmlProtocolError(`'${command}' is never sent: it erases, enters service mode or talks to the bootloader.`);
    if (command.length !== 1 || ascii(command) > 0x7f) throw new RangeError('A command is one ASCII letter.');
    for (let attempt = 0; attempt <= this.opt.commandRetries; attempt++) {
      signal?.throwIfAborted();
      this.transport.purge();
      await this.transport.write(Uint8Array.of(ascii(command)));
      const busySince = Date.now();
      for (;;) {
        signal?.throwIfAborted();
        const b = await this.transport.readByte(this.opt.replyTimeoutMs);
        if (b < 0) break; // no reply: send the letter again
        if (b === ascii('O')) return false;
        if (b === ascii('<') && textReply) return true;
        if (b === ascii('E')) throw new XmlCommandRefusedError(`The logger refused '${command}' (E).`);
        if (b === ascii('P')) {
          if (Date.now() - busySince > this.opt.busyTimeoutMs)
            throw new XmlProtocolError(`The logger stayed busy (P) on '${command}' for over ${Math.round(this.opt.busyTimeoutMs / 1000)} s.`);
          continue;
        }
        // Any other byte: noise or the tail of an earlier reply; keep reading.
      }
    }
    throw new XmlProtocolError(`No reply to '${command}' after ${this.opt.commandRetries + 1} attempt(s).`);
  }

  // ---- XMODEM-CRC receive -----------------------------------------------------------------

  private async receive(onBlock?: (blocks: number) => void, signal?: AbortSignal): Promise<Uint8Array> {
    const data: number[] = [];
    let expected = 1;
    let blocks = 0;
    let failures = 0;
    let started = false;
    let reply = CrcStart; // the device starts on C (CRC mode only, it does not answer NAK)
    const block = new Uint8Array(BlockLength);

    for (;;) {
      if (signal?.aborted) {
        await this.transport.write(Uint8Array.of(Can, Can));
        signal.throwIfAborted();
      }
      await this.transport.write(Uint8Array.of(reply));
      const first = await this.transport.readByte(started ? this.opt.blockTimeoutMs : this.opt.firstBlockTimeoutMs);
      if (first === Eot) {
        await this.transport.write(Uint8Array.of(Ack));
        return Uint8Array.from(data);
      }
      if (first === Can) throw new XmlTransferCancelledError('The logger cancelled the transfer (CAN).');

      let problem = first < 0 ? 'no block' : first !== Soh ? `unexpected byte 0x${first.toString(16).padStart(2, '0')}` : await this.readBlockRest(block);
      if (problem === null) {
        const number = block[1];
        if (number === expected) {
          for (let i = 3; i < 3 + BlockData; i++) data.push(block[i]);
          expected = (expected + 1) & 0xff;
          onBlock?.(++blocks);
          started = true;
          failures = 0;
          reply = Ack;
          continue;
        }
        if (number === ((expected - 1) & 0xff) && started) {
          // Our ACK was lost and the logger sent the last block again: ACK it, keep one copy.
          failures = 0;
          reply = Ack;
          continue;
        }
        problem = `block ${number} where ${expected} was due`;
      }
      if (++failures > (started ? this.opt.blockRetries : this.opt.startRetries)) {
        await this.transport.write(Uint8Array.of(Can, Can));
        throw new XmlProtocolError(`XMODEM receive failed at block ${expected}: ${problem}.`);
      }
      this.transport.purge();
      reply = started ? Nak : CrcStart;
    }
  }

  /** The 132 bytes after SOH; null when the block is whole and its CRC right, else what is wrong. */
  private async readBlockRest(block: Uint8Array): Promise<string | null> {
    block[0] = Soh;
    for (let i = 1; i < BlockLength; i++) {
      const b = await this.transport.readByte(this.opt.interByteTimeoutMs);
      if (b < 0) return `block cut short after ${i} bytes`;
      block[i] = b;
    }
    if (((block[1] + block[2]) & 0xff) !== 0xff) return 'block number and its complement differ';
    const crc = xmodemCrc16(block.subarray(3, 3 + BlockData));
    if (block[BlockLength - 2] !== crc >> 8 || block[BlockLength - 1] !== (crc & 0xff)) return 'CRC mismatch';
    return null;
  }

  // ---- XMODEM-CRC send --------------------------------------------------------------------

  private async send(payload: Uint8Array, signal?: AbortSignal): Promise<void> {
    // Wait for the logger's C (it repeats it every 50 ms for about 4 s).
    const until = Date.now() + this.opt.sendStartTimeoutMs;
    for (;;) {
      signal?.throwIfAborted();
      const b = await this.transport.readByte(this.opt.replyTimeoutMs);
      if (b === CrcStart) break;
      if (b === Can) throw new XmlTransferCancelledError('The logger cancelled the transfer (CAN).');
      if (Date.now() > until) throw new XmlProtocolError("The logger did not ask for the file ('C').");
    }
    const count = Math.max(1, Math.ceil(payload.length / BlockData));
    for (let n = 0; n < count; n++)
      await this.sendUntilAck(xmodemBlock(n + 1, payload.subarray(n * BlockData, (n + 1) * BlockData)), `block ${n + 1}`, signal);
    await this.sendUntilAck(Uint8Array.of(Eot), 'end of file', signal);
  }

  private async sendUntilAck(bytes: Uint8Array, what: string, signal?: AbortSignal): Promise<void> {
    for (let attempt = 0; attempt <= this.opt.blockRetries; attempt++) {
      signal?.throwIfAborted();
      // One write for the whole block: the logger allows only 20 ms between bytes.
      await this.transport.write(bytes);
      for (;;) {
        const b = await this.transport.readByte(this.opt.sendAckTimeoutMs);
        if (b === Ack) return;
        if (b === Can) throw new XmlTransferCancelledError(`The logger rejected the file at ${what} (CAN).`);
        if (b < 0 || b === Nak) break; // send again
        // C repeated from before the first block, or noise: keep waiting for the ACK.
      }
    }
    throw new XmlProtocolError(`XMODEM send failed: no ACK for ${what} after ${this.opt.blockRetries + 1} attempt(s).`);
  }
}
