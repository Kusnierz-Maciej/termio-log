// A fake FT260 HIDDevice in front of the byte-level XML mock: what the chip does with the setup
// and data reports, its 0xE0 read-back, and the logger's answers split into input reports of
// varying size with an unasked status report first. Used by ft260.test.ts and session-lines.test.ts.
import type { XmlMockTransport } from '../src/hal/xml-mock-transport';

/** A fake FT260 UART interface: data reports go to the mock logger, its answer comes back as input reports. */
export class FakeFt260 extends EventTarget {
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
  /** What the chip reports back for 0xE0 (with the report ID first, as Chrome gives it). */
  settings = [0xe0, 3, 0x80, 0x25, 0, 0, 8, 0, 0, 0];
  async sendFeatureReport(id: number, data: Uint8Array) {
    this.features.push([id, ...data]);
    if (id === 0xa1 && data[0] === 0x03) this.settings[1] = data[1];
    if (id === 0xa1 && data[0] === 0x42) this.settings.splice(2, 4, ...data.subarray(1, 5));
  }
  async receiveFeatureReport(id: number) {
    if (id !== 0xe0) throw new Error('not supported');
    return new DataView(Uint8Array.from(this.settings).buffer);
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
