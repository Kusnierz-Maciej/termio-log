// Domain types, mirroring TermioLog.Hal/Model/Models.cs.
//
// Times: the logger keeps a wall-clock time with no time zone (like C# DateTime with Kind
// Unspecified). A JS Date always means an instant, so device times are kept as "naive" Dates:
// the wall-clock fields are stored in the Date's UTC fields. Adding an interval then never
// shifts at a daylight-saving change, exactly as in the C# code. Use naiveNow() / fromNaive()
// in time.ts to convert to and from the browser's local time.

/** How a recording begins. Values match the vendor app (verified on hardware). */
export enum StartMode {
  Button = 0,
  FromComputer = 1,
  Scheduled = 2,
}

/** What happens when memory fills. */
export enum MemoryFullPolicy {
  Stop = 0,
  /** Keep logging: drop the oldest records, or start over from empty (overwriteStartsOver). */
  Overwrite = 1,
}

/**
 * One logged measurement. `recording` is the 1-based number of the Recording it belongs to (always
 * 1 on Modbus loggers, which hold one); `index` its 1-based position within that recording.
 */
export interface Sample {
  recording: number;
  index: number;
  /** Naive device time. */
  timestamp: Date;
  temperature: number;
  humidity: number | null;
}

/** The measured channels. */
export interface Channels {
  temperature: true;
  humidity: boolean;
}

/** What started or stopped a recording, where the logger says so. */
export type RecordingEvent =
  | 'unknown'
  | 'button'
  | 'clock'
  | 'powerOn'
  | 'computer'
  | 'memoryFull' // stop only
  | 'powerLoss' // stop only
  | 'stillRecording'; // stop only: not stopped yet

/**
 * One recording in the logger's memory: a run of samples with one start and interval. Modbus
 * loggers hold exactly one and keep no copy of the start and interval it was made with: both come
 * from the current settings, which `timesReconstructed` says (docs/hal-split.md).
 */
export interface Recording {
  /** 1-based, oldest first. */
  number: number;
  /** Naive device time of the first sample. */
  start: Date;
  intervalSeconds: number;
  channels: Channels;
  startedBy: RecordingEvent;
  stoppedBy: RecordingEvent;
  sampleCount: number;
  timesReconstructed: boolean;
}

/**
 * The latched alarm arrows the display shows: set when a reading leaves a threshold, kept until
 * cleared (a new recording or an alarm reset on Modbus). The humidity pair is always false on
 * temperature-only loggers.
 */
export interface AlarmState {
  /** ↑: the temperature went above the upper threshold. */
  tempAboveMax: boolean;
  /** ↓: the temperature went below the lower threshold. */
  tempBelowMin: boolean;
  /** Humidity's ↑: went above the upper humidity threshold. */
  humAboveMax: boolean;
  /** Humidity's ↓: went below the lower humidity threshold. */
  humBelowMin: boolean;
}

export const noAlarms: AlarmState = { tempAboveMax: false, tempBelowMin: false, humAboveMax: false, humBelowMin: false };

/** Any arrow is latched, temperature or humidity. */
export const anyAlarm = (a: AlarmState) => a.tempAboveMax || a.tempBelowMin || a.humAboveMax || a.humBelowMin;

/** The battery as the logger reports it, by its profile's `battery` kind: a level (Modbus) or only a low flag (XML). */
export type Battery = { kind: 'percent'; percent: number } | { kind: 'lowFlag'; low: boolean };

/**
 * Live instantaneous reading plus device state, in protocol-neutral terms. The Modbus logger's
 * raw state word (reg 0) is on `LoggerDevice.readStateWord()`, for diagnostics.
 */
export interface LiveReading {
  temperature: number;
  humidity: number | null;
  alarms: AlarmState;
  /** A recording is running. */
  isLogging: boolean;
  battery: Battery;
}

export interface Thresholds {
  tempMin: number;
  tempMax: number;
  humMin: number | null;
  humMax: number | null;
}

/**
 * The Modbus line's threshold limits, used for its DeviceProfile (read the limits from the
 * profile, not from here): the widest measuring range of any model (TERMIO 1 / 2: −100 … 300 °C,
 * docs/devices.md). Wider than the vendor app's edit dialogs (−99 … 200 °C), which clamp a
 * stored value outside them when opened; the encoding carries ±399.9.
 */
export const ThresholdLimits = { TempMin: -100, TempMax: 300, HumMin: 0, HumMax: 100 } as const;

/**
 * Calibration offsets (°C / %RH). On read, null = not set (or no humidity sensor); on write,
 * null = keep what the device holds. Raw register words are filled in on read.
 */
export interface Calibration {
  tempOffset: number | null;
  humOffset: number | null;
  tempRaw?: number | null;
  humRaw?: number | null;
}

export interface LoggingConfig {
  startMode: StartMode;
  /** Naive device time; set in Scheduled mode (the start of the current/next recording). */
  scheduledStart: Date | null;
  intervalSeconds: number;
  memoryFull: MemoryFullPolicy;
  isLogging: boolean;
}

export interface DeviceInfo {
  name: string;
  deviceType: number;
  firmwareVersion: number;
  serialNumber: string;
  productionDate: Date | null;
  activationDate: Date | null;
  isActivated: boolean;
  hasHumidity: boolean;
  /** The model's name where the logger gives one (XML: TPlogA1). */
  modelName?: string | null;
  /** The firmware version as the logger writes it (XML: 1.4.2). */
  firmwareText?: string | null;
}

/** When a channel's thresholds raise an alarm (XML config/sensorN/alarm/mode); the values are the logger's. */
export enum AlarmMode {
  /** Never: the thresholds do nothing. */
  Off = 0,
  Always = 1,
  /** Only while recording. */
  Recording = 2,
}

/** Each channel's alarm mode. Humidity is null on temperature-only loggers. */
export interface AlarmModes {
  temperature: AlarmMode;
  humidity: AlarmMode | null;
}

/** Which of Termoprodukt's two protocols a logger speaks (docs/hal-split.md). */
export type LoggerLine = 'modbus' | 'xml';

/** An inclusive range of allowed values. */
export interface ValueRange {
  min: number;
  max: number;
}

export const inRange = (r: ValueRange, v: number) => !Number.isNaN(v) && v >= r.min && v <= r.max;

/**
 * What a connected logger allows and how its values look: data only, for every feature, so limits
 * and formats come from one place and the UI follows the device, not its model or protocol. Built
 * per device at connect (docs/hal-split.md, "Profile and features"). Humidity values are null on
 * temperature-only loggers. Mirrors DeviceProfile.cs.
 */
export interface DeviceProfile {
  line: LoggerLine;
  channels: Channels;
  /** Smallest step the logger sends: °C and %RH. */
  resolution: { temperature: number; humidity: number | null };
  /** stepSeconds: intervals are whole multiples of it (the XML TERMIOPLUS: 15 s); 1 when left out. */
  interval: { minSeconds: number; maxSeconds: number; stepSeconds?: number };
  thresholds: { temperature: ValueRange; humidity: ValueRange | null };
  nameMaxBytes: number;
  /** A level 0–100 % (Modbus) or only a low flag (XML). */
  battery: 'percent' | 'lowFlag';
  /** How often the live value changes when not recording. */
  liveRefreshSeconds: number;
  /** How many samples the memory holds. */
  maxSamples: number;
  /**
   * The memory is counted in records of this many samples (XML); 1 when left out (Modbus). Above 1
   * the stored count is an upper bound: a recording's last record may not be full.
   */
  samplesPerRecord?: number;
  /**
   * The memory keeps several recordings, each with its own start and interval, and a start adds one
   * (XML). False: it keeps one, a start replaces it, and its times come from the current settings
   * (Modbus), so changing the interval or starting anew affects the stored samples.
   */
  multipleRecordings: boolean;
}

/**
 * What MemoryFullPolicy.Overwrite does at a full memory. True (Modbus, one recording; seen on a
 * TERMIO 15): everything is lost and the recording starts over from empty. False (XML; seen on a
 * TERMIOPLUS): the oldest records go, one at a time.
 */
export const overwriteStartsOver = (p: DeviceProfile) => !p.multipleRecordings;

/** Estimated capture window, from the profile's capacity × interval. */
export interface CaptureEstimate {
  maxSamples: number;
  storedSamples: number;
  remainingSamples: number;
  intervalSeconds: number;
  fullDurationSeconds: number;
  /** Naive device time; null when the run overwrites or has no known start. */
  estimatedEnd: Date | null;
  memoryFull: MemoryFullPolicy;
}

export const isContinuous = (c: CaptureEstimate) => c.memoryFull === MemoryFullPolicy.Overwrite;

/**
 * The estimate for a memory of `maxSamples`: full after interval × size, ending at that from the
 * scheduled start unless the run overwrites or has no start. Pure calculation.
 */
export function captureEstimateFor(maxSamples: number, config: LoggingConfig, storedSamples: number): CaptureEstimate {
  const full = config.intervalSeconds * maxSamples;
  const start = config.scheduledStart;
  return {
    maxSamples,
    storedSamples,
    remainingSamples: Math.max(0, maxSamples - storedSamples),
    intervalSeconds: config.intervalSeconds,
    fullDurationSeconds: full,
    estimatedEnd:
      config.memoryFull === MemoryFullPolicy.Overwrite || !start ? null : new Date(start.getTime() + full * 1000),
    memoryFull: config.memoryFull,
  };
}

export interface DownloadProgress {
  read: number;
  total: number;
}

/** Stored samples by position, 1-based and inclusive (the logger's readIndex). */
export interface SampleRange {
  first: number;
  last: number;
}

/**
 * What a download would give, from the logger's current settings: the stored count, and the time
 * of sample 1 and the spacing. These need not be the recording's (the logger keeps no copy).
 */
export interface DownloadPlan {
  total: number;
  start: Date;
  intervalSeconds: number;
}

/** Time of the stored sample at a 1-based position. */
export const sampleTime = (p: DownloadPlan, index: number) => new Date(p.start.getTime() + p.intervalSeconds * 1000 * (index - 1));

/**
 * The stored samples timed within [from, to] (inclusive), or null when none are. Times are the
 * plan's: start + interval × (index − 1).
 */
export function rangeForTimes(p: DownloadPlan, from: Date, to: Date): SampleRange | null {
  if (p.total < 1 || p.intervalSeconds <= 0 || to < from) return null;
  const step = p.intervalSeconds * 1000;
  const first = Math.max(1, Math.ceil((from.getTime() - p.start.getTime()) / step) + 1);
  const last = Math.min(p.total, Math.floor((to.getTime() - p.start.getTime()) / step) + 1);
  return first <= last ? { first, last } : null;
}

/**
 * The XML logger's start and stop triggers (several can be on) and their times (naive device time).
 * A time is needed only with its clock trigger.
 */
export interface TriggerSetting {
  start: { button: boolean; clock: boolean; powerOn: boolean };
  stop: { button: boolean; clock: boolean };
  startTime: Date | null;
  stopTime: Date | null;
}

/** The lowest and highest values the logger's display shows (MIN / MAX); humidity null without a humidity channel. */
export interface MinMaxValues {
  tempMin: number;
  tempMax: number;
  humMin: number | null;
  humMax: number | null;
}
