// A device-level fake (docs/hal-split.md, decision 6), mirroring TermioLog.Hal/Devices/FakeLoggerDevice.cs:
// the common device interface with no protocol underneath, for page tests of both shapes before an
// XML logger exists. It holds the settings, the recording state and the samples itself. Like the
// MockTransport, time moves only when asked (advanceTo), and the Modbus-like shape follows the mock's
// recording rules (start now / button / scheduled, sample n at start + interval × (n − 1), memory full
// stops or overwrites). The XML-like rules follow docs/xml-protocol.md and are not seen on hardware.
// rawAccess is null in both shapes: there are no registers or tree to show.

import type { CommonLoggerDevice } from './device';
import type {
  CaptureEstimateFeature,
  DisplayMinMaxFeature,
  EraseFeature,
  LowBatteryFeature,
  MeasurementCountdownFeature,
  MemoryFullFeature,
  OffsetCalibrationFeature,
  PartialDownloadFeature,
  RawAccessFeature,
  StartModeFeature,
  TriggerFeature,
} from './features';
import { RefusedError, modbusProfile, validateThresholds } from './logger-device';
import {
  type AlarmState,
  type Calibration,
  type CaptureEstimate,
  type DeviceInfo,
  type DeviceProfile,
  type DownloadProgress,
  type LiveReading,
  type LoggingConfig,
  type MinMaxValues,
  type Recording,
  type RecordingEvent,
  type Sample,
  type SampleRange,
  type Thresholds,
  type TriggerSetting,
  MemoryFullPolicy,
  StartMode,
  captureEstimateFor,
  noAlarms,
} from './models';
import { naive } from './time';

/** Which line's profile and features the fake shows. */
export type FakeShape = 'modbusLike' | 'xmlLike';

/**
 * A stand-in profile for the XML-like shape, roughly a TERMIO-1 (docs/xml-protocol.md): the name
 * length, longest interval and capacity are guesses until a dump shows the real ones.
 */
export function xmlLikeProfile(hasHumidity: boolean): DeviceProfile {
  return {
    line: 'xml',
    channels: { temperature: true, humidity: hasHumidity },
    resolution: { temperature: 0.01, humidity: hasHumidity ? 0.1 : null },
    interval: { minSeconds: 1, maxSeconds: 24 * 3600 },
    thresholds: { temperature: { min: -100, max: 300 }, humidity: hasHumidity ? { min: 0, max: 100 } : null },
    nameMaxBytes: 32,
    battery: 'lowFlag',
    liveRefreshSeconds: 0.5,
    maxSamples: hasHumidity ? 16000 : 32000,
    multipleRecordings: true,
  };
}

type Value = [temp: number, hum: number | null];

interface Stored {
  start: Date;
  intervalSeconds: number;
  startedBy: RecordingEvent;
  stoppedBy: RecordingEvent;
  values: Value[];
  /** Dropped by wrap-around (Modbus-like). */
  overwritten: number;
}

const startedByMode: Record<StartMode, RecordingEvent> = {
  [StartMode.Button]: 'button',
  [StartMode.FromComputer]: 'computer',
  [StartMode.Scheduled]: 'clock',
};

const addSeconds = (d: Date, s: number) => new Date(d.getTime() + s * 1000);

export interface FakeOptions {
  hasHumidity?: boolean;
  /** Replaces the shape's default profile. */
  profile?: DeviceProfile;
}

export class FakeLoggerDevice implements CommonLoggerDevice {
  readonly profile: DeviceProfile;
  readonly hasHumidity: boolean;
  private connected = false;

  private recordings: Stored[] = [];
  private running: Stored | null = null;
  private clock = naive(2026, 1, 1, 8);
  private name = 'FAKE';
  private intervalSeconds = 60;
  private thresholds: Thresholds;
  private calibration: Calibration = { tempOffset: null, humOffset: null };
  private mode = StartMode.Button;
  /** Modbus regs 5–8: the scheduled start, or the last start. */
  private startTime = this.clock;
  private memoryFullPolicy = MemoryFullPolicy.Stop;
  private triggerSetting: TriggerSetting = {
    start: { button: true, clock: false, powerOn: false },
    stop: { button: false, clock: false },
    startTime: null,
    stopTime: null,
  };

  // ---- what a test or the demo sets: the world around the logger ----

  /** The live temperature, when `measure` is not set. */
  temperature = 20;
  /** The live humidity, when `measure` is not set; ignored without a humidity channel. */
  humidity: number | null;
  /** What the logger measures at a time (live and recorded). Default: temperature, humidity. */
  measure: ((time: Date) => Value) | null = null;
  /** The latched alarm arrows. A new recording clears them (Modbus rule; assumed for XML). */
  alarms: AlarmState = noAlarms;
  /** The battery level the Modbus-like shape reports. */
  batteryPercent = 100;
  /** The low-battery flag the XML-like shape reports, until cleared. */
  batteryLow = false;
  /** What the display's MIN / MAX show (XML-like); null = the live value for both. */
  displayValues: MinMaxValues | null = null;

  constructor(
    readonly shape: FakeShape,
    options: FakeOptions = {},
  ) {
    this.hasHumidity = options.hasHumidity ?? false;
    this.profile =
      options.profile ??
      (shape === 'modbusLike' ? modbusProfile(this.hasHumidity ? 0x0210 : 0x0310, this.hasHumidity) : xmlLikeProfile(this.hasHumidity));
    this.thresholds = { tempMin: 0, tempMax: 10, humMin: this.hasHumidity ? 30 : null, humMax: this.hasHumidity ? 70 : null };
    this.humidity = this.hasHumidity ? 50 : null;
    const modbus = shape === 'modbusLike';
    this.startMode = modbus ? this.startModeFeature() : null;
    this.memoryFull = modbus ? this.memoryFullFeature() : null;
    this.partialDownload = modbus ? this.partialDownloadFeature() : null;
    this.offsetCalibration = modbus ? this.offsetCalibrationFeature() : null;
    this.triggers = modbus ? null : this.triggerFeature();
    this.displayMinMax = modbus ? null : this.displayMinMaxFeature();
    this.erase = modbus ? null : this.eraseFeature();
    this.lowBattery = modbus ? null : this.lowBatteryFeature();
  }

  private get isXml() {
    return this.shape === 'xmlLike';
  }

  get isConnected() {
    return this.connected;
  }

  /** Like LoggerDevice: throws before connect. The XML-like shape has no device type (0). */
  get info(): DeviceInfo {
    if (!this.connected) throw new Error('Not connected.');
    return {
      name: this.name,
      deviceType: this.isXml ? 0 : this.hasHumidity ? 0x0210 : 0x0310,
      firmwareVersion: this.isXml ? 0 : 0x011e,
      serialNumber: 'FAKE00000001',
      productionDate: null,
      activationDate: null,
      isActivated: true,
      hasHumidity: this.hasHumidity,
    };
  }

  /** The logger's clock (naive). */
  get now(): Date {
    return this.clock;
  }

  /**
   * Let the logger's time run to `time`: start and stop at the set times (Modbus-like: a scheduled
   * start; XML-like: the clock triggers), and record the samples due, in time order. A time already
   * passed does not start or stop again.
   */
  advanceTo(time: Date) {
    for (let e = this.nextEvent(time); e; e = this.nextEvent(time)) {
      this.recordDue(e.at);
      this.clock = e.at;
      if (e.start) this.begin(e.at, 'clock');
      else this.end('clock');
    }
    this.recordDue(time);
    this.clock = time;
  }

  /**
   * The button. Modbus-like: starts in start mode Button when not recording. XML-like: stops with
   * the button stop trigger, starts with the button start trigger.
   */
  pressButton() {
    if (!this.isXml) {
      if (this.mode === StartMode.Button && !this.running) this.begin(this.clock, 'button');
    } else if (this.running) {
      if (this.triggerSetting.stop.button) this.end('button');
    } else if (this.triggerSetting.start.button) this.begin(this.clock, 'button');
  }

  /** Power-on: XML-like, starts with the power-on trigger. Nothing on the Modbus-like shape. */
  powerOn() {
    if (this.isXml && !this.running && this.triggerSetting.start.powerOn) this.begin(this.clock, 'powerOn');
  }

  /**
   * Put a finished recording in the memory (oldest first), timed from `start` at `intervalSeconds`.
   * Modbus-like: it replaces what is stored and sets the start time and the interval.
   */
  addRecording(start: Date, intervalSeconds: number, values: Value[], startedBy: RecordingEvent = 'button', stoppedBy: RecordingEvent = 'unknown') {
    if (this.running) throw new RefusedError('A recording is running.');
    const r: Stored = {
      start,
      intervalSeconds,
      startedBy,
      stoppedBy,
      values: values.map(([t, h]) => [t, this.hasHumidity ? h : null]),
      overwritten: 0,
    };
    if (!this.isXml) {
      this.recordings = [];
      this.startTime = start;
      this.intervalSeconds = intervalSeconds;
    }
    this.recordings.push(r);
  }

  // ---- the common interface ----

  async connect() {
    this.connected = true;
  }

  async readLive(): Promise<LiveReading> {
    const [temperature, humidity] = this.measureAt(this.clock);
    return {
      temperature,
      humidity,
      alarms: this.alarms,
      isLogging: this.running !== null,
      battery: this.isXml ? { kind: 'lowFlag', low: this.batteryLow } : { kind: 'percent', percent: this.batteryPercent },
    };
  }

  async readClock() {
    return this.clock;
  }

  /** Sets the clock without running time: nothing starts, stops or records. */
  async setClock(value: Date) {
    this.clock = value;
  }

  async readName() {
    return this.name;
  }

  /** Refuses a name over the profile's nameMaxBytes (the Modbus device truncates). */
  async setName(name: string) {
    const bytes = new TextEncoder().encode(name).length;
    if (bytes > this.profile.nameMaxBytes)
      throw new RangeError(`The name is ${bytes} bytes; this logger takes at most ${this.profile.nameMaxBytes}.`);
    this.name = name;
  }

  /**
   * XML-like: there is no start mode or memory-full setting, so it reports FromComputer, the clock
   * trigger's time and Stop (stand-ins until the common interface loses them).
   */
  async readLoggingConfig(): Promise<LoggingConfig> {
    const t = this.triggerSetting;
    return this.isXml
      ? {
          startMode: StartMode.FromComputer,
          scheduledStart: t.start.clock ? t.startTime : null,
          intervalSeconds: this.intervalSeconds,
          memoryFull: MemoryFullPolicy.Stop,
          isLogging: this.running !== null,
        }
      : {
          startMode: this.mode,
          scheduledStart: this.mode === StartMode.Scheduled ? this.startTime : null,
          intervalSeconds: this.intervalSeconds,
          memoryFull: this.memoryFullPolicy,
          isLogging: this.running !== null,
        };
  }

  /** Refuses an interval outside the profile's limits (the Modbus device does not check). */
  async setInterval(seconds: number) {
    const { minSeconds, maxSeconds } = this.profile.interval;
    if (!(seconds >= minSeconds && seconds <= maxSeconds))
      throw new RangeError(`The interval must be between ${minSeconds} and ${maxSeconds} s.`);
    this.intervalSeconds = seconds;
  }

  async setStart(mode: StartMode, scheduledStart: Date | null = null) {
    this.requireModbus('start mode');
    if (mode === StartMode.Scheduled && scheduledStart) this.startTime = scheduledStart;
    this.mode = mode;
  }

  async setMemoryFullPolicy(policy: MemoryFullPolicy) {
    this.requireModbus('memory-full setting');
    this.memoryFullPolicy = policy;
  }

  /**
   * Modbus-like: switches to FromComputer first and returns the mode before, as the Modbus device.
   * XML-like (`R`): starts whatever the triggers, returns FromComputer (nothing switched); refused
   * when the memory is full.
   */
  async startLoggingNow(): Promise<StartMode> {
    const previous = this.isXml ? StartMode.FromComputer : this.mode;
    if (!this.isXml) this.mode = StartMode.FromComputer;
    if (!this.running) {
      if (this.isXml && this.storedCount >= this.profile.maxSamples)
        throw new RefusedError('The memory is full; erase it before starting.');
      this.begin(this.clock, 'computer');
    }
    return previous;
  }

  async stopLoggingNow() {
    if (this.running) this.end(this.isXml ? 'computer' : 'unknown');
  }

  async readThresholds(): Promise<Thresholds> {
    return this.hasHumidity ? { ...this.thresholds } : { ...this.thresholds, humMin: null, humMax: null };
  }

  /** As the Modbus device: checked against the profile, refused while recording, a null humidity kept. */
  async setThresholds(t: Thresholds) {
    validateThresholds(t, this.profile);
    this.refuseWhileRecording('changing thresholds');
    this.thresholds = {
      tempMin: t.tempMin,
      tempMax: t.tempMax,
      humMin: t.humMin ?? this.thresholds.humMin,
      humMax: t.humMax ?? this.thresholds.humMax,
    };
  }

  async readCalibration(): Promise<Calibration> {
    this.requireModbus('offset calibration');
    return { tempOffset: this.calibration.tempOffset, humOffset: this.hasHumidity ? this.calibration.humOffset : null };
  }

  async setCalibration(c: Calibration) {
    this.requireModbus('offset calibration');
    this.calibration = {
      tempOffset: c.tempOffset ?? this.calibration.tempOffset,
      humOffset: this.hasHumidity ? (c.humOffset ?? this.calibration.humOffset) : null,
    };
  }

  async unsetCalibration() {
    this.requireModbus('offset calibration');
    this.calibration = { tempOffset: null, humOffset: null };
  }

  /** Modbus-like: refused while recording, as the Modbus device. XML-like (`A`): always. */
  async resetAlarms() {
    if (!this.isXml) this.refuseWhileRecording('resetting the alarm arrows');
    this.alarms = noAlarms;
  }

  async readStoredSampleCount() {
    return this.storedCount;
  }

  /**
   * Modbus-like: the one recording, timed from the current start time and interval
   * (timesReconstructed), as LoggerDevice. XML-like: every recording with its own start, interval
   * and events.
   */
  async listRecordings(): Promise<Recording[]> {
    return this.listed().map((x) => x.recording);
  }

  async *download(onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal): AsyncGenerator<Sample> {
    const total = this.storedCount;
    let read = 0;
    for (const { recording, stored } of this.listed())
      for (const s of samplesOf(recording, stored, 1, recording.sampleCount)) {
        signal?.throwIfAborted();
        yield s;
        if (++read % 62 === 0 || read === total) onProgress?.({ read, total });
      }
  }

  estimateCapture(config: LoggingConfig, storedSamples: number): CaptureEstimate {
    return captureEstimateFor(this.profile.maxSamples, config, storedSamples);
  }

  readonly startMode: StartModeFeature | null;
  readonly triggers: TriggerFeature | null;
  readonly memoryFull: MemoryFullFeature | null;
  readonly partialDownload: PartialDownloadFeature | null;
  readonly captureEstimate: CaptureEstimateFeature = {
    estimate: (config, storedSamples) => this.estimateCapture(config, storedSamples),
  };
  readonly offsetCalibration: OffsetCalibrationFeature | null;
  readonly displayMinMax: DisplayMinMaxFeature | null;
  readonly erase: EraseFeature | null;
  readonly lowBattery: LowBatteryFeature | null;
  readonly rawAccess: RawAccessFeature | null = null;
  /** No countdown: the Live page adds a point per refresh. */
  readonly measurementCountdown: MeasurementCountdownFeature | null = null;

  // ---- recording rules ----

  private get storedCount() {
    return this.recordings.reduce((n, r) => n + r.values.length, 0);
  }

  /** The next start or stop at a set time after the clock and not after `limit`. */
  private nextEvent(limit: Date): { at: Date; start: boolean } | null {
    const inWindow = (at: Date | null): at is Date => at !== null && at > this.clock && at <= limit;
    const t = this.triggerSetting;
    if (!this.running) {
      const start = this.isXml ? (t.start.clock ? t.startTime : null) : this.mode === StartMode.Scheduled ? this.startTime : null;
      return inWindow(start) ? { at: start, start: true } : null;
    }
    const stop = this.isXml && t.stop.clock ? t.stopTime : null;
    return inWindow(stop) ? { at: stop, start: false } : null;
  }

  /**
   * A new recording, sample 1 at `start`; the alarm arrows clear. Modbus-like: the memory empties and
   * the start time is set (regs 5–8). XML-like: added after the others.
   */
  private begin(start: Date, by: RecordingEvent) {
    if (this.isXml && this.storedCount >= this.profile.maxSamples) return;
    if (!this.isXml) {
      this.recordings = [];
      this.startTime = start;
    }
    this.running = { start, intervalSeconds: this.intervalSeconds, startedBy: by, stoppedBy: 'stillRecording', values: [], overwritten: 0 };
    this.recordings.push(this.running);
    this.alarms = noAlarms;
    this.recordDue(this.clock);
  }

  private end(by: RecordingEvent) {
    if (!this.running) return;
    this.running.stoppedBy = by;
    this.running = null;
  }

  /**
   * The samples due up to `time`. When the memory is full: Modbus-like, stop or overwrite the oldest
   * (by the memory-full setting, as the mock); XML-like, stop.
   */
  private recordDue(time: Date) {
    const r = this.running;
    if (!r || time < r.start || r.intervalSeconds <= 0) return;
    const due = Math.floor((time.getTime() - r.start.getTime()) / (r.intervalSeconds * 1000)) + 1;
    let recorded = r.values.length + r.overwritten;
    if (due <= recorded) return;
    const capacity = this.profile.maxSamples;
    const at = (n: number) => this.measureAt(addSeconds(r.start, r.intervalSeconds * n));
    if (this.isXml || this.memoryFullPolicy === MemoryFullPolicy.Stop) {
      const add = Math.min(due - recorded, Math.max(0, capacity - this.storedCount));
      for (let n = recorded; n < recorded + add; n++) r.values.push(at(n));
      if (this.storedCount >= capacity) this.end('memoryFull');
      return;
    }
    if (due - recorded > capacity) {
      // More than a memory's worth: only the last `capacity` samples survive.
      r.overwritten += r.values.length + (due - recorded - capacity);
      r.values = [];
      recorded = due - capacity;
    }
    for (let n = recorded; n < due; n++) r.values.push(at(n));
    const excess = r.values.length - capacity;
    if (excess > 0) {
      r.values.splice(0, excess);
      r.overwritten += excess;
    }
  }

  private measureAt(time: Date): Value {
    const [t, h] = this.measure ? this.measure(time) : [this.temperature, this.humidity];
    return [t, this.hasHumidity ? h : null];
  }

  /** The recordings as listed, each with what is stored for it. */
  private listed(): { recording: Recording; stored: Stored }[] {
    const channels = { temperature: true as const, humidity: this.hasHumidity };
    if (!this.isXml) {
      const only = this.recordings[0];
      if (this.recordings.length !== 1 || only.values.length === 0) return [];
      const recording: Recording = {
        number: 1,
        start: this.startTime,
        intervalSeconds: this.intervalSeconds,
        channels,
        startedBy: startedByMode[this.mode] ?? 'unknown',
        stoppedBy: this.running ? 'stillRecording' : 'unknown',
        sampleCount: only.values.length,
        timesReconstructed: true,
      };
      return [{ recording, stored: only }];
    }
    return this.recordings
      .filter((r) => r.values.length > 0)
      .map((r, i) => ({
        recording: {
          number: i + 1,
          start: r.start,
          intervalSeconds: r.intervalSeconds,
          channels,
          startedBy: r.startedBy,
          stoppedBy: r.stoppedBy,
          sampleCount: r.values.length,
          timesReconstructed: false,
        },
        stored: r,
      }));
  }

  private requireModbus(what: string) {
    if (this.isXml) throw new Error(`This logger has no ${what}.`);
  }

  private refuseWhileRecording(what: string) {
    if (this.running) throw new RefusedError(`Recording is running; stop it before ${what}.`);
  }

  // ---- features ----

  private startModeFeature(): StartModeFeature {
    return {
      read: async () => {
        const c = await this.readLoggingConfig();
        return { mode: c.startMode, scheduledStart: c.scheduledStart };
      },
      set: (mode, scheduledStart = null) => this.setStart(mode, scheduledStart),
    };
  }

  private memoryFullFeature(): MemoryFullFeature {
    return {
      read: async () => this.memoryFullPolicy,
      set: (policy) => this.setMemoryFullPolicy(policy),
    };
  }

  private partialDownloadFeature(): PartialDownloadFeature {
    const self = this;
    return {
      readPlan: async () => ({ total: this.storedCount, start: this.startTime, intervalSeconds: this.intervalSeconds }),
      async *download(range: SampleRange, onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal) {
        for (const { recording, stored } of self.listed()) {
          const first = Math.max(1, range.first);
          const last = Math.min(recording.sampleCount, range.last);
          const total = Math.max(0, last - first + 1);
          let read = 0;
          for (const s of samplesOf(recording, stored, first, last)) {
            signal?.throwIfAborted();
            yield s;
            if (++read % 62 === 0 || read === total) onProgress?.({ read, total });
          }
        }
      },
    };
  }

  private offsetCalibrationFeature(): OffsetCalibrationFeature {
    return {
      read: () => this.readCalibration(),
      set: (c) => this.setCalibration(c),
      unset: () => this.unsetCalibration(),
    };
  }

  private triggerFeature(): TriggerFeature {
    return {
      read: async () => structuredClone(this.triggerSetting),
      set: async (s) => {
        if (s.start.clock && !s.startTime) throw new RangeError('The clock start trigger needs a start time.');
        if (s.stop.clock && !s.stopTime) throw new RangeError('The clock stop trigger needs a stop time.');
        this.triggerSetting = structuredClone(s);
      },
    };
  }

  private displayMinMaxFeature(): DisplayMinMaxFeature {
    return {
      read: async () => {
        if (this.displayValues) return { ...this.displayValues };
        const [t, h] = this.measureAt(this.clock);
        return { tempMin: t, tempMax: t, humMin: h, humMax: h };
      },
    };
  }

  private eraseFeature(): EraseFeature {
    return {
      run: async () => {
        this.refuseWhileRecording('erasing the memory');
        this.recordings = [];
      },
    };
  }

  private lowBatteryFeature(): LowBatteryFeature {
    return {
      read: async () => this.batteryLow,
      clear: async () => {
        this.batteryLow = false;
      },
    };
  }
}

/** Positions first…last (1-based) of a listed recording, timed as listed. */
function* samplesOf(rec: Recording, stored: Stored, first: number, last: number): Generator<Sample> {
  for (let i = first; i <= last; i++) {
    const [temperature, humidity] = stored.values[i - 1];
    yield { recording: rec.number, index: i, timestamp: addSeconds(rec.start, rec.intervalSeconds * (i - 1)), temperature, humidity };
  }
}
