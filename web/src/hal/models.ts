// Domain types, mirroring TermioLog.Hal/Model/Models.cs.
//
// Times: the logger keeps a wall-clock time with no time zone (like C# DateTime with Kind
// Unspecified). A JS Date always means an instant, so device times are kept as "naive" Dates:
// the wall-clock fields are stored in the Date's UTC fields. Adding an interval then never
// shifts at a daylight-saving change, exactly as in the C# code. Use naiveNow() / fromNaive()
// in time.ts to convert to and from the browser's local time.

import { Reg } from './reg';

/** How a recording begins. Values match the vendor app (verified on hardware). */
export enum StartMode {
  Button = 0,
  FromComputer = 1,
  Scheduled = 2,
}

/** What happens when memory fills. */
export enum MemoryFullPolicy {
  Stop = 0,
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

export interface LiveReading {
  temperature: number;
  humidity: number | null;
  stateWord: number;
  batteryPercent: number;
}

/** ↑ on the display: the temperature went above the upper threshold (latched until a new recording or alarm reset). */
export const wentAboveMax = (r: LiveReading) => (r.stateWord & Reg.StateAboveMax) !== 0;
/** ↓ on the display: the temperature went below the lower threshold. */
export const wentBelowMin = (r: LiveReading) => (r.stateWord & Reg.StateBelowMin) !== 0;
/** Humidity's own ↑ (humidity models): went above the upper humidity threshold, latched the same way. */
export const humWentAboveMax = (r: LiveReading) => (r.stateWord & Reg.StateHumAboveMax) !== 0;
/** Humidity's own ↓: went below the lower humidity threshold. */
export const humWentBelowMin = (r: LiveReading) => (r.stateWord & Reg.StateHumBelowMin) !== 0;
/** Recording is running (reg 0 bit 2). */
export const isLogging = (r: LiveReading) => (r.stateWord & Reg.StateLogging) !== 0;

export interface Thresholds {
  tempMin: number;
  tempMax: number;
  humMin: number | null;
  humMax: number | null;
}

/**
 * Threshold limits: the widest measuring range of any model (TERMIO 1 / 2: −100 … 300 °C,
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
}

/** Estimated capture window, from a per-model capacity constant × interval. */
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
