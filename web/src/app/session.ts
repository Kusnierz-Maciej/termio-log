// The page's one connection to the logger. The Modbus client is
// not re-entrant and several parts of the page poll, so every call goes through run(), one at a
// time. After a link failure the next call reconnects. Also: only one browser tab may hold the
// logger (Web Locks), reconnect when it is plugged back in, and keep a protocol log.

import type { CommonLoggerDevice } from '../hal/device';
import type { FakeLoggerDevice } from '../hal/fake-device';
import { createLoggerDevice } from '../hal/logger-device';
import { ModbusClient, ModbusError, type FrameEvent } from '../hal/modbus';
import { type FeatureSet, featureSet } from '../hal/features';
import type { DeviceInfo, DeviceProfile, LiveReading } from '../hal/models';
import type { MockTransport } from '../hal/mock-transport';
import type { ByteTransport } from '../hal/transport';
import { WebFt260Transport } from '../hal/ft260';
import type { LoggerLine } from '../hal/models';
import { WebHidTransport, isAnyLogger, isWebHidSupported, knownLoggers, loggerLine } from '../hal/webhid-transport';
import { XmlLoggerDevice } from '../hal/xml-device';
import { XmlProtocolError, XmodemCommandClient } from '../hal/xmodem';
import { runLinkTest, type LinkTestStep } from '../hal/link-test';
import { type DemoModel, createDemoTransport, createXmlDemo, isXmlDemo, tickDemo, tickXmlDemo } from './demo';

export type SessionMode = 'none' | 'device' | 'demo';

export interface LoggedFrame extends FrameEvent {
  time: Date;
}

const LockName = 'termiolog-logger';
const MaxLoggedFrames = 1000;

export class Session extends EventTarget {
  mode: SessionMode = 'none';
  /** Identity of the logger; kept after a disconnect for display. */
  info: DeviceInfo | null = null;
  /** What the logger allows and its optional features, kept like info: the pages show or refuse by these. */
  profile: DeviceProfile | null = null;
  features: FeatureSet | null = null;
  /** Why the last connect or call failed; null while connected. */
  lastError: string | null = null;
  lastLive: LiveReading | null = null;
  /** When lastLive was read (Date.now() ms); 0 before any. */
  lastLiveAt = 0;
  readonly frames: LoggedFrame[] = [];

  private hid: HIDDevice | null = null;
  private transport: ByteTransport | null = null;
  private demo: MockTransport | null = null;
  /** The XML-like demo: a device with no transport underneath. */
  private fake: FakeLoggerDevice | null = null;
  private device: CommonLoggerDevice | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private releaseLock: (() => void) | null = null;
  /** A transport close still in progress; reopening waits for it. */
  private closing: Promise<void> = Promise.resolve();

  constructor() {
    super();
    if (isWebHidSupported()) {
      navigator.hid.addEventListener('disconnect', (e) => {
        if (e.device === this.hid) {
          this.hid = null;
          this.drop('The logger was unplugged.');
        }
      });
      navigator.hid.addEventListener('connect', (e) => {
        if (this.mode === 'device' && !this.hid && isAnyLogger(e.device)) {
          this.hid = e.device;
          void this.run(() => Promise.resolve()).catch(() => {});
        }
      });
    }
  }

  get isConnected() {
    return this.device !== null;
  }

  /** True while a call runs or waits: pollers skip a round instead of queueing behind a download. */
  get isBusy() {
    return this.pending > 0;
  }

  /** Reopen a logger this site already has permission for. False if there is none. */
  async resumeKnown(): Promise<boolean> {
    if (!isWebHidSupported()) return false;
    const [known] = await knownLoggers();
    if (!known) return false;
    await this.useDevice(known);
    return true;
  }

  /** Use a logger picked by the user (or found by resumeKnown) and connect. */
  async useDevice(hid: HIDDevice): Promise<void> {
    await this.disconnect();
    this.mode = 'device';
    this.hid = hid;
    await this.run(() => Promise.resolve());
  }

  /** Demo mode on a simulated logger: temperature + humidity unless told otherwise. */
  async useDemo(model: DemoModel = 'temp-hum'): Promise<void> {
    await this.disconnect();
    this.mode = 'demo';
    if (isXmlDemo(model)) this.fake = createXmlDemo(model === 'xml-hum');
    else this.demo = createDemoTransport(model);
    await this.run(() => Promise.resolve());
  }

  async disconnect(): Promise<void> {
    await this.enqueue(async () => {
      this.drop(null);
      this.mode = 'none';
      this.hid = null;
      this.demo = null;
      this.fake = null;
      this.info = null;
      this.profile = null;
      this.features = null;
      this.lastLive = null;
      this.lastLiveAt = 0;
      this.emit('state');
    });
  }

  /** Run a device call, connecting first if needed. Calls never overlap. */
  run<T>(op: (d: CommonLoggerDevice) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      const device = await this.ensureConnected();
      try {
        return await op(device);
      } catch (e) {
        if (isLinkFailure(e)) this.drop(errorText(e));
        throw e;
      }
    });
  }

  /** Read the live values (also feeds the status strip). */
  async readLive(): Promise<LiveReading> {
    const live = await this.run((d) => d.readLive());
    this.lastLive = live;
    this.lastLiveAt = Date.now();
    this.emit('live');
    return live;
  }

  /**
   * Run the link test on the raw transport, with the device connection closed for the test; it
   * opens again on the next call.
   */
  runLinkTest(rounds: number, onAttempt?: (done: number, total: number) => void): Promise<LinkTestStep[]> {
    return this.runRaw((t) => runLinkTest(t, rounds, onAttempt));
  }

  /** The line of the chosen logger (by its USB ID); null in Demo or before a logger is chosen. */
  get line(): LoggerLine | null {
    return this.hid ? loggerLine(this.hid) : null;
  }

  /**
   * Run op on the raw transport, with nothing else talking to the device. With no `other`, or
   * `other` being this session's device: the session's logger (or Demo), its connection closed
   * for the call and opened again on the next one. Otherwise `other` (any HID device the user
   * picked) is opened just for the call; the session's own connection stays as it is.
   *
   * `line` is the protocol op speaks: a device of the other line is refused before anything is
   * sent (Modbus bytes reaching an XML logger could be taken as commands, an erase among them).
   * Demo counts as Modbus, its link being the Modbus mock.
   */
  runRaw<T>(op: (t: ByteTransport) => Promise<T>, other?: HIDDevice, line: LoggerLine = 'modbus'): Promise<T> {
    return this.enqueue(async () => {
      const target = other ?? this.hid;
      const targetLine = target ? loggerLine(target) : 'modbus';
      if (targetLine === 'xml' && line !== 'xml')
        throw new Error('This is an XML logger (FT260): the Modbus tools would send it bytes it could take as commands.');
      if (targetLine !== 'xml' && line === 'xml') throw new Error('This is not an XML logger (FT260, 0403:6030).');
      if (other && other !== this.hid) {
        const t = new WebHidTransport(other);
        await t.open();
        try {
          return await op(t);
        } finally {
          await t.close().catch(() => {});
        }
      }
      this.drop(null);
      const transport = await this.openTransport();
      try {
        return await op(transport);
      } finally {
        if (this.mode === 'device') await (this.closing = transport.close().catch(() => {}));
        this.releaseTheLock();
      }
    });
  }

  /** Take the logger's identity again, e.g. after its name was changed. */
  refreshInfo() {
    if (!this.device) return;
    this.info = this.device.info;
    this.emit('state');
  }

  /** The chosen logger, if any (not in Demo). */
  get hidDevice(): HIDDevice | null {
    return this.hid;
  }

  clearFrames() {
    this.frames.length = 0;
    this.emit('frames');
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    this.pending++;
    const result = this.tail.then(task).finally(() => {
      this.pending--;
    });
    this.tail = result.catch(() => {});
    return result;
  }

  private async ensureConnected(): Promise<CommonLoggerDevice> {
    if (this.mode === 'demo' && this.demo) tickDemo(this.demo);
    if (this.mode === 'demo' && this.fake) tickXmlDemo(this.fake);
    if (this.device) return this.device;
    if (this.fake) {
      await this.fake.connect();
      return this.connected(this.fake);
    }
    try {
      this.transport = await this.openTransport();
      if (this.transport instanceof WebFt260Transport) {
        const xml = new XmlLoggerDevice(new XmodemCommandClient(this.transport));
        await xml.connect();
        return this.connected(xml);
      }
      const modbus = new ModbusClient(this.transport, {}, (f) => this.logFrame(f));
      return this.connected(await createLoggerDevice(modbus));
    } catch (e) {
      this.drop(errorText(e));
      throw e;
    }
  }

  private connected(device: CommonLoggerDevice): CommonLoggerDevice {
    this.device = device;
    this.info = device.info;
    this.profile = device.profile;
    this.features = featureSet(device);
    this.lastError = null;
    this.emit('state');
    return device;
  }

  private async openTransport(): Promise<ByteTransport> {
    if (this.fake) throw new Error('The XML-like demo logger is simulated without a link: there is nothing to test or dump.');
    if (this.mode === 'demo' && this.demo) {
      await this.demo.open();
      return this.demo;
    }
    if (this.mode !== 'device') throw new Error('Not connected: choose Connect or Demo.');
    if (!this.hid) throw new Error('No logger found. Plug it in (through a hub on Apple Silicon Macs).');
    await this.closing;
    if (!(await this.takeLock()))
      throw new Error('The logger is in use in another tab or window of this browser. Close it there first.');
    // The line by USB ID: the FT260 of an XML logger, or the Modbus reader.
    const t = loggerLine(this.hid) === 'xml' ? new WebFt260Transport(this.hid) : new WebHidTransport(this.hid);
    try {
      await t.open();
    } catch (e) {
      this.releaseTheLock();
      throw e;
    }
    return t;
  }

  private drop(error: string | null) {
    const wasConnected = this.device !== null;
    this.device = null;
    if (this.transport && this.mode === 'device') this.closing = this.transport.close().catch(() => {});
    this.transport = null;
    if (this.mode === 'device') this.releaseTheLock();
    this.lastError = error;
    if (wasConnected || error) this.emit('state');
  }

  private async takeLock(): Promise<boolean> {
    if (this.releaseLock) return true;
    if (!('locks' in navigator) || !navigator.locks) return true; // no Web Locks (or a null stand-in): one tab is assumed
    return new Promise<boolean>((resolve) => {
      void navigator.locks.request(LockName, { ifAvailable: true }, async (lock) => {
        if (!lock) return resolve(false);
        resolve(true);
        await new Promise<void>((release) => (this.releaseLock = release));
      });
    });
  }

  private releaseTheLock() {
    const r = this.releaseLock;
    this.releaseLock = null;
    r?.();
  }

  private logFrame(f: FrameEvent) {
    this.frames.push({ ...f, time: new Date() });
    if (this.frames.length > MaxLoggedFrames) this.frames.splice(0, this.frames.length - MaxLoggedFrames);
    this.emit('frames');
  }

  private emit(type: 'state' | 'live' | 'frames') {
    this.dispatchEvent(new Event(type));
  }
}

/**
 * Errors that mean the link is gone or garbled: reconnect next time. Refusals ("stop recording
 * first") and bad input leave the connection alone.
 */
function isLinkFailure(e: unknown): boolean {
  return e instanceof ModbusError || e instanceof XmlProtocolError || (e instanceof DOMException && e.name !== 'AbortError');
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
