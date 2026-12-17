// Real-device transport over WebHID. Verified on hardware (Chrome, macOS, via a hub): the logger
// has no report IDs and 1-byte input/output reports, so each frame byte is one report
// sendReport(0, [b]), and each input report carries one byte at index 0.
//
// The bytes of a frame are queued all at once (sendReport calls in order, awaited together). The
// logger drops a request that pauses in the middle: awaiting each byte let the page render between
// bytes, and on the Service page (protocol log redrawn per frame) every request then went
// unanswered. writePacingMs > 0 falls back to one byte at a time with that gap.

import { Ft260Filter, hasUartReports, isFt260 } from './ft260';
import type { LoggerLine } from './models';
import type { ByteTransport } from './transport';

/** The Modbus line's reader (TERMIO 15, TERMIOPLUS). */
export const LoggerFilter: HIDDeviceFilter = { vendorId: 0x7878, productId: 0x7000 };

/** Both lines: the Modbus reader and the XML loggers' FT260 bridge. */
export const LoggerFilters: HIDDeviceFilter[] = [LoggerFilter, Ft260Filter];

export const isWebHidSupported = () => typeof navigator !== 'undefined' && 'hid' in navigator;

/**
 * Ask the user to pick a logger of either line (needs a user gesture). Null if they cancel. An
 * FT260 may come as two interfaces (I²C and UART): the UART one is taken.
 */
export async function requestLogger(): Promise<HIDDevice | null> {
  const devices = await navigator.hid.requestDevice({ filters: LoggerFilters });
  return devices.find(isAnyLogger) ?? null;
}

/** Loggers this site already has permission for (no picker needed). */
export async function knownLoggers(): Promise<HIDDevice[]> {
  const all = await navigator.hid.getDevices();
  return all.filter(isAnyLogger);
}

/** The Modbus reader (7878:7000). */
export const isLogger = (d: HIDDevice) => d.vendorId === LoggerFilter.vendorId && d.productId === LoggerFilter.productId;

/** A logger of either line: the Modbus reader, or an FT260's UART interface. */
export const isAnyLogger = (d: HIDDevice) => isLogger(d) || (isFt260(d) && hasUartReports(d));

/** The line a device speaks, by its USB ID, never by its model name (docs/hal-split.md). */
export const loggerLine = (d: HIDDevice): LoggerLine | null => (isLogger(d) ? 'modbus' : isFt260(d) ? 'xml' : null);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class WebHidTransport implements ByteTransport {
  private queue: number[] = [];
  private head = 0;
  private waiter: (() => void) | null = null;
  private readonly onInput = (e: HIDInputReportEvent) => {
    this.queue.push(e.data.getUint8(0));
    const w = this.waiter;
    this.waiter = null;
    w?.();
  };

  constructor(
    readonly device: HIDDevice,
    private readonly writePacingMs = 0,
  ) {}

  get isOpen() {
    return this.device.opened;
  }

  async open() {
    if (!this.device.opened) await this.device.open();
    this.device.addEventListener('inputreport', this.onInput);
    await sleep(40); // the vendor app settles 40 ms after open
  }

  async close() {
    this.device.removeEventListener('inputreport', this.onInput);
    if (this.device.opened) await this.device.close();
  }

  async write(frame: Uint8Array) {
    if (this.writePacingMs <= 0) {
      await Promise.all(Array.from(frame, (b) => this.device.sendReport(0, Uint8Array.of(b))));
      return;
    }
    for (const b of frame) {
      await this.device.sendReport(0, Uint8Array.of(b));
      await sleep(this.writePacingMs);
    }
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
