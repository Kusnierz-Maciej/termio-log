// The common device interface, mirroring TermioLog.Hal/Devices/ILoggerDevice.cs: what the pages
// may call on any logger. Implemented by LoggerDevice (Modbus) and FakeLoggerDevice (both shapes,
// no protocol). Modbus-only extras (readLoggingConfig, setStart, setMemoryFullPolicy, the
// calibration and capture-estimate methods behind the features, readRegisters, readStateWord,
// readDownloadPlan, the range argument of download) stay on LoggerDevice; the pages reach start
// mode, memory full, calibration and the estimate through the features, and the settings summary
// through readLoggingConfig(d) in settings.ts.

import type { LoggerFeatures } from './features';
import type { DeviceInfo, DeviceProfile, DownloadProgress, LiveReading, Recording, Sample, Thresholds } from './models';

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

  /** The recording interval in seconds (the one a new recording takes). */
  readInterval(): Promise<number>;
  setInterval(seconds: number): Promise<void>;
  /** Start recording now (a logger with a start mode is switched to From computer first). */
  startLoggingNow(): Promise<void>;
  stopLoggingNow(): Promise<void>;

  readThresholds(): Promise<Thresholds>;
  setThresholds(t: Thresholds): Promise<void>;
  resetAlarms(): Promise<void>;

  readStoredSampleCount(): Promise<number>;
  /** The recordings in memory, oldest first; empty when nothing is stored. */
  listRecordings(): Promise<Recording[]>;
  /** All stored samples, streamed. */
  download(onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal): AsyncGenerator<Sample>;
}
