// Real-device transport over WebHID. Verified on hardware (Chrome, macOS, via a hub): the logger
// has no report IDs and 1-byte input/output reports, so each frame byte is one report
// sendReport(0, [b]), and each input report carries one byte at index 0.
//
// No pacing is needed in Chrome: sendReport resolves only once the device took the report (as on
// Windows), and 60/60 polls succeeded with 0 ms between bytes. writePacingMs is a fallback.

import type { HidTransport } from './transport';

export const LoggerFilter: HIDDeviceFilter = { vendorId: 0x7878, productId: 0x7000 };

export const isWebHidSupported = () => typeof navigator !== 'undefined' && 'hid' in navigator;

/** Ask the user to pick a logger (needs a user gesture). Null if they cancel. */
export async function requestLogger(): Promise<HIDDevice | null> {
  const [device] = await navigator.hid.requestDevice({ filters: [LoggerFilter] });
  return device ?? null;
}

/** Loggers this site already has permission for (no picker needed). */
export async function knownLoggers(): Promise<HIDDevice[]> {
  const all = await navigator.hid.getDevices();
  return all.filter((d) => isLogger(d));
}

export const isLogger = (d: HIDDevice) => d.vendorId === LoggerFilter.vendorId && d.productId === LoggerFilter.productId;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class WebHidTransport implements HidTransport {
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
    const report = new Uint8Array(1);
    for (const b of frame) {
      report[0] = b;
      await this.device.sendReport(0, report);
      if (this.writePacingMs > 0) await sleep(this.writePacingMs);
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
