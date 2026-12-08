// The diagnostics dump (hal/diagnostics.ts) and its file (app/diagnostics-file.ts), against the
// in-memory MockTransport.
import { describe, expect, it } from 'vitest';
import { createDemoTransport } from '../src/app/demo';
import { buildDiagnosticsFile, collectedText, diagnosticsFileName, isoWithOffset } from '../src/app/diagnostics-file';
import * as C from '../src/hal/codec';
import { KnownBlocks, ProbeRange, collectDiagnostics, parseWords, probeChunks } from '../src/hal/diagnostics';
import { MockTransport } from '../src/hal/mock-transport';
import { Reg } from '../src/hal/reg';

/** A temp-only logger with `count` stored samples and the read index left at 187. */
function logger(count: number) {
  const mock = createDemoTransport('temp');
  mock.logRecords.length = 0;
  for (let i = 0; i < count; i++) mock.logRecords.push(C.encodeTempHumPair(20 + (i % 10) / 10, 0));
  mock.syncWriteIndexToRecords();
  mock.load(Reg.ReadIndex, ...C.encodePackedIndex(187, 0x42));
  return mock;
}

const writes = (exchanges: { tx: string }[]) => exchanges.filter((e) => ['06', '10'].includes(e.tx.split(' ')[1]));

const env = { app: null, userAgent: 'test', timeZone: 'UTC', source: 'demo' as const, hid: null };

describe('diagnostics dump', () => {
  it('reads the known areas, termio-log’s view and up to 100 samples, then restores the read index', async () => {
    const mock = logger(250);
    const before = Uint16Array.from(mock.registers);
    const data = await collectDiagnostics(mock, { allowWrites: true });

    const firstPass = data.registers.blocks.filter((b) => b.pass === 1);
    expect(firstPass.map((b) => [b.address, b.count])).toEqual(KnownBlocks.map(([a, n]) => [a, n]));
    expect(firstPass.every((b) => b.ok)).toBe(true);
    expect(data.registers.blocks.filter((b) => b.pass === 2)).toHaveLength(2);
    expect(parseWords(firstPass[0].words!)[Reg.DeviceType]).toBe(0x0310);

    expect(data.interpreted.info).toMatchObject({ ok: true, value: { deviceType: 0x0310, hasHumidity: false } });
    for (const key of ['clock', 'logging', 'live', 'thresholds', 'calibration', 'downloadPlan', 'capacity'])
      expect(data.interpreted[key]?.ok, key).toBe(true);

    expect(data.samples).toMatchObject({ stored: 250, requested: 100, readIndexRestored: true });
    expect(data.samples.readIndexBefore?.index).toBe(187);
    expect(data.samples.decoded).toHaveLength(100);
    expect(data.samples.decoded[0]).toMatchObject({ index: 1, temperature: 20 });
    expect(data.samples.decoded[99]).toMatchObject({ index: 100, temperature: 20.9 });
    expect(data.samples.batches.map((b) => b.readIndex)).toEqual([1, 63]);

    // Nothing changed on the device: the read index words are back, low byte included.
    expect(Array.from(mock.registers)).toEqual(Array.from(before));
    expect(data.exchanges.length).toBeGreaterThan(probeChunks().length);
  });

  it('reads fewer samples when fewer are stored, and none when there are none', async () => {
    expect((await collectDiagnostics(logger(7), { allowWrites: true })).samples.decoded).toHaveLength(7);
    const empty = await collectDiagnostics(logger(0), { allowWrites: true });
    expect(empty.samples).toMatchObject({ stored: 0, skipped: 'No stored samples.' });
    expect(writes(empty.exchanges)).toHaveLength(0);
  });

  it('writes nothing at all when writes are not allowed', async () => {
    const mock = logger(50);
    const data = await collectDiagnostics(mock, { allowWrites: false });
    expect(writes(data.exchanges)).toHaveLength(0);
    expect(data.samples.skipped).toMatch(/Not a TermioLog logger/);
    expect(data.samples.decoded).toHaveLength(0);
  });

  it('re-seeks after a lost batch and still restores the read index', async () => {
    const mock = logger(100);
    mock.dropNextStreamReplies = 1;
    const data = await collectDiagnostics(mock, { allowWrites: true });
    expect(data.samples.batches.map((b) => b.ok)).toEqual([false, true, true]);
    expect(data.samples.decoded.map((s) => s.temperature).slice(0, 3)).toEqual([20, 20.1, 20.2]);
    expect(data.samples.readIndexRestored).toBe(true);
    expect(C.decodePackedIndex([mock.registers[Reg.ReadIndex], mock.registers[Reg.ReadIndex + 1]])).toBe(187);
  });

  it('reads a refused block one register at a time, to find the refused ones', async () => {
    const mock = logger(5);
    mock.illegalAddresses.add(40);
    const seen: [number, number][] = [];
    const data = await collectDiagnostics(mock, { allowWrites: true, onProgress: (d, t) => seen.push([d, t]) });
    const refused = data.registers.blocks.filter((b) => b.address === 29);
    expect(refused.map((b) => b.pass)).toEqual([1, 2]);
    for (const block of refused) {
      expect(block.error).toMatchObject({ kind: 'exception', code: 2 });
      expect(block.oneByOne).toHaveLength(28);
      expect(block.oneByOne!.filter((r) => !r.ok).map((r) => r.address)).toEqual([40]);
      expect(block.oneByOne!.find((r) => r.address === 41)).toMatchObject({ ok: true, count: 1 });
    }
    // Blocks that were read whole are not split.
    expect(data.registers.blocks.filter((b) => b.oneByOne)).toHaveLength(2);
    expect(buildDiagnosticsFile(data, env, { model: '', issue: '' }).summary.refusedRegisters).toEqual([40]);
    // The planned total grew by the extra reads (2 × 28 single reads, plus 2 × 5 planned for the
    // block-limit search in the first pass), and the bar still ends full.
    expect(seen.at(-1)![0]).toBe(seen.at(-1)![1]);
    expect(seen.at(-1)![1]).toBe(seen[0][1] + 56 + 10);
  });

  it('finds the longest reads accepted inside a refused block', async () => {
    const mock = logger(5);
    // A firmware that refuses reads in 29–56 ending past reg 49, unless they are single registers.
    mock.acceptRead = (a, n) => n === 1 || a + n <= 50 || a > 56;
    const seen: [number, number][] = [];
    const data = await collectDiagnostics(mock, { allowWrites: true, onProgress: (d, t) => seen.push([d, t]) });
    const [first, second] = data.registers.blocks.filter((b) => b.address === 29);
    expect(first.oneByOne!.every((r) => r.ok)).toBe(true);
    expect(first.limits).toMatchObject({ longestFromStart: 21, longestToEnd: 1 });
    expect(first.limits!.tries.length).toBeLessThanOrEqual(10);
    expect(second.limits).toBeUndefined(); // searched once, in the first pass
    const summary = buildDiagnosticsFile(data, env, { model: '', issue: '' }).summary;
    expect(summary.blockLimits).toEqual([{ address: 29, count: 28, longestFromStart: 21, longestToEnd: 1 }]);
    expect(seen.at(-1)![0]).toBe(seen.at(-1)![1]);
    expect(seen.every(([d], i) => i === 0 || d >= seen[i - 1][0])).toBe(true);
  });

  it('does not read one by one after a timeout', async () => {
    const mock = new MockTransport();
    mock.dropNextFrames = Number.MAX_SAFE_INTEGER;
    const data = await collectDiagnostics(mock, { allowWrites: true });
    expect(data.registers.blocks.some((b) => b.oneByOne)).toBe(false);
  });

  it('records every failure and goes on when the device never answers', async () => {
    const mock = new MockTransport();
    mock.dropNextFrames = Number.MAX_SAFE_INTEGER;
    const data = await collectDiagnostics(mock, { allowWrites: true });
    expect(data.linkTest.verdict).toBe('noReply');
    expect(data.registers.blocks.every((b) => !b.ok && b.error?.kind === 'timeout')).toBe(true);
    expect(data.interpreted.info).toMatchObject({ ok: false, error: { kind: 'timeout' } });
    expect(data.samples.skipped).toMatch(/0–28/);
    expect(data.exchanges.every((e) => e.rx === '')).toBe(true);
  });

  it('moves the progress bar forward to the end, one planned step at a time', async () => {
    const seen: [number, number][] = [];
    await collectDiagnostics(logger(250), { allowWrites: true, onProgress: (d, t) => seen.push([d, t]) });
    const total = seen[0][1];
    expect(seen.every(([, t]) => t === total)).toBe(true);
    expect(seen.every(([d], i) => i === 0 || d >= seen[i - 1][0])).toBe(true);
    expect(seen.at(-1)).toEqual([total, total]);
    // Every planned step was used: the last real step lands on the total before "Done".
    expect(seen.at(-2)![0]).toBe(total);
  });
});

describe('probe sweep', () => {
  it('covers the range once, without the known areas or the sample stream', () => {
    const covered = probeChunks().flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i));
    expect(new Set(covered).size).toBe(covered.length);
    expect(covered).not.toContain(Reg.LogStream);
    expect(covered).not.toContain(0);
    expect(covered).not.toContain(300);
    expect(covered).toContain(57);
    expect(covered).toContain(ProbeRange.to);
    expect(probeChunks().every(([, n]) => n >= 1 && n <= ProbeRange.chunk)).toBe(true);
  });
});

describe('diagnostics file', () => {
  it('wraps the dump with the format, what the user typed and a summary, and names the file by serial', async () => {
    const data = await collectDiagnostics(logger(5), { allowWrites: true });
    const file = buildDiagnosticsFile(data, env, { model: ' TERMIO 15 ', issue: '  shows 42 °C  ' });
    expect(file).toMatchObject({ format: 'termiolog-diagnostics', formatVersion: 1, user: { model: 'TERMIO 15', issue: 'shows 42 °C' } });
    expect(file.summary).toMatchObject({ termioLogConnects: true, deviceType: '0310', samplesRead: 5, samplesStored: 5, failedSteps: 0 });
    expect(diagnosticsFileName(file, '20261207-1403')).toBe('termiolog-diag-000012341903-20261207-1403.json');
    expect(JSON.parse(JSON.stringify(file)).data.samples.decoded).toHaveLength(5);
  });

  it('writes the local time with its offset', () => {
    expect(isoWithOffset(new Date(2026, 11, 7, 14, 3, 11, 402))).toMatch(/^2026-12-07T14:03:11\.402[+-]\d{2}:\d{2}$/);
  });
});

describe('collectedText (the dialog once collected)', () => {
  it('only the time and what to do; a warning when the download position was not put back', () => {
    const s = { readIndexRestored: true } as Parameters<typeof collectedText>[0];
    expect(collectedText(s, 4200)).toBe("Done in 4 s. Save the file and send it to us.\n\nIt includes the logger's name and serial number.");
    expect(collectedText({ ...s, readIndexRestored: false }, 4200)).toContain('download position could not be put back');
  });
});
