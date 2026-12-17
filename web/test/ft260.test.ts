// The FT260 bridge's report framing (mirrors Ft260Tests.cs), and the WebHID transport end to end:
// a fake FT260 HIDDevice in front of the byte-level XML mock logger, the XMODEM client reading a
// file through it. Codes from the Linux driver and LogSoft; not run on an FT260 yet.
import { describe, expect, it } from 'vitest';
import { WebFt260Transport, dataReports, uartData, uartSetup } from '../src/hal/ft260';
import { XmlMockTransport } from '../src/hal/xml-mock-transport';
import { XmodemCommandClient, payloadText, xmodemBlock } from '../src/hal/xmodem';

/** A fake FT260 UART interface: data reports go to the mock logger, its answer comes back as input reports. */
class FakeFt260 extends EventTarget {
  opened = false;
  readonly vendorId = 0x0403;
  readonly productId = 0x6030;
  collections = [{ outputReports: [{ reportId: 0xfe }] }];
  readonly features: number[][] = [];
  readonly sent: number[][] = [];
  constructor(readonly logger: XmlMockTransport) {
    super();
  }
  async open() {
    this.opened = true;
  }
  async close() {
    this.opened = false;
  }
  async sendFeatureReport(id: number, data: Uint8Array) {
    this.features.push([id, ...data]);
  }
  async sendReport(id: number, data: Uint8Array) {
    this.sent.push([id, ...data]);
    await this.logger.write(data.subarray(1, 1 + data[0]));
    // The answer in reports of varying size (ID 0xF0 + (len − 1) / 4), with an unasked status report first.
    this.input(0xb1, [1, 0x43]);
    const out: number[] = [];
    for (let b = await this.logger.readByte(); b >= 0; b = await this.logger.readByte()) out.push(b);
    for (let at = 0; at < out.length; ) {
      const n = Math.min(at % 2 ? 7 : 60, out.length - at);
      this.input(0xf0 + Math.floor((n - 1) / 4), [n, ...out.slice(at, at + n), 0, 0]);
      at += n;
    }
  }
  private input(reportId: number, bytes: number[]) {
    const e = Object.assign(new Event('inputreport'), { reportId, data: new DataView(Uint8Array.from(bytes).buffer) });
    this.dispatchEvent(e);
  }
}

describe('FT260 bridge', () => {
  it('UART setup: 57600 8N1 without flow control, the baud rate little-endian', () => {
    const setup = uartSetup().map((r) => [...r]);
    expect(setup).toEqual([
      [0xa1, 0x03, 0x04],
      [0xa1, 0x42, 0x00, 0xe1, 0x00, 0x00],
      [0xa1, 0x43, 0x08],
      [0xa1, 0x44, 0x00],
      [0xa1, 0x45, 0x00],
      [0xa1, 0x46, 0x00],
    ]);
    expect([...uartSetup(9600)[1]]).toEqual([0xa1, 0x42, 0x80, 0x25, 0x00, 0x00]);
  });

  it('data goes out in reports of at most 60 bytes', () => {
    const block = xmodemBlock(1, new TextEncoder().encode('data'));
    const reports = dataReports(block);
    expect(reports.map((r) => [r[0], r[1], r.length])).toEqual([
      [0xfe, 60, 62],
      [0xfe, 60, 62],
      [0xfe, 13, 15],
    ]);
    expect(Uint8Array.from(reports.flatMap((r) => [...r.subarray(2)]))).toEqual(block);
    expect(dataReports(new Uint8Array())).toEqual([]);
  });

  it('input reports give their UART bytes and nothing else', () => {
    expect([...uartData(0xf0, Uint8Array.of(2, 0x4f, 0x4b, 0, 0))]).toEqual([0x4f, 0x4b]);
    expect([...uartData(0xb1, Uint8Array.of(1, 0x43))]).toEqual([]);
    expect([...uartData(0xe0, Uint8Array.of(1, 0x43))]).toEqual([]);
    expect([...uartData(0xf3, Uint8Array.of(9, 1, 2))]).toEqual([]);
  });

  it('end to end: the XMODEM client reads a file through the bridge', async () => {
    const logger = new XmlMockTransport();
    const text = '<tploggerdata>' + '<var name="x" type="integer">1</var>'.repeat(10) + '</tploggerdata>';
    logger.files.set('a', text);
    logger.corruptBlock = 2;
    const device = new FakeFt260(logger);
    const transport = new WebFt260Transport(device as unknown as HIDDevice);
    await transport.open();
    expect(device.features).toEqual(uartSetup().map((r) => [...r]));
    const data = await new XmodemCommandClient(transport).readFile('a');
    expect(payloadText(data)).toBe(text);
    // Every block went out as 0xFE reports of at most 60 bytes.
    expect(device.sent.every(([id, n]) => id === 0xfe && n <= 60)).toBe(true);
    await transport.close();
    expect(device.opened).toBe(false);
  });

  it('refuses an interface without the UART reports', async () => {
    const device = new FakeFt260(new XmlMockTransport());
    device.collections = [{ outputReports: [{ reportId: 0xd0 }] }];
    await expect(new WebFt260Transport(device as unknown as HIDDevice).open()).rejects.toThrow(/not its UART/);
  });
});
