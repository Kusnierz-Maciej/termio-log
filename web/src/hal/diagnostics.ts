// Diagnostics dump: everything the logger lets us read, plus up to 100 stored samples, as raw
// words first and termio-log's reading of them second. For devices we do not support or that
// misbehave, so every step is independent: a failure is recorded and the dump goes on.
//
// Read-only except for the samples: reading them needs the read index (regs 13-14) moved to 1,
// and the logger moves it on with every batch. The original two words are written back at the
// end. allowWrites = false (not a TermioLog logger) skips the samples, so nothing is written.
//
// Steps are planned up front, one unit per command, so the progress bar moves evenly. A known
// block the device refuses (Modbus exception) is read again one register at a time. The format
// is described in docs/diagnostics.md; bump DiagnosticsFormatVersion on incompatible changes.

import * as C from './codec';
import { linkVerdict, runLinkTest, type LinkTestStep } from './link-test';
import { createLoggerDevice, type LoggerDevice } from './logger-device';
import { ModbusClient, toHex, type ModbusOptions } from './modbus';
import { Reg } from './reg';
import { formatIso, naiveNow } from './time';
import type { ByteTransport } from './transport';

export const DiagnosticsFormat = 'termiolog-diagnostics';
export const DiagnosticsFormatVersion = 1;

/** Readable areas found by the full scan of the tested unit (docs/register-map.md). */
export const KnownBlocks: readonly (readonly [address: number, count: number])[] = [
  [0, 29], // config block 1
  [29, 28], // status, timers, raw sensor values
  [256, 90], // config block 2
  [346, 35], // reads 0xFFFF
  [504, 8], // reads 0xFFFF
  [65520, 16], // reads zeros
];
/** Read again at the end: the timers and raw values in here change between reads. */
const SecondPassBlocks = KnownBlocks.slice(0, 2);

/** Probe sweep for readable areas other models may have. Reg 144 (the sample stream) is skipped. */
export const ProbeRange = { from: 0, to: 1023, chunk: 8 } as const;
const ProbeSkip = new Set<number>([Reg.LogStream]);
/** A dead address never answers: wait less than for a normal read, and do not retry. */
const ProbeOptions: Partial<ModbusOptions> = { maxRetries: 0, firstByteTimeoutMs: 300, interByteTimeoutMs: 300 };
/** Known blocks: one retry, short end-of-reply gap. */
const BlockOptions: Partial<ModbusOptions> = { maxRetries: 1, interByteTimeoutMs: 300 };

export const LinkTestRounds = 3;
export const MaxDiagnosticSamples = 100;
/** Samples per stream batch on the tested unit; only used to plan the progress bar. */
const ExpectedBatchSize = 62;
const MaxBatchFailures = 2;
const MaxBatches = 20;

export interface DiagnosticsOptions {
  /** Whether the samples (which move the read index, then restore it) may be read. */
  allowWrites: boolean;
  maxSamples?: number;
  onProgress?: (done: number, total: number, step: string) => void;
}

export interface StepError {
  kind: 'timeout' | 'exception' | 'crc' | 'garbled' | 'other';
  message: string;
  /** Modbus exception code, for kind "exception". */
  code?: number;
  /** Bytes that came back for the last attempt. */
  bytesReceived?: number;
}

export interface RegisterRead {
  address: number;
  count: number;
  pass?: number;
  /** Ms since the dump started. */
  atMs: number;
  ok: boolean;
  /** Space-separated 4-digit hex words. */
  words?: string;
  error?: StepError;
  /** The block was refused (Modbus exception): each register read on its own. */
  oneByOne?: RegisterRead[];
  /** First pass of a refused block: the longest reads the device accepts inside it. */
  limits?: BlockLimits;
}

/**
 * Longest accepted reads inside a refused block, found by binary search (assumes a shorter read
 * from the same start, or to the same end, is accepted when a longer one is).
 */
export interface BlockLimits {
  /** Registers readable at once from the block's first address (0 = not even one). */
  longestFromStart: number;
  /** Registers readable at once ending at the block's last address. */
  longestToEnd: number;
  /** Every read tried in the search. */
  tries: RegisterRead[];
}

export interface Exchange {
  atMs: number;
  tx: string;
  rx: string;
  /** From the end of the request to the last received byte (or the timeout). */
  ms: number;
}

export interface SampleBatch {
  /** Read index the batch should start at. */
  readIndex: number;
  ok: boolean;
  wordCount?: number;
  words?: string;
  error?: StepError;
}

export interface DecodedSample {
  index: number;
  raw: string;
  time: string | null;
  temperature: number;
  humidity: number | null;
}

export interface SamplesSection {
  skipped?: string;
  stored?: number;
  requested?: number;
  readIndexBefore?: { words: string; index: number };
  readIndexRestored?: boolean;
  restoreError?: StepError;
  batches: SampleBatch[];
  decoded: DecodedSample[];
}

/** One field of termio-log's reading: the value, or why it could not be read. */
export type Interpreted<T> = { ok: true; value: T } | { ok: false; error: StepError };

export interface DiagnosticsData {
  durationMs: number;
  linkTest: {
    verdict?: string;
    steps?: { registers: number; expectedBytes: number; ok: number; attempts: number; avgMs: number | null; outcomes: string[] }[];
    error?: StepError;
  };
  interpreted: Record<string, Interpreted<unknown>>;
  registers: {
    blocks: RegisterRead[];
    probe: { range: [number, number]; chunk: number; timeoutMs: number; skipped: number[]; results: RegisterRead[] };
  };
  samples: SamplesSection;
  exchanges: Exchange[];
}

/**
 * Collect the dump over an open transport. Never throws for device or link errors. The planned
 * total grows when a refused block is read one register at a time.
 */
export async function collectDiagnostics(transport: ByteTransport, options: DiagnosticsOptions): Promise<DiagnosticsData> {
  const t0 = performance.now();
  const at = () => Math.round(performance.now() - t0);
  const rec = new RecordingTransport(transport, at);
  const maxSamples = options.maxSamples ?? MaxDiagnosticSamples;

  const probes = probeChunks();
  const interpretSteps = 8;
  const sampleUnits = options.allowWrites ? 3 + Math.ceil(maxSamples / ExpectedBatchSize) : 0;
  let total = LinkTestRounds * 2 + KnownBlocks.length + probes.length + SecondPassBlocks.length + interpretSteps + sampleUnits;
  let done = 0;
  const progress = (step: string, units = 1) => {
    done = Math.min(total, done + units);
    options.onProgress?.(done, total, step);
  };
  options.onProgress?.(0, total, 'Starting');

  // 1. Link test: is it the USB link rather than the device?
  const linkTest: DiagnosticsData['linkTest'] = {};
  let linkDone = 0;
  try {
    const steps = await runLinkTest(rec, LinkTestRounds, () => {
      linkDone++;
      progress('Link test');
    });
    linkTest.verdict = linkVerdict(steps);
    linkTest.steps = steps.map(summariseLinkStep);
  } catch (e) {
    // Not a link failure (those are counted as attempts): e.g. the browser refused the report.
    linkTest.error = toStepError(e, rec);
    progress('Link test', LinkTestRounds * 2 - linkDone);
  }

  // 2. Known areas, then the probe sweep, then the changing areas again.
  const blockClient = new ModbusClient(rec, BlockOptions);
  const blocks: RegisterRead[] = [];
  for (const [address, count] of KnownBlocks) {
    blocks.push(await readBlock(blockClient, rec, at, address, count, 1));
    progress(`Registers ${address}–${address + count - 1}`);
  }
  const probeClient = new ModbusClient(rec, ProbeOptions);
  // A refused block (the device answered, with an exception): read each register on its own, to
  // see which ones it refuses. Not after a timeout: on a silent device each would cost seconds.
  const readOneByOne = async (block: RegisterRead) => {
    if (block.ok || block.error?.kind !== 'exception' || block.count < 2) return;
    total += block.count;
    block.oneByOne = [];
    for (let a = block.address; a < block.address + block.count; a++) {
      block.oneByOne.push(await readBlock(probeClient, rec, at, a, 1));
      progress(`Register ${a} on its own`);
    }
  };
  // In a refused block, the longest reads accepted from its start and up to its end: tells what
  // rule the firmware applies (end address, count, a boundary inside).
  const findLimits = async (block: RegisterRead) => {
    const singles = block.oneByOne;
    if (!singles || block.pass !== 1) return;
    const planned = 2 * Math.ceil(Math.log2(block.count));
    total += planned;
    let used = 0;
    const tries: RegisterRead[] = [];
    const accepted = async (address: number, count: number) => {
      const r = await readBlock(probeClient, rec, at, address, count);
      tries.push(r);
      if (used < planned) {
        used++;
        progress(`Registers ${address}–${address + count - 1}`);
      }
      return r.ok;
    };
    // n = 1 is the single read already done; n = count is the refused block.
    const longest = async (singleOk: boolean, fits: (n: number) => Promise<boolean>) => {
      if (!singleOk) return 0;
      let lo = 1;
      let hi = block.count - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (await fits(mid)) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    const end = block.address + block.count;
    const longestFromStart = await longest(singles[0].ok, (n) => accepted(block.address, n));
    const longestToEnd = await longest(singles[singles.length - 1].ok, (n) => accepted(end - n, n));
    block.limits = { longestFromStart, longestToEnd, tries };
    if (used < planned) progress('Block limits', planned - used);
  };
  for (const block of blocks) {
    await readOneByOne(block);
    await findLimits(block);
  }
  const probeResults: RegisterRead[] = [];
  for (const [address, count] of probes) {
    probeResults.push(await readBlock(probeClient, rec, at, address, count));
    progress(`Probing registers ${address}–${address + count - 1}`);
  }
  for (const [address, count] of SecondPassBlocks) {
    const block = await readBlock(blockClient, rec, at, address, count, 2);
    blocks.push(block);
    progress(`Registers ${address}–${address + count - 1} again`);
    await readOneByOne(block);
  }

  // 3. What termio-log makes of it, through the same calls the app uses.
  const interpreted: Record<string, Interpreted<unknown>> = {};
  const deviceClient = new ModbusClient(rec, BlockOptions);
  const attempt = async <T>(key: string, step: string, read: () => Promise<T>): Promise<T | null> => {
    try {
      const value = await read();
      interpreted[key] = { ok: true, value: plain(value) };
      return value;
    } catch (e) {
      interpreted[key] = { ok: false, error: toStepError(e, rec) };
      return null;
    } finally {
      progress(step);
    }
  };
  let device: LoggerDevice | null = null;
  await attempt('info', 'Connecting as termio-log does', async () => {
    device = await createLoggerDevice(deviceClient);
    return device.info;
  });
  if (device) {
    const d: LoggerDevice = device;
    await attempt('clock', 'Clock', async () => ({ device: formatIso(await d.readClock()), computer: formatIso(naiveNow()) }));
    const logging = await attempt('logging', 'Recording settings', () => d.readLoggingConfig());
    await attempt('live', 'Live reading', () => d.readLive());
    await attempt('thresholds', 'Thresholds', () => d.readThresholds());
    await attempt('calibration', 'Calibration', () => d.readCalibration());
    const plan = await attempt('downloadPlan', 'Stored samples', () => d.readDownloadPlan());
    await attempt('capacity', 'Capacity', async () => {
      if (!logging || !plan) throw new Error('Needs the recording settings and the stored count.');
      return d.estimateCapture(logging, plan.total);
    });
  } else {
    progress('Skipped (could not connect)', interpretSteps - 1);
  }

  // 4. Up to maxSamples stored samples, raw batches first.
  const samples: SamplesSection = { batches: [], decoded: [] };
  if (!options.allowWrites) {
    samples.skipped = 'Not a TermioLog logger (USB IDs): samples need a write, so they were not read.';
  } else {
    await readSamples(new ModbusClient(rec, BlockOptions), rec, blocks[0], maxSamples, samples, (units) => progress('Samples', units), sampleUnits);
  }
  options.onProgress?.(total, total, 'Done');

  return {
    durationMs: at(),
    linkTest,
    interpreted,
    registers: {
      blocks,
      probe: {
        range: [ProbeRange.from, ProbeRange.to],
        chunk: ProbeRange.chunk,
        timeoutMs: ProbeOptions.firstByteTimeoutMs!,
        skipped: [...ProbeSkip],
        results: probeResults,
      },
    },
    samples,
    exchanges: rec.toJSON(),
  };
}

/** Chunks of the probe range that the known blocks do not cover, split around skipped registers. */
export function probeChunks(): [number, number][] {
  const covered = (a: number) => ProbeSkip.has(a) || KnownBlocks.some(([s, n]) => a >= s && a < s + n);
  const chunks: [number, number][] = [];
  for (let base = ProbeRange.from; base <= ProbeRange.to; base += ProbeRange.chunk) {
    let start = -1;
    for (let a = base; a < Math.min(base + ProbeRange.chunk, ProbeRange.to + 1); a++) {
      if (!covered(a) && start < 0) start = a;
      if (covered(a) && start >= 0) {
        chunks.push([start, a - start]);
        start = -1;
      }
    }
    const end = Math.min(base + ProbeRange.chunk, ProbeRange.to + 1);
    if (start >= 0) chunks.push([start, end - start]);
  }
  return chunks;
}

async function readBlock(
  client: ModbusClient,
  rec: RecordingTransport,
  at: () => number,
  address: number,
  count: number,
  pass?: number,
): Promise<RegisterRead> {
  const atMs = at();
  const base = { address, count, ...(pass !== undefined ? { pass } : {}), atMs };
  try {
    return { ...base, ok: true, words: hexWords(await client.readHoldingRegisters(address, count)) };
  } catch (e) {
    return { ...base, ok: false, error: toStepError(e, rec) };
  }
}

async function readSamples(
  client: ModbusClient,
  rec: RecordingTransport,
  block1: RegisterRead,
  maxSamples: number,
  out: SamplesSection,
  progress: (units: number) => void,
  units: number,
) {
  let used = 0;
  const step = (n = 1) => {
    used += n;
    progress(n);
  };
  const finish = () => progress(units - used);
  if (!block1.ok || !block1.words) {
    out.skipped = 'Registers 0–28 could not be read.';
    return finish();
  }
  const b1 = parseWords(block1.words);
  const stored = C.decodePackedIndex(b1.slice(Reg.WriteIndex, Reg.WriteIndex + 2));
  const requested = Math.min(maxSamples, stored);
  out.stored = stored;
  out.requested = requested;
  if (requested === 0) {
    out.skipped = 'No stored samples.';
    return finish();
  }

  let original: number[];
  try {
    original = await client.readHoldingRegisters(Reg.ReadIndex, 2);
  } catch (e) {
    out.skipped = `Could not read the read index (regs 13–14), so nothing was written: ${toStepError(e, rec).message}`;
    return finish();
  }
  step();
  out.readIndexBefore = { words: hexWords(original), index: C.decodePackedIndex(original) };

  const words: number[] = [];
  const seek = (index: number) => client.writeMultipleRegisters(Reg.ReadIndex, C.encodePackedIndex(index, C.loByte(original[1])));
  const batchUnits = units - 3;
  let shown = 0;
  try {
    let failures = 0;
    let next = 1;
    await seek(next);
    step();
    for (let batch = 0; batch < MaxBatches && words.length / 2 < requested; batch++) {
      try {
        const got = await client.readStream(Reg.LogStream);
        out.batches.push({ readIndex: next, ok: true, wordCount: got.length, words: hexWords(got) });
        failures = 0;
        if (got.length < 2) break;
        words.push(...got.slice(0, (got.length >> 1) << 1));
        next = words.length / 2 + 1;
      } catch (e) {
        out.batches.push({ readIndex: next, ok: false, error: toStepError(e, rec) });
        if (++failures > MaxBatchFailures) break;
        await seek(next);
      }
      const nowShown = Math.floor((Math.min(words.length / 2, requested) / requested) * batchUnits);
      if (nowShown > shown) {
        step(nowShown - shown);
        shown = nowShown;
      }
    }
  } catch (e) {
    out.batches.push({ readIndex: words.length / 2 + 1, ok: false, error: toStepError(e, rec) });
  } finally {
    if (shown < batchUnits) step(batchUnits - shown);
    try {
      await client.writeMultipleRegisters(Reg.ReadIndex, original);
      out.readIndexRestored = true;
    } catch (e) {
      out.readIndexRestored = false;
      out.restoreError = toStepError(e, rec);
    }
    step();
  }

  const start = tryDecode(() => C.decodeDateTime(b1.slice(Reg.StartTime, Reg.StartTime + 4)));
  const interval = C.decodeInterval(b1.slice(Reg.Interval, Reg.Interval + 2));
  const hasHumidity = b1[Reg.DeviceType] >> 8 === 0x02;
  for (let i = 0; i < requested && i * 2 + 1 < words.length; i++) {
    const [w0, w1] = [words[i * 2], words[i * 2 + 1]];
    const { temp, hum } = C.decodeTempHumPair(w0, w1);
    const time = start ? new Date(start.getTime() + interval * 1000 * i) : null;
    out.decoded.push({
      index: i + 1,
      raw: hexWords([w0, w1]),
      time: time && !Number.isNaN(time.getTime()) ? formatIso(time) : null,
      temperature: temp,
      humidity: hasHumidity ? hum : null,
    });
  }
}

function summariseLinkStep(s: LinkTestStep) {
  const ok = s.attempts.filter((a) => a.outcome === 'ok');
  return {
    registers: s.registers,
    expectedBytes: s.expectedBytes,
    ok: ok.length,
    attempts: s.attempts.length,
    avgMs: ok.length ? Math.round(ok.reduce((t, a) => t + a.elapsedMs, 0) / ok.length) : null,
    outcomes: s.attempts.map((a) => (a.outcome === 'ok' ? 'ok' : `${a.outcome} (${a.bytesReceived} bytes)`)),
  };
}

export function toStepError(e: unknown, rec?: RecordingTransport): StepError {
  const message = e instanceof Error ? e.message : String(e);
  const bytesReceived = rec?.lastRxLength;
  const code = /exception code (\d+)/.exec(message);
  const kind: StepError['kind'] = code
    ? 'exception'
    : /Timed out/.test(message)
      ? 'timeout'
      : /CRC/.test(message)
        ? 'crc'
        : /too short|Length mismatch|Unexpected function/.test(message)
          ? 'garbled'
          : 'other';
  return { kind, message, ...(code ? { code: Number(code[1]) } : {}), ...(bytesReceived !== undefined ? { bytesReceived } : {}) };
}

export const hexWords = (words: readonly number[]) => words.map((w) => w.toString(16).toUpperCase().padStart(4, '0')).join(' ');
export const parseWords = (text: string) => (text ? text.split(' ').map((h) => parseInt(h, 16)) : []);

function tryDecode<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

/** JSON-friendly copy: naive device Dates as ISO wall-clock times. */
function plain(value: unknown): unknown {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : formatIso(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}

/** Records every request and the raw bytes that came back for it, before any parsing. */
export class RecordingTransport implements ByteTransport {
  readonly exchanges: Exchange[] = [];
  private current: (Exchange & { bytes: number[]; sentAt: number }) | null = null;

  constructor(
    private readonly inner: ByteTransport,
    private readonly at: () => number,
  ) {}

  get isOpen() {
    return this.inner.isOpen;
  }
  open() {
    return this.inner.open();
  }
  close() {
    return this.inner.close();
  }
  purge() {
    this.inner.purge();
  }
  /** Bytes received for the latest request. */
  get lastRxLength() {
    return this.current?.bytes.length;
  }

  async write(frame: Uint8Array) {
    const atMs = this.at();
    this.current = { atMs, tx: toHex(frame), rx: '', ms: 0, bytes: [], sentAt: atMs };
    const entry = this.current;
    this.exchanges.push(entry);
    await this.inner.write(frame);
    entry.sentAt = this.at();
  }

  async readByte(timeoutMs: number) {
    const b = await this.inner.readByte(timeoutMs);
    const entry = this.current;
    if (entry) {
      if (b >= 0) {
        entry.bytes.push(b);
        entry.rx = toHex(entry.bytes);
      }
      entry.ms = this.at() - entry.sentAt;
    }
    return b;
  }

  /** The exchanges without the working fields. */
  toJSON() {
    return this.exchanges.map(({ atMs, tx, rx, ms }) => ({ atMs, tx, rx, ms }));
  }
}
