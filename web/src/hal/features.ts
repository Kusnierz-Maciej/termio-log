// Optional features, mirroring TermioLog.Hal/Devices/Features.cs (docs/hal-split.md, "Optional
// features"): what only some loggers can do. A device's feature property is null when the logger
// cannot do it, so the pages show or refuse by that, never by model or protocol. How a feature
// behaves (limits, formats) comes from the device's DeviceProfile, not from here.

import type {
  CaptureEstimate,
  Calibration,
  DownloadPlan,
  DownloadProgress,
  LoggingConfig,
  AlarmModes,
  MemoryFullPolicy,
  MinMaxValues,
  Sample,
  SampleRange,
  StartMode,
  TriggerSetting,
} from './models';
import type { InfoTree } from './xml-files';

/** How a recording starts: the mode and, in Scheduled mode, the time (naive device time). */
export interface StartSetting {
  mode: StartMode;
  scheduledStart: Date | null;
}

/** Start mode: by the button, from the computer, or at a set time (Modbus). */
export interface StartModeFeature {
  read(): Promise<StartSetting>;
  /** The start time is written only for Scheduled and when given. */
  set(mode: StartMode, scheduledStart?: Date | null): Promise<void>;
}

/** What happens when the memory is full: stop or overwrite the oldest (Modbus). */
export interface MemoryFullFeature {
  read(): Promise<MemoryFullPolicy>;
  set(policy: MemoryFullPolicy): Promise<void>;
}

/**
 * Download part of the memory (Modbus: the stream is seekable). Loggers without it download
 * everything with download(); trimming afterwards covers the rest.
 */
export interface PartialDownloadFeature {
  /** The stored count and the start and interval that time the samples. */
  readPlan(): Promise<DownloadPlan>;
  /** Only the samples in the range (clamped to what is stored); indexes and times as in the full download. */
  download(range: SampleRange, onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal): AsyncGenerator<Sample>;
}

/** How far the memory is filled and when it will be full. Pure calculation, no device I/O. */
export interface CaptureEstimateFeature {
  estimate(config: LoggingConfig, storedSamples: number): CaptureEstimate;
}

/** An offset per channel (Modbus regs 300/301; whether the firmware applies it is unknown). */
export interface OffsetCalibrationFeature {
  read(): Promise<Calibration>;
  /** A null offset keeps what the device holds. */
  set(calibration: Calibration): Promise<void>;
  /** Back to "not set", as on an uncalibrated unit. */
  unset(): Promise<void>;
}

/** Modbus holding registers, read-only: writes go through the features above. */
export interface RegisterAccess {
  kind: 'registers';
  readRegisters(address: number, count: number): Promise<number[]>;
}

/** The XML logger's info tree (a), read-only: writes go through the features above. */
export interface TreeAccess {
  kind: 'tree';
  readTree(): Promise<InfoTree>;
}

/** Low-level access for the Service page tools, one kind per line. */
export type RawAccessFeature = RegisterAccess | TreeAccess;

// XML-line features (null on Modbus). Their members follow docs/xml-protocol.md (the info tree and
// the one-letter commands), checked on a TERMIOPLUS (2026-12-18); the XML device (xml-device.ts) and
// the device-level fake (fake-device.ts, for tests) implement them.

/**
 * Start and stop triggers and the start / stop time (XML: config/logger/start_triggers,
 * stop_triggers, start_time, stop_time). Several triggers can be on at once.
 */
export interface TriggerFeature {
  read(): Promise<TriggerSetting>;
  /** Writes all of it. A clock trigger needs its time (RangeError without); a time without its trigger is kept but does nothing. */
  set(setting: TriggerSetting): Promise<void>;
}
/**
 * When the thresholds raise an alarm, per channel (XML: config/sensorN/alarm/mode). A new logger has
 * them off. Without the feature (Modbus) they always do.
 */
export interface AlarmModeFeature {
  read(): Promise<AlarmModes>;
  /** Refused while recording (RefusedError). A null humidity mode keeps it. */
  set(modes: AlarmModes): Promise<void>;
}
/**
 * Whether the logger flashes on an alarm (XML: config/device/led_mode): its LED (TERMIOPLUS) or its
 * whole screen (Termio-2). A new logger has it
 * off. It needs an alarm mode that raises alarms to show anything.
 */
export interface AlarmFlashFeature {
  read(): Promise<boolean>;
  set(blink: boolean): Promise<void>;
}
/** The display's MIN / MAX values (XML: status/sensorN/value/min, max). */
export interface DisplayMinMaxFeature {
  read(): Promise<MinMaxValues>;
}
/** Erase all recordings (XML: `e DELETE`, or `D` before firmware 1.42). */
export interface EraseFeature {
  /** Refused while recording (RefusedError). */
  run(): Promise<void>;
}
/**
 * The latched low-battery flag (XML: status/device/alarm/lobatt_detected) and clearing it (`B`).
 * The same flag is in LiveReading.battery; this reads it alone.
 */
export interface LowBatteryFeature {
  read(): Promise<boolean>;
  clear(): Promise<void>;
}

/**
 * The countdown to the logger's next measurement (Modbus regs 36 / 37; XML: from its clock), so the Live page adds a
 * chart point only for a new measurement. Web only (the CLI has no live chart): not in C#.
 */
export interface MeasurementCountdownFeature {
  /** Seconds until the next measurement (while recording: the next saved sample); null when it cannot be told. */
  secondsToNext(recording: boolean, intervalSeconds: number): Promise<number | null>;
  /** It measures at the same rate while recording (XML); else only when it saves a sample (Modbus). */
  readonly steady?: boolean;
}

/** The optional features of a device; null = this logger cannot do it. */
export interface LoggerFeatures {
  readonly startMode: StartModeFeature | null;
  readonly triggers: TriggerFeature | null;
  readonly memoryFull: MemoryFullFeature | null;
  readonly partialDownload: PartialDownloadFeature | null;
  readonly captureEstimate: CaptureEstimateFeature | null;
  readonly offsetCalibration: OffsetCalibrationFeature | null;
  readonly alarmMode: AlarmModeFeature | null;
  readonly alarmFlash: AlarmFlashFeature | null;
  readonly displayMinMax: DisplayMinMaxFeature | null;
  readonly erase: EraseFeature | null;
  readonly lowBattery: LowBatteryFeature | null;
  readonly rawAccess: RawAccessFeature | null;
  readonly measurementCountdown: MeasurementCountdownFeature | null;
}

/** The names of the optional features. */
export const FeatureNames = [
  'startMode',
  'triggers',
  'memoryFull',
  'partialDownload',
  'captureEstimate',
  'offsetCalibration',
  'alarmMode',
  'alarmFlash',
  'displayMinMax',
  'erase',
  'lowBattery',
  'rawAccess',
  'measurementCountdown',
] as const satisfies readonly (keyof LoggerFeatures)[];

/** Which optional features a device has: safe to hand to the pages (no device calls). */
export type FeatureSet = { readonly [K in keyof LoggerFeatures]: boolean };

export function featureSet(f: LoggerFeatures): FeatureSet {
  return Object.fromEntries(FeatureNames.map((n) => [n, f[n] !== null])) as FeatureSet;
}
