// In-memory XML-line logger at the byte level, for tests and (later) the web demo. Mirrors
// TermioLog.Hal/Transport/XmlMockTransport.cs: it answers command letters with O / E / P, sends its
// files with XMODEM-CRC after the host's C, receives s changes, and waits for the host's ACK after
// A / B, as docs/xml-protocol.md describes the logger. Files are served as given (files); xmlSampleMock
// (hal/xml-samples.ts) serves the synthetic ones. Fault switches make it misbehave once, to test the
// client's retries. Answers at once: a byte the host waits for that is not queued is a timeout.

import type { ByteTransport } from './transport';
import { Ack, BlockData, Can, CrcStart, Eot, Nak, Soh, payloadText, xmodemBlock, xmodemCrc16 } from './xmodem';

type State = 'idle' | 'waitStart' | 'sending' | 'waitEotAck' | 'receiving' | 'waitConfirm';

export class XmlMockTransport implements ByteTransport {
  isOpen = false;
  /** The text sent after c (configuration), a (tree), d (changing values), f (data). A missing one answers E. */
  readonly files = new Map<string, string>();
  /** Text after X (errors) and x (status report). */
  errorsText = '<errors></errors>';
  statusText = '';
  /** Every command letter the logger received, in order (also refused ones). */
  readonly commands: string[] = [];
  /** The payloads received with s, as text (as payloadText reads them). */
  readonly treeChanges: string[] = [];
  /** A / B commands the host confirmed with ACK. */
  readonly confirmed: string[] = [];
  /** Set by R, cleared by S. */
  recording = false;

  // Faults, each used once.
  /** P replies before the O of the next file command. */
  busyReplies = 0;
  /** Command letters to ignore (no reply), as if lost on the way. */
  ignoreCommands = 0;
  /** Send this block (1-based) with a wrong CRC the first time. */
  corruptBlock = 0;
  /** Send this block (1-based) only up to its middle the first time. */
  cutBlock = 0;
  /** After the ACK of this block (1-based), send it once more, as if the ACK had been lost. */
  repeatBlock = 0;
  /** When receiving, answer NAK to this block (1-based) the first time. */
  nakBlock = 0;
  /** When receiving, cancel (CAN) instead of taking the first block. */
  rejectChange = false;

  private toHost: number[] = [];
  private state: State = 'idle';
  private blocks: Uint8Array[] = [];
  private next = 0;
  private block: number[] = [];
  private received: number[] = [];
  private expected = 1;
  private confirming = '';

  async open() {
    this.isOpen = true;
  }
  async close() {
    this.isOpen = false;
  }
  /** Drops what the logger queued for the host; the logger's own state stays. */
  purge() {
    this.toHost = [];
  }
  async readByte(): Promise<number> {
    return this.toHost.length ? this.toHost.shift()! : -1;
  }
  async write(frame: Uint8Array) {
    for (const b of frame) this.take(b);
  }

  private reply(...bytes: ArrayLike<number>[]) {
    for (const part of bytes) for (let i = 0; i < part.length; i++) this.toHost.push(part[i]);
  }

  private take(b: number) {
    switch (this.state) {
      case 'idle':
        return this.takeCommand(String.fromCharCode(b));
      case 'waitStart':
        if (b === CrcStart) this.sendBlock();
        return;
      case 'sending':
        return this.takeSendReply(b);
      case 'waitEotAck':
        if (b === Ack) this.state = 'idle';
        else if (b === Nak) this.reply([Eot]);
        return;
      case 'receiving':
        return this.takeBlockByte(b);
      case 'waitConfirm':
        if (b === Ack) this.confirmed.push(this.confirming);
        this.state = 'idle';
        return;
    }
  }

  private takeCommand(c: string) {
    this.commands.push(c);
    if (this.ignoreCommands > 0) {
      this.ignoreCommands--;
      return;
    }
    const O = [0x4f];
    if ('cadf'.includes(c) && this.files.has(c)) {
      for (; this.busyReplies > 0; this.busyReplies--) this.reply([0x50]);
      this.reply(O);
      this.blocks = blocksOf(new TextEncoder().encode(this.files.get(c)!));
      this.next = 0;
      this.state = 'waitStart';
    } else if (c === 's') {
      this.reply(O, [CrcStart]);
      this.received = [];
      this.block = [];
      this.expected = 1;
      this.state = 'receiving';
    } else if (c === 'R' || c === 'S') {
      this.recording = c === 'R';
      this.reply(O);
    } else if (c === 'A' || c === 'B') {
      this.reply(O);
      this.confirming = c;
      this.state = 'waitConfirm';
    } else if (c === 'X' || c === 'x') {
      this.reply(O, new TextEncoder().encode(c === 'X' ? this.errorsText : this.statusText));
    } else this.reply([0x45]); // E
  }

  private sendBlock() {
    let block = this.blocks[this.next].slice();
    const number = this.next + 1;
    if (this.corruptBlock === number) {
      this.corruptBlock = 0;
      block[block.length - 1] ^= 0xff;
    }
    if (this.cutBlock === number) {
      this.cutBlock = 0;
      block = block.slice(0, block.length >> 1);
    }
    this.reply(block);
    this.state = 'sending';
  }

  private takeSendReply(b: number) {
    if (b === Ack) {
      if (this.repeatBlock === this.next + 1) {
        this.repeatBlock = 0;
        this.reply(this.blocks[this.next]);
        return;
      }
      this.next++;
      if (this.next < this.blocks.length) this.sendBlock();
      else {
        this.reply([Eot]);
        this.state = 'waitEotAck';
      }
    } else if (b === Nak || b === CrcStart) this.sendBlock();
    else if (b === Can) this.state = 'idle';
  }

  private takeBlockByte(b: number) {
    if (this.block.length === 0 && b === Eot) {
      this.reply([Ack]);
      this.treeChanges.push(payloadText(Uint8Array.from(this.received)));
      this.state = 'idle';
      return;
    }
    if (this.block.length === 0 && b !== Soh) return; // noise before a block
    this.block.push(b);
    if (this.block.length < 133) return;
    const block = this.block;
    this.block = [];
    if (this.rejectChange) {
      this.rejectChange = false;
      this.reply([Can]);
      this.state = 'idle';
      return;
    }
    if (this.nakBlock === block[1]) {
      this.nakBlock = 0;
      this.reply([Nak]);
      return;
    }
    const crc = xmodemCrc16(block.slice(3, 3 + BlockData));
    const good = ((block[1] + block[2]) & 0xff) === 0xff && block[131] === crc >> 8 && block[132] === (crc & 0xff);
    if (!good) {
      this.reply([Nak]);
      return;
    }
    if (block[1] === this.expected) {
      this.received.push(...block.slice(3, 3 + BlockData));
      this.expected = (this.expected + 1) & 0xff;
    }
    this.reply([Ack]); // a repeated block is ACKed and dropped
  }
}

function blocksOf(data: Uint8Array): Uint8Array[] {
  const count = Math.max(1, Math.ceil(data.length / BlockData));
  return Array.from({ length: count }, (_, n) => xmodemBlock(n + 1, data.subarray(n * BlockData, (n + 1) * BlockData)));
}
