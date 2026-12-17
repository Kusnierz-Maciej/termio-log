// The FTDI FT260 USB-HID ↔ UART bridge of the XML loggers (0403:6030) over WebHID. Mirrors
// TermioLog.Hal/Transport/Ft260.cs and Ft260Transport.cs: the UART setup (feature report 0xA1),
// data out (output report 0xFE, [len, data…]), data in (input reports 0xF0–0xFE, [len, data…]).
// Request codes and report IDs from the Linux driver's enums (drivers/hid/hid-ft260.c), the 0xFE
// data report and the little-endian baud rate from LogSoft. The setup payload values are
// assumptions (docs/hardware-checks.md § 3). Nothing here has run on an FT260 yet.

import type { ByteTransport } from './transport';

export const Ft260Filter: HIDDeviceFilter = { vendorId: 0x0403, productId: 0x6030 };
export const SystemSettings = 0xa1;
export const SetUartMode = 0x03;
export const SetUartBaudRate = 0x42;
export const SetUartDataBit = 0x43;
export const SetUartParity = 0x44;
export const SetUartStopBit = 0x45;
export const SetUartBreaking = 0x46;
/** UART mode (flow control): 0 off, 1 RTS/CTS, 2 DTR/DSR, 3 XON/XOFF, 4 none (Linux driver). */
export const UartNoFlowControl = 4;
export const UartReportMin = 0xf0;
export const UartReportMax = 0xfe;
/** Most data bytes in one report (0xFE). */
export const MaxPayload = 60;
/** The logger's UART: 57600 8N1, no flow control. */
export const LoggerBaudRate = 57600;

/** The feature reports that set the UART up, in order, each with its report ID first. */
export function uartSetup(baudRate = LoggerBaudRate): Uint8Array[] {
  return [
    [SystemSettings, SetUartMode, UartNoFlowControl],
    [SystemSettings, SetUartBaudRate, baudRate & 0xff, (baudRate >> 8) & 0xff, (baudRate >> 16) & 0xff, (baudRate >>> 24) & 0xff],
    [SystemSettings, SetUartDataBit, 8],
    [SystemSettings, SetUartParity, 0],
    [SystemSettings, SetUartStopBit, 0],
    [SystemSettings, SetUartBreaking, 0],
  ].map((r) => Uint8Array.from(r));
}

/** The output reports for a run of bytes: [0xFE, len, data…], at most 60 data bytes each. */
export function dataReports(data: Uint8Array): Uint8Array[] {
  const reports: Uint8Array[] = [];
  for (let at = 0; at < data.length; at += MaxPayload) {
    const part = data.subarray(at, at + MaxPayload);
    const report = new Uint8Array(2 + part.length);
    report[0] = UartReportMax;
    report[1] = part.length;
    report.set(part, 2);
    reports.push(report);
  }
  return reports;
}

/**
 * The UART bytes in an input report (WebHID gives the ID apart from the data): the len bytes after
 * the length of a 0xF0–0xFE report; empty for any other report (0xB1, 0xE0, 0xE1 may come unasked)
 * or a bad length.
 */
export function uartData(reportId: number, data: Uint8Array): Uint8Array {
  if (reportId < UartReportMin || reportId > UartReportMax || data.length < 1) return new Uint8Array();
  const n = data[0];
  return n <= data.length - 1 ? data.subarray(1, 1 + n) : new Uint8Array();
}

/** The FT260's UART interface: the one with the 0xFE output report (the chip may also show I²C). */
export const hasUartReports = (d: HIDDevice) => d.collections.some((c) => c.outputReports?.some((r) => r.reportId === UartReportMax));

export const isFt260 = (d: HIDDevice) => d.vendorId === Ft260Filter.vendorId && d.productId === Ft260Filter.productId;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class WebFt260Transport implements ByteTransport {
  private queue: number[] = [];
  private head = 0;
  private waiter: (() => void) | null = null;
  private readonly onInput = (e: HIDInputReportEvent) => {
    const bytes = uartData(e.reportId, new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
    if (!bytes.length) return; // status and interrupt reports carry no UART bytes
    this.queue.push(...bytes);
    const w = this.waiter;
    this.waiter = null;
    w?.();
  };

  constructor(
    readonly device: HIDDevice,
    private readonly baudRate = LoggerBaudRate,
  ) {}

  get isOpen() {
    return this.device.opened;
  }

  async open() {
    if (!hasUartReports(this.device)) throw new Error('This FT260 interface is not its UART (only I²C?).');
    if (!this.device.opened) await this.device.open();
    this.device.addEventListener('inputreport', this.onInput);
    for (const r of uartSetup(this.baudRate)) await this.device.sendFeatureReport(r[0], r.slice(1));
    await sleep(40); // as LogSoft after opening
  }

  async close() {
    this.device.removeEventListener('inputreport', this.onInput);
    if (this.device.opened) await this.device.close();
  }

  /** All reports of a write queued at once: an XMODEM block must not pause (20 ms between bytes). */
  async write(frame: Uint8Array) {
    await Promise.all(dataReports(frame).map((r) => this.device.sendReport(r[0], r.slice(1))));
  }

  async readByte(timeoutMs: number): Promise<number> {
    if (this.head < this.queue.length) return this.take();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((resolve) => {
      this.waiter = resolve;
      timer = setTimeout(resolve, timeoutMs);
    });
    clearTimeout(timer);
    this.waiter = null;
    return this.head < this.queue.length ? this.take() : -1;
  }

  purge() {
    this.queue = [];
    this.head = 0;
  }

  private take(): number {
    const b = this.queue[this.head++];
    if (this.head > 4096) {
      this.queue = this.queue.slice(this.head);
      this.head = 0;
    }
    return b;
  }
}
