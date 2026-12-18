// An XML-line logger (TERMIO-1 line, docs/xml-protocol.md) behind the common interface. Mirrors
// TermioLog.Hal/Devices/XmlLoggerDevice.cs and XmlProfile.cs: the info tree for settings and live
// values, s for changes, R / S / A / B for commands, the f file for the recordings. Follows LogSoft
// where the protocol leaves a choice (reads the whole tree again after every change, writes one
// value per s, clears the power-on trigger before a stop). Checked on a TERMIOPLUS, firmware 1.4.2
// (docs/hardware-checks.md § 3). erase follows LogSoft
// (D or e DELETE by firmware); the client refuses the service commands.

import type { CommonLoggerDevice } from './device';
import type {
  AlarmFlashFeature,
  AlarmModeFeature,
  CaptureEstimateFeature,
  DisplayMinMaxFeature,
  EraseFeature,
  LowBatteryFeature,
  MeasurementCountdownFeature,
  MemoryFullFeature,
  TreeAccess,
  TriggerFeature,
} from './features';
import { RefusedError, validateThresholds } from './logger-device';
import {
  MemoryFullPolicy,
  captureEstimateFor,
  type AlarmMode,
  type DeviceInfo,
  type DeviceProfile,
  type DownloadProgress,
  type LiveReading,
  type Recording,
  type Sample,
  type Thresholds,
  type TriggerSetting,
  type ValueRange,
} from './models';
import {
  InfoTree,
  XmlFileError,
  parseConfiguration,
  parseDataFile,
  xmlRecording,
  xmlSampleCount,
  xmlSamples,
  type LoggerConfiguration,
  type TreeValue,
  type XmlRecording,
} from './xml-files';
import { BlockData, payloadText, type XmodemCommandClient } from './xmodem';

/** The paths the profile and the device read (LogSoft's, docs/xml-protocol.md § 4). */
export const XmlPaths = {
  serial: 'devinfo/device/sn',
  firmware: 'devinfo/device/fwver',
  model: 'devinfo/device/model',
  /** How many records the memory has (not how many are used), and the values in each. */
  recordCount: 'devinfo/logger/reccnt',
  recordSize: 'devinfo/logger/recsize',
  logMode: 'config/logger/logmode',
  name: 'config/device/name',
  interval: 'config/logger/logduration',
  startTime: 'config/logger/start_time',
  stopTime: 'config/logger/stop_time',
  startButton: 'config/logger/start_triggers/btn',
  startClock: 'config/logger/start_triggers/rtc',
  startPowerOn: 'config/logger/start_triggers/devon',
  stopButton: 'config/logger/stop_triggers/btn',
  stopClock: 'config/logger/stop_triggers/rtc',
  clock: 'status/device/time',
  lowBattery: 'status/device/alarm/lobatt_detected',
  state: 'status/logger/state',
  freeRecords: 'status/logger/free_records',
  /** 0 always off, 1 flash (LED or screen) on an alarm. */
  ledMode: 'config/device/led_mode',
  /** config/sensorN/alarm/min|max|mode: sensor 0 temperature, 1 humidity. */
  alarm: (sensor: number, which: 'min' | 'max' | 'mode') => `config/sensor${sensor}/alarm/${which}`,
  /** status/sensorN/alarm/min|max: the latched alarm, below min / above max. */
  alarmFlag: (sensor: number, which: 'min' | 'max') => `status/sensor${sensor}/alarm/${which}`,
  /** status/sensorN/value/aktual|min|max: the live value and the display's MIN / MAX. */
  value: (sensor: number, which: 'aktual' | 'min' | 'max') => `status/sensor${sensor}/value/${which}`,
} as const;
const P = XmlPaths;

/** status/logger/state: Stopped, Waiting event, Running, Problem: Full (LogSoft). */
export const XmlStateRunning = 2;

/**
 * The profile used where the logger does not say: roughly a TERMIO-1 (docs/xml-protocol.md). The
 * live refresh is a guess; the name length and the longest interval are the TERMIOPLUS's (it took 30
 * days and refused 365).
 */
export function xmlDefaultProfile(hasHumidity: boolean): DeviceProfile {
  return {
    line: 'xml',
    channels: { temperature: true, humidity: hasHumidity },
    // A TERMIOPLUS has no converters and shows tenths.
    resolution: { temperature: 0.1, humidity: hasHumidity ? 0.1 : null },
    interval: { minSeconds: 1, maxSeconds: 30 * 86400 },
    thresholds: { temperature: { min: -100, max: 300 }, humidity: hasHumidity ? { min: 0, max: 100 } : null },
    nameMaxBytes: 31,
    battery: 'lowFlag',
    liveRefreshSeconds: 0.5,
    maxSamples: hasHumidity ? 16000 : 32000,
    multipleRecordings: true,
  };
}

/** A humidity sensor: sensor1's live value in the tree (not the converters: they may list a sensor the model lacks ❓). */
export const xmlHasHumidity = (tree: InfoTree) => tree.get(P.value(1, 'aktual')) !== null;

const intOf = (text: string | undefined) => (text !== undefined && /^[+-]?\d+$/.test(text) ? Number(text) : null);

/**
 * The profile from what the logger says where it says it (the sensors in its tree, its converters'
 * precision, the min / max / step props of the interval and the alarm limits, reccnt × recsize), the
 * default for the rest.
 */
export function xmlProfile(tree: InfoTree, conf: LoggerConfiguration | null): DeviceProfile {
  const hum = xmlHasHumidity(tree);
  const p = xmlDefaultProfile(hum);
  const resolution = (sensor: string) => {
    const unit = conf?.converters.get(sensor)?.[0];
    return unit && unit.precision >= 0 && unit.precision <= 6 ? 10 ** -unit.precision : null;
  };
  const limits = (sensor: number): ValueRange | null => {
    const props = (tree.get(P.alarm(sensor, 'min')) ?? tree.get(P.alarm(sensor, 'max')))?.props;
    const min = intOf(props?.min);
    const max = intOf(props?.max);
    return min !== null && max !== null && min <= max ? { min: min / 1000, max: max / 1000 } : null;
  };
  const durationProp = (prop: 'min' | 'max' | 'step') => {
    const props = tree.get(P.interval)?.props;
    if (!props || !Object.keys(props).some((k) => k.startsWith(prop + '/'))) return null;
    const part = (n: string) => intOf(props[`${prop}/${n}`]) ?? 0;
    const s = part('days') * 86400 + part('hours') * 3600 + part('mins') * 60 + part('secs') + part('msecs') / 1000;
    return s > 0 ? s : null;
  };
  const step = durationProp('step');
  const samplesPerRecord = xmlSamplesPerRecord(tree, hum);
  const records = tree.int(P.recordCount) ?? 0;
  return {
    ...p,
    resolution: {
      temperature: resolution('sensor0') ?? p.resolution.temperature,
      humidity: hum ? (resolution('sensor1') ?? p.resolution.humidity) : null,
    },
    interval: {
      minSeconds: durationProp('min') ?? step ?? p.interval.minSeconds,
      maxSeconds: durationProp('max') ?? p.interval.maxSeconds,
      stepSeconds: step ?? 1,
    },
    nameMaxBytes: intOf(tree.get(P.name)?.props.max) || p.nameMaxBytes,
    // A logger with a coarse step measures once per step, on its clock's multiples of it, also while
    // recording at a longer interval (TERMIOPLUS: at :00, :15, :30, :45).
    liveRefreshSeconds: step !== null && step > 1 ? step : p.liveRefreshSeconds,
    thresholds: {
      temperature: limits(0) ?? p.thresholds.temperature,
      humidity: hum ? (limits(1) ?? p.thresholds.humidity) : null,
    },
    samplesPerRecord,
    maxSamples: records > 0 ? records * samplesPerRecord : p.maxSamples,
  };
}

/** recsize counts values: a sample with humidity takes two. One sample per record when the tree does not say. */
export const xmlSamplesPerRecord = (tree: InfoTree, humidity: boolean) => Math.max(1, Math.floor((tree.int(P.recordSize) ?? 1) / (humidity ? 2 : 1)));

/**
 * The samples stored, at most: the used records (reccnt − free_records) full. Each recording starts
 * a record of its own; the exact count is only in the data file. Null when the tree does not say.
 */
export function xmlStoredSamples(tree: InfoTree, humidity: boolean): number | null {
  const all = tree.int(P.recordCount);
  const free = tree.int(P.freeRecords);
  return all === null || free === null ? null : Math.max(0, all - free) * xmlSamplesPerRecord(tree, humidity);
}

/** The firmware version as DeviceInfo.firmwareVersion: 1.42 → major in the high byte, minor in the low ("1:42"); 0 when not two numbers. 1.4.2 is 1.42 with a dot more, as LogSoft reads it. */
export function xmlFirmware(text: string | null): number {
  const m = /^(\d{1,3})\.(\d{1,3})$/.exec((text ?? '').replace(/^(\d+\.\d)\.(\d)$/, '$1$2'));
  return m && Number(m[1]) < 256 && Number(m[2]) < 256 ? (Number(m[1]) << 8) | Number(m[2]) : 0;
}

function need<T>(value: T | null, path: string): T {
  if (value === null) throw new XmlFileError(`The logger's tree has no ${path}.`);
  return value;
}
const valueAt = (t: InfoTree, path: string) => need(t.thousandths(path), path);
const raw = (v: number) => Math.round(v * 1000);

export class XmlLoggerDevice implements CommonLoggerDevice {
  private tree: InfoTree | null = null;
  private _info: DeviceInfo | null = null;
  private recordings: XmlRecording[] | null = null;
  /** The configuration file (c) read at connect: converters and the command list. */
  configuration: LoggerConfiguration | null = null;
  /** From the tree and the configuration (xmlProfile); the line's default before connect. */
  profile: DeviceProfile = xmlDefaultProfile(false);

  readonly startMode = null;
  readonly partialDownload = null;
  readonly offsetCalibration = null;
  readonly erase: EraseFeature;
  readonly triggers: TriggerFeature;
  readonly displayMinMax: DisplayMinMaxFeature;
  readonly lowBattery: LowBatteryFeature;
  readonly captureEstimate: CaptureEstimateFeature;
  readonly rawAccess: TreeAccess;

  /** config/logger/logmode (0 Single run, 1 Circular); null when the tree has none. */
  get memoryFull(): MemoryFullFeature | null {
    return this.tree?.get(P.logMode) ? this.memoryFullFeature : null;
  }
  private readonly memoryFullFeature: MemoryFullFeature = {
    read: async () => (need(this.currentTree.enum(P.logMode), P.logMode).value === 1 ? MemoryFullPolicy.Overwrite : MemoryFullPolicy.Stop),
    set: (policy) => this.change([[P.logMode, policy === MemoryFullPolicy.Overwrite ? 1 : 0]]),
  };

  /** config/sensorN/alarm/mode; null when the tree has none. */
  get alarmMode(): AlarmModeFeature | null {
    return this.tree?.get(P.alarm(0, 'mode')) ? this.alarmModeFeature : null;
  }
  private readonly alarmModeFeature: AlarmModeFeature = {
    read: async () => ({
      temperature: need(this.modeOf(0), P.alarm(0, 'mode')),
      humidity: this.profile.channels.humidity ? this.modeOf(1) : null,
    }),
    set: async (modes) => {
      if (this.isRunning(await this.refresh())) throw new RefusedError('Recording is running; stop it before changing the alarm mode.');
      const changes: [string, TreeValue][] = [];
      if (this.modeOf(0) !== modes.temperature) changes.push([P.alarm(0, 'mode'), modes.temperature]);
      const hum = this.modeOf(1);
      if (this.profile.channels.humidity && modes.humidity !== null && hum !== null && hum !== modes.humidity)
        changes.push([P.alarm(1, 'mode'), modes.humidity]);
      if (changes.length) await this.change(changes);
    },
  };
  private modeOf(sensor: number): AlarmMode | null {
    return this.currentTree.enum(P.alarm(sensor, 'mode'))?.value ?? null;
  }

  /** config/device/led_mode; null when the tree has none. */
  get alarmFlash(): AlarmFlashFeature | null {
    return this.tree?.get(P.ledMode) ? this.alarmFlashFeature : null;
  }
  private readonly alarmFlashFeature: AlarmFlashFeature = {
    read: async () => need(this.currentTree.enum(P.ledMode), P.ledMode).value !== 0,
    set: (blink) => this.change([[P.ledMode, blink ? 1 : 0]]),
  };

  /** On a logger with a coarse step, from its clock: it measures on the multiples of the step. Else null. */
  get measurementCountdown(): MeasurementCountdownFeature | null {
    return (this.profile.interval.stepSeconds ?? 1) > 1 ? this.countdownFeature : null;
  }
  private readonly countdownFeature: MeasurementCountdownFeature = {
    steady: true,
    secondsToNext: async () => {
      const step = this.profile.interval.stepSeconds!;
      const clock = need((await this.recent()).time(P.clock), P.clock).getTime() / 1000;
      return step - (clock % step);
    },
  };

  /**
   * reuseMs: how old the last read of the changing values may be for a read to use it again. A d
   * takes about 0.45 s at 57600 bps, and a page refresh asks for several values from it; the app
   * gives a little, so they come from one. The clock is always read anew. 0: every read asks the logger.
   */
  constructor(
    private readonly client: XmodemCommandClient,
    private readonly reuseMs = 0,
  ) {
    this.triggers = {
      read: async () => {
        const t = this.currentTree;
        return {
          start: { button: t.bool(P.startButton) === true, clock: t.bool(P.startClock) === true, powerOn: t.bool(P.startPowerOn) === true },
          stop: { button: t.bool(P.stopButton) === true, clock: t.bool(P.stopClock) === true },
          startTime: t.time(P.startTime),
          stopTime: t.time(P.stopTime),
        };
      },
      set: (s) => this.setTriggers(s),
    };
    this.displayMinMax = {
      read: async () => {
        const t = await this.recent();
        const hum = this.profile.channels.humidity;
        return {
          tempMin: valueAt(t, P.value(0, 'min')),
          tempMax: valueAt(t, P.value(0, 'max')),
          humMin: hum ? valueAt(t, P.value(1, 'min')) : null,
          humMax: hum ? valueAt(t, P.value(1, 'max')) : null,
        };
      },
    };
    this.lowBattery = {
      read: async () => (await this.recent()).bool(P.lowBattery) ?? false,
      /** B, confirmed with ACK. */
      clear: async () => {
        await this.client.runConfirmed('B');
        await this.refresh();
      },
    };
    this.erase = {
      /**
       * As LogSoft's "Kasuj": refused while recording; firmware below 1.42 gets D, newer e DELETE.
       * LogSoft compares the digits without the dot ("2.0" would be 20, below 142); here major then
       * minor, the same for every 1.xx. Then the tree again, and the recordings read afresh.
       */
      run: async () => {
        if (this.isRunning(await this.refresh())) throw new RefusedError('Recording is running; stop it before erasing.');
        const version = this.currentTree.string(P.firmware);
        const firmware = xmlFirmware(version);
        if (firmware === 0) throw new Error(`Firmware version "${version ?? ''}" is not major.minor: erase needs it to pick the command.`);
        await this.client.erase(firmware < ((1 << 8) | 42));
        this.recordings = null;
        this.tree = await this.readTree();
      },
    };
    this.captureEstimate = { estimate: (config, stored) => captureEstimateFor(this.profile.maxSamples, config, stored) };
    this.rawAccess = { kind: 'tree', readTree: async () => (this.tree = await this.readTree()) };
  }

  get info(): DeviceInfo {
    if (!this._info) throw new Error('Not connected.');
    return this._info;
  }

  get isConnected() {
    return this._info !== null;
  }

  /** As LogSoft: c, then the whole tree (a). */
  async connect(): Promise<void> {
    this.configuration = parseConfiguration(payloadText(await this.client.readFile('c')));
    const tree = (this.tree = await this.readTree());
    this.profile = xmlProfile(tree, this.configuration);
    this._info = {
      name: tree.string(P.name) ?? '',
      deviceType: 0,
      firmwareVersion: xmlFirmware(tree.string(P.firmware)),
      serialNumber: tree.string(P.serial) ?? '',
      productionDate: null,
      activationDate: null,
      isActivated: true,
      hasHumidity: this.profile.channels.humidity,
      modelName: tree.string(P.model),
      firmwareText: tree.string(P.firmware),
    };
  }

  // ---- tree ----

  private get currentTree(): InfoTree {
    if (!this.tree) throw new Error('Not connected.');
    return this.tree;
  }

  private async readTree(): Promise<InfoTree> {
    return InfoTree.parse(payloadText(await this.client.readFile('a')));
  }

  /** The changing values (d) over the tree; what every read of a status value does. */
  private async refresh(): Promise<InfoTree> {
    const changes = InfoTree.parse(payloadText(await this.client.readFile('d')));
    this.tree = this.currentTree.with(changes);
    this.refreshedAt = Date.now();
    return this.tree;
  }
  /** When refresh last read the logger (Date.now() ms). */
  private refreshedAt = 0;

  /** The tree as of the last refresh when it is fresh enough (reuseMs), else refreshed. */
  private async recent(): Promise<InfoTree> {
    return Date.now() - this.refreshedAt < this.reuseMs ? this.currentTree : this.refresh();
  }

  /**
   * One s per value, then the whole tree again (LogSoft). The logger locks most settings while it
   * records: a value our tree has as locked is looked up anew first, since the lock may date from a
   * recording that has ended.
   */
  private async change(changes: [string, TreeValue][], evenIfLocked = false): Promise<void> {
    const locked = (t: InfoTree) => !evenIfLocked && changes.some(([path]) => t.get(path)?.locked);
    let tree = this.currentTree;
    this.refreshedAt = 0;
    if (locked(tree)) {
      tree = this.tree = await this.readTree();
      if (locked(tree) && this.isRunning(tree)) throw new RefusedError('Recording is running; stop it before changing this setting.');
    }
    for (const [path, value] of changes) await this.client.sendTreeChange(tree.change(path, value, evenIfLocked));
    this.tree = await this.readTree();
  }

  private isRunning(t: InfoTree) {
    return t.enum(P.state)?.value === XmlStateRunning;
  }

  // ---- common interface ----

  /** The live values, the latched alarms (none where the tree has no such values), the recording state and the low-battery flag. */
  async readLive(): Promise<LiveReading> {
    const t = await this.recent();
    const latched = (sensor: number, which: 'min' | 'max') => t.bool(P.alarmFlag(sensor, which)) === true;
    return {
      temperature: valueAt(t, P.value(0, 'aktual')),
      humidity: this.profile.channels.humidity ? valueAt(t, P.value(1, 'aktual')) : null,
      alarms: { tempAboveMax: latched(0, 'max'), tempBelowMin: latched(0, 'min'), humAboveMax: latched(1, 'max'), humBelowMin: latched(1, 'min') },
      isLogging: this.isRunning(t),
      battery: { kind: 'lowFlag', low: t.bool(P.lowBattery) ?? false },
    };
  }

  async readClock(): Promise<Date> {
    return need((await this.refresh()).time(P.clock), P.clock);
  }

  /** Writes status/device/time, which our tree reads as locked (the status node's lock); LogSoft writes dates regardless. */
  setClock(value: Date): Promise<void> {
    return this.change([[P.clock, value]], true);
  }

  async readName(): Promise<string> {
    return need(this.currentTree.string(P.name), P.name);
  }

  /** Refuses a name over the profile's nameMaxBytes. */
  async setName(name: string): Promise<void> {
    const bytes = new TextEncoder().encode(name).length;
    if (bytes > this.profile.nameMaxBytes)
      throw new RangeError(`The name is ${bytes} bytes; this logger takes at most ${this.profile.nameMaxBytes}.`);
    await this.change([[P.name, name]]);
    this._info = { ...this.info, name };
  }

  async readInterval(): Promise<number> {
    return need(this.currentTree.durationSeconds(P.interval), P.interval);
  }

  /** Refuses an interval outside the profile's limits or off its step (the logger refuses that itself, but takes 0). */
  async setInterval(seconds: number): Promise<void> {
    const { minSeconds, maxSeconds, stepSeconds = 1 } = this.profile.interval;
    if (!(seconds >= minSeconds && seconds <= maxSeconds))
      throw new RangeError(`The interval must be between ${minSeconds} and ${maxSeconds} seconds.`);
    if (seconds % stepSeconds !== 0) throw new RangeError(`The interval must be a multiple of ${stepSeconds} seconds.`);
    await this.change([[P.interval, seconds]]);
  }

  /** R: a new recording, with the current interval (the memory keeps the earlier ones). */
  async startLoggingNow(): Promise<void> {
    await this.client.run('R');
    this.recordings = null;
    await this.refresh();
  }

  /** As LogSoft: the power-on trigger off first (so it does not start again at the next power-on ❓), then S. */
  async stopLoggingNow(): Promise<void> {
    if (this.currentTree.bool(P.startPowerOn) === true) await this.change([[P.startPowerOn, false]]);
    await this.client.run('S');
    this.recordings = null;
    await this.refresh();
  }

  async readThresholds(): Promise<Thresholds> {
    const t = this.currentTree;
    const hum = this.profile.channels.humidity;
    return {
      tempMin: valueAt(t, P.alarm(0, 'min')),
      tempMax: valueAt(t, P.alarm(0, 'max')),
      humMin: hum ? valueAt(t, P.alarm(1, 'min')) : null,
      humMax: hum ? valueAt(t, P.alarm(1, 'max')) : null,
    };
  }

  /** Checked against the profile, refused while recording (as on Modbus); only what differs is sent; humidity ignored without a humidity sensor. */
  async setThresholds(th: Thresholds): Promise<void> {
    validateThresholds(th, this.profile);
    const t = await this.refresh();
    if (this.isRunning(t)) throw new RefusedError('Recording is running; stop it before changing thresholds.');
    const changes: [string, TreeValue][] = [];
    const add = (sensor: number, which: 'min' | 'max', v: number | null) => {
      const path = P.alarm(sensor, which);
      if (v !== null && t.int(path) !== raw(v)) changes.push([path, raw(v)]);
    };
    add(0, 'min', th.tempMin);
    add(0, 'max', th.tempMax);
    if (this.profile.channels.humidity) {
      add(1, 'min', th.humMin);
      add(1, 'max', th.humMax);
    }
    if (changes.length) await this.change(changes);
  }

  /** A, confirmed with ACK: clears the latched alarms. */
  async resetAlarms(): Promise<void> {
    this.refreshedAt = 0;
    await this.client.runConfirmed('A');
  }

  /** At most this many (xmlStoredSamples): the logger counts whole records. */
  async readStoredSampleCount(): Promise<number> {
    return need(xmlStoredSamples(await this.recent(), this.profile.channels.humidity), P.freeRecords);
  }

  /**
   * The recordings in the data file (f), as the logger lists them (one with no samples included).
   * The file holds everything, so this downloads it unless download() just did; a start or stop
   * makes the next call read it again.
   */
  async listRecordings(): Promise<Recording[]> {
    return (this.recordings ?? (await this.readData())).map(xmlRecording);
  }

  /**
   * Reads the whole data file, then yields the samples of every recording, oldest first. The
   * file's length is not known in advance: progress estimates the samples from the bytes so far
   * against the used records, and ends with the exact count.
   */
  async *download(onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal): AsyncGenerator<Sample> {
    const recordings = await this.readData(onProgress, signal);
    const total = recordings.reduce((n, r) => n + xmlSampleCount(r), 0);
    for (const r of recordings)
      for (const s of xmlSamples(r)) {
        signal?.throwIfAborted();
        yield s;
      }
    onProgress?.({ read: total, total });
  }

  private async readData(onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal): Promise<XmlRecording[]> {
    const expected = Math.max(1, xmlStoredSamples(this.currentTree, this.profile.channels.humidity) ?? 0);
    const values = this.profile.channels.humidity ? 2 : 1;
    // A value is 4 bytes, 16/3 in base64: an estimate, the XML around it ignored.
    const onBlock = onProgress
      ? (blocks: number) => onProgress({ read: Math.min(expected - 1, Math.floor((blocks * BlockData * 3) / 16 / values)), total: expected })
      : undefined;
    const data = await this.client.readFile('f', onBlock, signal);
    return (this.recordings = parseDataFile(payloadText(data)));
  }

  // ---- features ----

  /** Sends only what differs from the tree, the times first; a time is sent only when given. */
  private async setTriggers(s: TriggerSetting): Promise<void> {
    if (s.start.clock && !s.startTime) throw new RangeError('A clock start needs its start time.');
    if (s.stop.clock && !s.stopTime) throw new RangeError('A clock stop needs its stop time.');
    const t = this.currentTree;
    const changes: [string, TreeValue][] = [];
    const flag = (path: string, on: boolean) => {
      if (t.bool(path) !== on) changes.push([path, on]);
    };
    const time = (path: string, at: Date | null) => {
      if (at && t.time(path)?.getTime() !== at.getTime()) changes.push([path, at]);
    };
    time(P.startTime, s.startTime);
    time(P.stopTime, s.stopTime);
    flag(P.startButton, s.start.button);
    flag(P.startClock, s.start.clock);
    flag(P.startPowerOn, s.start.powerOn);
    flag(P.stopButton, s.stop.button);
    flag(P.stopClock, s.stop.clock);
    if (changes.length) await this.change(changes);
  }
}
