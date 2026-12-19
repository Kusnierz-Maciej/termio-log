// In-memory XML-line logger at the byte level, for tests and the XML demo. Mirrors
// TermioLog.Hal/Transport/XmlMockTransport.cs: it answers command letters with O / E / P, sends its
// files with XMODEM-CRC after the host's C, receives s changes, and waits for the host's ACK after
// A / B, as docs/xml-protocol.md describes the logger. Files are served as given (files); xmlSampleMock
// (hal/xml-samples.ts) serves the synthetic ones. Fault switches make it misbehave once, to test the
// client's retries. Answers at once: a byte the host waits for that is not queued is a timeout.

import type { ByteTransport } from './transport';
import { InfoTree, type TreeValue, type XmlRecording, dataFileXml } from './xml-files';
import { Ack, BlockData, Can, CrcStart, Eot, Nak, Soh, payloadText, xmodemBlock, xmodemCrc16 } from './xmodem';

type State = 'idle' | 'waitStart' | 'sending' | 'waitEotAck' | 'receiving' | 'waitConfirm';

/** What the logger sends when it gives a transfer up: 4 × CAN, 4 × backspace. */
const CancelBytes = [Can, Can, Can, Can, 8, 8, 8, 8];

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

  // ---- simulation (live) ----
  /** What the logger measures at a time: °C, and %RH (null without humidity). Null: values stay. */
  measure: ((time: Date) => [number, number | null]) | null = null;
  /**
   * The recordings of the data file, which then follows them (f); R starts one at the logger's time
   * and advanceTo adds its samples. Null: f as given.
   */
  recordings: XmlRecording[] | null = null;
  /** Samples the memory holds (reccnt + free_records); from the tree at the first advanceTo when null. */
  capacity: number | null = null;
  /** The logger's time as of the last advanceTo; null before. */
  time: Date | null = null;

  // Faults, each used once.
  /** P replies before the O of the next file command. */
  busyReplies = 0;
  /** Command letters to ignore (no reply), as if lost on the way. */
  ignoreCommands = 0;
  /** Command letters to refuse (E), as the real logger now and then does. */
  refuseCommands = 0;
  /** Send this block (1-based) with a wrong CRC the first time. */
  corruptBlock = 0;
  /** Send this block (1-based) only up to its middle the first time. */
  cutBlock = 0;
  /** After the ACK of this block (1-based), send it once more, as if the ACK had been lost. */
  repeatBlock = 0;
  /** When receiving, answer NAK to this block (1-based) the first time. */
  nakBlock = 0;
  /** Cancel this many file transfers at their first block (CAN), as the logger does over its timing. */
  cancelTransfers = 0;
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
  private receiving = '';
  /** Erases done (D confirmed, or e with DELETE): the command letters. */
  readonly erased: string[] = [];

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
        if (b !== CrcStart) return;
        if (this.cancelTransfers > 0) {
          this.cancelTransfers--;
          this.reply(CancelBytes);
          this.state = 'idle';
        } else this.sendBlock();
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
          if (this.confirming === 'D') this.eraseData('D');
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
    if (this.refuseCommands > 0) {
      this.refuseCommands--;
      this.reply([0x45]);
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
    } else if (c === 's' || c === 'e') {
      this.receiving = c;
      this.reply(O, [CrcStart]);
      this.received = [];
      this.block = [];
      this.expected = 1;
      this.state = 'receiving';
    } else if (c === 'R' || c === 'S') {
      const was = this.recording;
      this.recording = c === 'R';
      if (this.live) {
        if (this.recording && !was) this.beginRecording();
        if (!this.recording && was) this.endRecording('PC');
        this.setTreeValue('status/logger/state', this.recording ? '2' : '0');
      }
      this.reply(O);
    } else if (c === 'A' || c === 'B' || c === 'D') {
      this.reply(O);
      this.confirming = c;
      this.state = 'waitConfirm';
    } else if (c === 'X' || c === 'x') {
      // X comes at once, without an O (firmware 1.4.2, which has no x).
      this.reply(c === 'x' ? O : [], new TextEncoder().encode(c === 'X' ? this.errorsText : this.statusText));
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
      const payload = payloadText(Uint8Array.from(this.received));
      if (this.receiving === 'e') {
        if (payload === 'DELETE') this.eraseData('e');
      } else {
        this.treeChanges.push(payload);
        if (this.live) this.applyChange(payload);
      }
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
      this.reply(CancelBytes);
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

  // ---- simulation ----

  /** The tree as it stands (files a). */
  get tree(): InfoTree {
    return InfoTree.parse(this.files.get('a') ?? '<tploggerdata/>');
  }

  /** Sets tree values as an s change would, locked ones too (the logger's own values). */
  setValues(values: readonly [string, TreeValue][]) {
    const tree = this.tree;
    for (const [path, value] of values) {
      const v = tree.get(path);
      if (!v || (typeof value === 'number' && v.text === String(value))) continue;
      this.applyChange(tree.change(path, value, true));
    }
  }

  /**
   * The logger's time moves to `time` (live): status/device/time, the live values and their
   * MIN / MAX from measure, and, while recording, the samples due by then (sample n at
   * start + interval × (n − 1)), and free_records. A full memory stops the recording (EOM).
   */
  advanceTo(time: Date) {
    if (!this.live) return;
    this.time = time;
    const tree = this.tree;
    const values: [string, TreeValue][] = [['status/device/time', time]];
    const humidity = tree.get('status/sensor1/value/aktual') !== null;
    if (this.measure) {
      const [temp, hum] = this.measure(time);
      const sensor = (n: number, v: number) => {
        const raw = Math.round(v * 1000);
        const at = (w: string) => `status/sensor${n}/value/${w}`;
        values.push([at('aktual'), raw], [at('min'), Math.min(raw, tree.int(at('min')) ?? raw)], [at('max'), Math.max(raw, tree.int(at('max')) ?? raw)]);
      };
      sensor(0, temp);
      if (humidity && hum !== null) sensor(1, hum);
    }
    if (this.recordings) {
      this.capacity ??= (tree.int('devinfo/logger/reccnt') ?? 0) * perRecord(tree);
      const before = this.stored();
      const r = this.recording ? this.recordings.at(-1) : undefined;
      if (r && this.measure) {
        const per = r.channels.humidity ? 2 : 1;
        const step = r.intervalSeconds * 1000;
        const due = Math.floor((time.getTime() - r.start.getTime()) / step) + 1;
        for (let n = r.values.length / per; n < due && this.stored() < this.capacity; n++) {
          const [temp, hum] = this.measure(new Date(r.start.getTime() + n * step));
          r.values.push(Math.round(temp * 1000));
          if (per === 2) r.values.push(Math.round((hum ?? 0) * 1000));
        }
        if (this.stored() >= this.capacity) {
          this.recording = false;
          this.endRecording('EOM');
          values.push(['status/logger/state', 0]);
        }
      }
      values.push(...this.recordCounts(tree));
      if (this.stored() !== before || !this.files.has('f')) this.files.set('f', dataFileXml(this.recordings));
    }
    this.setValues(values);
  }

  /** The data file emptied (and, live, the recordings and counts with it). */
  private eraseData(command: string) {
    this.erased.push(command);
    this.recordings?.splice(0);
    this.files.set('f', dataFileXml(this.recordings ?? []));
    if (this.live && this.recordings && this.capacity !== null) this.setValues(this.recordCounts(this.tree));
  }

  /** reccnt: the memory's records, fixed; free_records: less those used, each recording in records of its own. */
  private recordCounts(tree: InfoTree): [string, TreeValue][] {
    const per = perRecord(tree);
    const all = Math.floor(this.capacity! / per);
    const used = this.recordings!.reduce((n, r) => n + Math.ceil(r.values.length / (r.channels.humidity ? 2 : 1) / per), 0);
    return [
      ['devinfo/logger/reccnt', all],
      ['status/logger/free_records', Math.max(0, all - used)],
    ];
  }

  /** Samples in every recording. */
  private stored(): number {
    return (this.recordings ?? []).reduce((n, r) => n + r.values.length / (r.channels.humidity ? 2 : 1), 0);
  }

  /** R: a new recording from the logger's time at its interval, as the computer started it. */
  private beginRecording() {
    if (!this.recordings) return;
    const tree = this.tree;
    this.recordings.push({
      number: this.recordings.length + 1,
      channels: { temperature: true, humidity: tree.get('status/sensor1/value/aktual') !== null },
      start: tree.time('status/device/time') ?? new Date(0),
      intervalSeconds: tree.durationSeconds('config/logger/logduration') ?? 60,
      startEvent: 'PC',
      stopEvent: 'CONT',
      values: [],
    });
    this.advanceTo(this.recordings.at(-1)!.start);
  }

  private endRecording(event: string) {
    const r = this.recordings?.at(-1);
    if (r && r.stopEvent === 'CONT') r.stopEvent = event;
    if (this.recordings) this.files.set('f', dataFileXml(this.recordings));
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

/** Samples in a record: recsize counts values, two per sample with humidity. */
const perRecord = (tree: InfoTree) =>
  Math.max(1, Math.floor((tree.int('devinfo/logger/recsize') ?? 1) / (tree.get('status/sensor1/value/aktual') ? 2 : 1)));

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
