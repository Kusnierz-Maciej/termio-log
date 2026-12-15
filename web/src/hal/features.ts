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
  MemoryFullPolicy,
  Sample,
  SampleRange,
  StartMode,
} from './models';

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

/** Low-level access for the Service page tools, one kind per line; the XML line's tree access joins in Phase 2. */
export type RawAccessFeature = RegisterAccess;

// XML-line features (null on Modbus). Their members arrive with the XML device (Phase 4), once
// the protocol is confirmed on hardware. Branded so that nothing else passes for one meanwhile.

/** Start and stop triggers (button, clock, power-on) and start / stop time (XML). */
export interface TriggerFeature {
  readonly feature: 'triggers';
}
/** The display's MIN / MAX values (XML). */
export interface DisplayMinMaxFeature {
  readonly feature: 'displayMinMax';
}
/** Erase all data (XML). */
export interface EraseFeature {
  readonly feature: 'erase';
}
/** The low-battery flag and clearing it (XML). */
export interface LowBatteryFeature {
  readonly feature: 'lowBattery';
}

/** The optional features of a device; null = this logger cannot do it. */
export interface LoggerFeatures {
  readonly startMode: StartModeFeature | null;
  readonly triggers: TriggerFeature | null;
  readonly memoryFull: MemoryFullFeature | null;
  readonly partialDownload: PartialDownloadFeature | null;
  readonly captureEstimate: CaptureEstimateFeature | null;
  readonly offsetCalibration: OffsetCalibrationFeature | null;
  readonly displayMinMax: DisplayMinMaxFeature | null;
  readonly erase: EraseFeature | null;
  readonly lowBattery: LowBatteryFeature | null;
  readonly rawAccess: RawAccessFeature | null;
}
