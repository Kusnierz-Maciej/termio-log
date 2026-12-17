// @vitest-environment happy-dom
// The read-only dump of an XML logger, against the byte-level mock serving the synthetic files.
// Mirrors XmlDumpTests.cs (same JSON format). happy-dom for DOMParser.
import { describe, expect, it } from 'vitest';
import { expectedUartSettings } from '../src/hal/ft260';
import { DumpAllowed, dumpCommands, dumpJson, readDumpReply } from '../src/hal/xml-dump';
import type { XmlMockTransport } from '../src/hal/xml-mock-transport';
import { xmlSampleMock } from '../src/hal/xml-samples';
import { Forbidden, XmodemCommandClient, payloadText } from '../src/hal/xmodem';

const fast = { replyTimeoutMs: 5, commandRetries: 1 };
async function dumpAll(mock: XmlMockTransport) {
  const client = new XmodemCommandClient(mock, fast);
  const replies = [];
  for (const c of DumpAllowed) replies.push(await readDumpReply(client, c));
  return replies;
}

describe('XML dump', () => {
  it('only reading commands are sent', async () => {
    expect(dumpCommands()).toEqual(['c', 'a', 'd', 'X', 'x', 'f']);
    expect(dumpCommands('f, a')).toEqual(['a', 'f']);
    expect(() => dumpCommands('a,D,s')).toThrow(/Refused: D s \(changes or harms/);
    await expect(readDumpReply(new XmodemCommandClient(xmlSampleMock()), 'e')).rejects.toThrow(RangeError);
    for (const c of DumpAllowed) expect(Forbidden.has(c)).toBe(false);
  });

  it('every reply is kept with its bytes, text and check', async () => {
    const mock = xmlSampleMock();
    const replies = await dumpAll(mock);
    expect(mock.commands).toEqual(DumpAllowed);
    for (const r of replies) expect(r.ok, r.error ?? '').toBe(true);
    expect(replies[0].raw.length % 128).toBe(0);
    expect(replies[0].text).toBe(payloadText(new TextEncoder().encode(mock.files.get('c')!)));
    expect(replies.map((r) => r.check)).toEqual([
      'configuration: 2 converters (sensor0, sensor1), 8 commands (c a d f R S A e)',
      'tree: 27 values, 12 locked',
      'changes: 4 values, 0 locked',
      'errors: rtc 3, sensor0 1',
      null,
      'data: 3 recordings, 7 samples',
    ]);
    expect(replies[3].raw).toEqual(new TextEncoder().encode(mock.errorsText));
  });

  it('a refusal or an unreadable file is recorded and the dump goes on', async () => {
    const mock = xmlSampleMock();
    mock.files.delete('a');
    mock.files.set('d', '<files/>');
    const replies = await dumpAll(mock);
    expect(replies[1]).toMatchObject({ ok: false, text: '', check: null });
    expect(replies[1].error).toBeTruthy();
    expect(replies[2].check).toMatch(/^not read: /);
    expect(replies[5].ok).toBe(true);
  });

  it('JSON holds the header, device and replies, as the CLI writes it', async () => {
    const replies = await dumpAll(xmlSampleMock());
    const json = dumpJson({
      tool: 'termiolog test',
      taken: new Date(2026, 11, 17, 10, 30, 0),
      device: { transport: 'FT260 0403:6030', uartSettings: expectedUartSettings(), uartSetupConfirmed: true },
      replies,
    });
    const file = JSON.parse(json);
    expect(file).toMatchObject({ format: 'termiolog-xml-dump', version: 1, taken: '2026-12-17T10:30:00' });
    expect(file.device.uartSettings).toEqual({ flowControl: 4, baudRate: 57600, dataBits: 8, parity: 0, stopBits: 0, breaking: 0 });
    expect(Object.keys(file.replies[0])).toEqual(['command', 'ok', 'error', 'ms', 'bytes', 'check', 'text', 'raw']);
    expect(Uint8Array.from(atob(file.replies[0].raw), (c) => c.charCodeAt(0))).toEqual(replies[0].raw);
    expect(file.replies[0].bytes).toBe(replies[0].raw.length);
  });
});
