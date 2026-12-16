// The common device interface, mirroring TermioLog.Hal/Devices/ILoggerDevice.cs: what the pages
// may call on any logger. Implemented by LoggerDevice (Modbus) and FakeLoggerDevice (both shapes,
// no protocol). Modbus-only extras (readRegisters, readStateWord, readDownloadPlan,
// readSecondsToNextMeasurement, the range argument of download) stay on LoggerDevice.

import type { LoggerFeatures } from './features';
import type {
  Calibration,
  CaptureEstimate,
  DeviceInfo,
  DeviceProfile,
  DownloadProgress,
  LiveReading,
  LoggingConfig,
  MemoryFullPolicy,
  Recording,
  Sample,
  StartMode,
  Thresholds,
} from './models';

export interface CommonLoggerDevice extends LoggerFeatures {
  /** Throws before connect. */
  readonly info: DeviceInfo;
  /** What this logger allows and how its values look: the source of limits for every feature. */
  readonly profile: DeviceProfile;
  readonly isConnected: boolean;
  connect(): Promise<void>;

  readLive(): Promise<LiveReading>;
  readClock(): Promise<Date>;
  setClock(value: Date): Promise<void>;
  readName(): Promise<string>;
  setName(name: string): Promise<void>;

  readLoggingConfig(): Promise<LoggingConfig>;
  setInterval(seconds: number): Promise<void>;
  setStart(mode: StartMode, scheduledStart?: Date | null): Promise<void>;
  setMemoryFullPolicy(policy: MemoryFullPolicy): Promise<void>;
  /** Start recording now; returns the start mode before (Modbus switches to FromComputer first). */
  startLoggingNow(): Promise<StartMode>;
  stopLoggingNow(): Promise<void>;

  readThresholds(): Promise<Thresholds>;
  setThresholds(t: Thresholds): Promise<void>;
  readCalibration(): Promise<Calibration>;
  setCalibration(c: Calibration): Promise<void>;
  unsetCalibration(): Promise<void>;
  resetAlarms(): Promise<void>;

  readStoredSampleCount(): Promise<number>;
  /** The recordings in memory, oldest first; empty when nothing is stored. */
  listRecordings(): Promise<Recording[]>;
  /** All stored samples, streamed. */
  download(onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal): AsyncGenerator<Sample>;
  /** Pure calculation, from the profile's capacity. */
  estimateCapture(config: LoggingConfig, storedSamples: number): CaptureEstimate;
}
