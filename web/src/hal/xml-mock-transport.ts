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
  /**
   * A logger whose tree follows what the host does, for device tests: an s change is applied to the
   * tree (files a), d answers the whole current tree, R / S set status/logger/state to 2 (Running) /
   * 0 (Stopped) and a confirmed B clears status/device/alarm/lobatt_detected. Off: files as given.
   */
  live = false;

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
        if (b === Ack) {
          this.confirmed.push(this.confirming);
          if (this.live && this.confirming === 'B') this.setTreeValue('status/device/alarm/lobatt_detected', 'f');
        }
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
    const file = this.live && c === 'd' ? 'a' : c;
    if ('cadf'.includes(c) && this.files.has(file)) {
      for (; this.busyReplies > 0; this.busyReplies--) this.reply([0x50]);
      this.reply(O);
      this.blocks = blocksOf(new TextEncoder().encode(this.files.get(file)!));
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
      if (this.live) this.setTreeValue('status/logger/state', this.recording ? '2' : '0');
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
      if (this.live) this.applyChange(this.treeChanges.at(-1)!);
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

  // ---- live tree ----

  private editTree(edit: (root: Element) => void) {
    const xml = this.files.get('a');
    if (xml === undefined) return;
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    edit(doc.documentElement);
    this.files.set('a', new XMLSerializer().serializeToString(doc));
  }

  private setTreeValue(path: string, text: string) {
    this.editTree((root) => {
      const v = findVar(root, path);
      if (v) setValue(v, [v.ownerDocument.createTextNode(text)]);
    });
  }

  /** Applies every var of an s payload that the tree has; others are ignored. */
  private applyChange(payload: string) {
    const change = new DOMParser().parseFromString(payload, 'text/xml').documentElement;
    this.editTree((root) => {
      const walk = (parent: Element, prefix: string) => {
        for (const e of Array.from(parent.children)) {
          const path = prefix ? `${prefix}/${e.getAttribute('name')}` : (e.getAttribute('name') ?? '');
          if (e.tagName === 'node') walk(e, path);
          else if (e.tagName === 'var') {
            const v = findVar(root, path);
            if (v) setValue(v, Array.from(e.childNodes).map((n) => root.ownerDocument.importNode(n, true)));
          }
        }
      };
      walk(change, '');
    });
  }
}

/** The var at path in the tree, or null. */
function findVar(root: Element, path: string): Element | null {
  const names = path.split('/');
  let at: Element | null = root;
  names.forEach((name, i) => {
    const tag = i === names.length - 1 ? 'var' : 'node';
    at = at && (Array.from(at.children).find((e) => e.tagName === tag && e.getAttribute('name') === name) ?? null);
  });
  return at;
}

/** The var's value: its text and parts, without its props and options. */
function setValue(v: Element, value: Node[]) {
  for (const n of Array.from(v.childNodes))
    if (n.nodeType === 3 || (n.nodeType === 1 && !['prop', 'i'].includes((n as Element).tagName))) v.removeChild(n);
  for (const n of value) v.appendChild(n);
}

function blocksOf(data: Uint8Array): Uint8Array[] {
  const count = Math.max(1, Math.ceil(data.length / BlockData));
  return Array.from({ length: count }, (_, n) => xmodemBlock(n + 1, data.subarray(n * BlockData, (n + 1) * BlockData)));
}
