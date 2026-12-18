// The feature API the page calls. Mirrors ILoggerDevice + LoggerDevice + LoggerDeviceTempHum +
// LoggerDeviceFactory + DeviceCapacity + ModbusProfile from TermioLog.Hal/Devices. Same rules as the C# side.

import * as C from './codec';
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
  RegisterAccess,
  StartModeFeature,
  TriggerFeature,
} from './features';
import { ModbusClient, ModbusError } from './modbus';
import {
  type CaptureEstimate,
  type Calibration,
  type DeviceInfo,
  type DeviceProfile,
  type DownloadPlan,
  type DownloadProgress,
  type LiveReading,
  type LoggingConfig,
  type Recording,
  type RecordingEvent,
  type Sample,
  type SampleRange,
  type Thresholds,
  type ValueRange,
  MemoryFullPolicy,
  StartMode,
  ThresholdLimits,
  captureEstimateFor,
  inRange,
} from './models';
import { Reg } from './reg';

/** Per-model memory capacity (the device does not report it). */
export const DefaultMaxSamples = 32000;
const CapacityByType: Record<number, number> = {
  0x0310: 32000, // temp-only unit, confirmed by the owner (2026-12-04)
};
/**
 * Temperature + humidity models (0x02xx): 16000 samples. Each stored sample is one temperature +
 * humidity pair, and the TERMIOPLUS datasheet gives "32,000 readings (16,000 temp + 16,000
 * humidity)". From the datasheet only; not yet checked on such a logger.
 */
export const TempHumMaxSamples = 16000;
export const maxSamplesFor = (deviceType: number) =>
  CapacityByType[deviceType] ?? (deviceType >> 8 === 0x02 ? TempHumMaxSamples : DefaultMaxSamples);

/**
 * The profile of a Modbus logger, from what it reports (reg 17: humidity and, through the
 * capacity table, the memory size) and the line's limits (docs/devices.md).
 */
export function modbusProfile(deviceType: number, hasHumidity: boolean): DeviceProfile {
  return {
    line: 'modbus',
    channels: { temperature: true, humidity: hasHumidity },
    resolution: { temperature: 0.1, humidity: hasHumidity ? 0.1 : null },
    interval: { minSeconds: 1, maxSeconds: C.MaxIntervalSeconds },
    thresholds: {
      temperature: { min: ThresholdLimits.TempMin, max: ThresholdLimits.TempMax },
      humidity: hasHumidity ? { min: ThresholdLimits.HumMin, max: ThresholdLimits.HumMax } : null,
    },
    nameMaxBytes: C.NameBytes,
    battery: 'percent',
    liveRefreshSeconds: 30, // when not recording (docs/protocol.md)
    maxSamples: maxSamplesFor(deviceType),
    multipleRecordings: false,
  };
}

/** Recording at this interval or a shorter one, the logger measures only for the samples it saves. */
const SavesOnlyUpToSeconds = 30;

/** Consecutive failed download batches tolerated (each followed by a re-seek). */
const MaxBatchFailures = 3;

export class LoggerDevice implements CommonLoggerDevice {
  private _info: DeviceInfo | null = null;

  constructor(
    protected readonly modbus: ModbusClient,
    /** Whether this model has a humidity sensor (device type 0x02xx). */
    readonly hasHumidity = false,
  ) {}

  get info(): DeviceInfo {
    if (!this._info) throw new Error('Not connected.');
    return this._info;
  }

  /** Limits, resolution and capacity: the source of limits for every feature. Like C#, from the device type (0 before connect). */
  get profile(): DeviceProfile {
    return modbusProfile(this._info?.deviceType ?? 0, this.hasHumidity);
  }

  get isConnected() {
    return this._info !== null;
  }

  async connect(): Promise<void> {
    const block1 = await this.modbus.readHoldingRegisters(0, 29);
    const block2 = await this.modbus.readHoldingRegisters(Reg.Name, 90);
    const b2 = (reg: number) => block2[reg - Reg.Name];
    this._info = {
      name: C.decodeName(block2.slice(0, 22)),
      deviceType: block1[Reg.DeviceType],
      firmwareVersion: block1[Reg.Firmware],
      serialNumber: C.decodeSerial(block2.slice(Reg.SerialNumber - Reg.Name, Reg.SerialNumber - Reg.Name + 3)),
      productionDate: C.decodeProductionDate(
        block1[Reg.ProductionDate],
        block1[Reg.ProductionDate + 1],
        block1[Reg.ProductionDate + 2],
      ),
      activationDate: C.decodeActivationDate(b2(Reg.ActivationDate), b2(Reg.ActivationDate + 1)),
      isActivated: block1[Reg.Activation] !== Reg.NotActivatedMagic,
      hasHumidity: this.hasHumidity,
    };
  }

  /** Raw register words, for a settings backup. Read-only. */
  async readRegisters(address: number, count: number): Promise<number[]> {
    return this.modbus.readHoldingRegisters(address, count);
  }

  /**
   * Seconds until the logger measures next, from its own countdown (TERMIO 15, 2026-12-18). Not
   * recording: reg 37, every 30 s. Recording at up to 30 s: it measures only when it saves a sample
   * (regs 35-36; reg 37 stands still). Recording at more: reg 37 again, every 15 s.
   */
  async readSecondsToNextMeasurement(recording: boolean, intervalSeconds: number): Promise<number> {
    if (recording && intervalSeconds <= SavesOnlyUpToSeconds)
      return C.decodeInterval(await this.modbus.readHoldingRegisters(Reg.SampleCountdown, 2));
    const [w] = await this.modbus.readHoldingRegisters(Reg.MeasureCountdown, 1);
    return w >> 8;
  }

  async readLive(): Promise<LiveReading> {
    const r = await this.modbus.readHoldingRegisters(Reg.LiveTempHum, 2);
    const { temp, hum } = C.decodeTempHumPair(r[0], r[1]);
    const [state] = await this.modbus.readHoldingRegisters(Reg.State, 1);
    const [battery] = await this.modbus.readHoldingRegisters(Reg.BatteryStatus, 1);
    return {
      temperature: temp,
      humidity: this.hasHumidity ? hum : null,
      alarms: C.decodeAlarmState(state),
      isLogging: C.decodeIsLogging(state),
      battery: { kind: 'percent', percent: C.decodeBatteryPercent(battery) },
    };
  }

  /**
   * The raw state word (reg 0): start mode, recording and wrap bits in the low byte, the latched
   * alarm arrows in the high byte. Modbus only, for diagnostics; the common view is
   * `LiveReading.alarms` and `isLogging`.
   */
  async readStateWord(): Promise<number> {
    const [state] = await this.modbus.readHoldingRegisters(Reg.State, 1);
    return state;
  }

  async readClock(): Promise<Date> {
    return C.decodeDateTime(await this.modbus.readHoldingRegisters(Reg.Clock, 4));
  }

  async setClock(value: Date): Promise<void> {
    await this.modbus.writeMultipleRegisters(Reg.Clock, C.encodeDateTime(value));
  }

  async readName(): Promise<string> {
    return C.decodeName(await this.modbus.readHoldingRegisters(Reg.Name, 22));
  }

  async setName(name: string): Promise<void> {
    await this.modbus.writeMultipleRegisters(Reg.Name, C.encodeName(name));
    if (this._info) this._info = { ...this._info, name };
  }

  async readLoggingConfig(): Promise<LoggingConfig> {
    const [state] = await this.modbus.readHoldingRegisters(Reg.State, 1);
    const low = C.loByte(state);
    const startMode = (low & 0x3) as StartMode;
    const interval = C.decodeInterval(await this.modbus.readHoldingRegisters(Reg.Interval, 2));
    const scheduledStart =
      startMode === StartMode.Scheduled ? C.decodeDateTime(await this.modbus.readHoldingRegisters(Reg.StartTime, 4)) : null;
    return {
      startMode,
      scheduledStart,
      intervalSeconds: interval,
      memoryFull: low & 0x8 ? MemoryFullPolicy.Overwrite : MemoryFullPolicy.Stop,
      isLogging: C.decodeIsLogging(state),
    };
  }

  async readInterval(): Promise<number> {
    return C.decodeInterval(await this.modbus.readHoldingRegisters(Reg.Interval, 2));
  }

  async setInterval(seconds: number): Promise<void> {
    await this.modbus.writeMultipleRegisters(Reg.Interval, C.encodeInterval(seconds));
  }

  async setStart(mode: StartMode, scheduledStart: Date | null = null): Promise<void> {
    if (mode === StartMode.Scheduled && scheduledStart)
      await this.modbus.writeMultipleRegisters(Reg.StartTime, C.encodeDateTime(scheduledStart));
    await this.modbus.writeSingleRegister(Reg.StartModeBit0, mode & 1);
    await this.modbus.writeSingleRegister(Reg.StartModeBit1, mode & 2);
  }

  async setMemoryFullPolicy(policy: MemoryFullPolicy): Promise<void> {
    await this.modbus.writeSingleRegister(Reg.WrapAround, policy);
  }

  /**
   * Start recording now, switching to FromComputer first if needed (the logger honours the start
   * command only in that mode). Read startMode first to tell the user when it was switched.
   */
  async startLoggingNow(): Promise<void> {
    const previous = (await this.readLoggingConfig()).startMode;
    if (previous !== StartMode.FromComputer) await this.setStart(StartMode.FromComputer);
    await this.modbus.writeSingleRegister(Reg.Logging, 1);
  }

  /**
   * Stops by writing the start mode the logger already has. Reg 82 = 0 stops only a recording in
   * From computer mode (one started by the button runs on), while any write of the start mode ends
   * a recording, however it began (tested on a TERMIO 15, 2026-12-17).
   */
  async stopLoggingNow(): Promise<void> {
    const [state] = await this.modbus.readHoldingRegisters(Reg.State, 1);
    await this.modbus.writeSingleRegister(Reg.StartModeBit0, state & 1);
    await this.modbus.writeSingleRegister(Reg.StartModeBit1, state & 2);
  }

  async readThresholds(): Promise<Thresholds> {
    const lower = await this.modbus.readHoldingRegisters(Reg.LowerThreshold, 2);
    const upper = await this.modbus.readHoldingRegisters(Reg.UpperThreshold, 2);
    const lo = C.decodeTempHumPair(lower[0], lower[1]);
    const hi = C.decodeTempHumPair(upper[0], upper[1]);
    return {
      tempMin: lo.temp,
      tempMax: hi.temp,
      humMin: this.hasHumidity ? lo.hum : null,
      humMax: this.hasHumidity ? hi.hum : null,
    };
  }

  /**
   * Write both thresholds. Refused while recording (the vendor app locks them). A null humidity
   * keeps what the device holds.
   */
  async setThresholds(t: Thresholds): Promise<void> {
    validateThresholds(t, this.profile);
    if ((await this.readLoggingConfig()).isLogging)
      throw new RefusedError('Recording is running; stop it before changing thresholds.');
    const lower = await this.modbus.readHoldingRegisters(Reg.LowerThreshold, 2);
    const upper = await this.modbus.readHoldingRegisters(Reg.UpperThreshold, 2);
    const hMin = t.humMin ?? C.decodeTempHumPair(lower[0], lower[1]).hum;
    const hMax = t.humMax ?? C.decodeTempHumPair(upper[0], upper[1]).hum;
    await this.modbus.writeMultipleRegisters(Reg.LowerThreshold, C.encodeTempHumPair(t.tempMin, hMin));
    await this.modbus.writeMultipleRegisters(Reg.UpperThreshold, C.encodeTempHumPair(t.tempMax, hMax));
  }

  async readCalibration(): Promise<Calibration> {
    const raw = await this.modbus.readHoldingRegisters(Reg.TempCorrection, 2);
    return {
      tempOffset: C.decodeCorrection(raw[0]),
      humOffset: this.hasHumidity ? C.decodeCorrection(raw[1]) : null,
      tempRaw: raw[0],
      humRaw: this.hasHumidity ? raw[1] : null,
    };
  }

  /** Write offsets; null leaves that register alone. Keeps the high byte. Validates both first. */
  async setCalibration(c: Calibration): Promise<void> {
    const current = await this.modbus.readHoldingRegisters(Reg.TempCorrection, 2);
    const temp = c.tempOffset !== null ? C.encodeCorrection(current[0], c.tempOffset) : null;
    const hum = this.hasHumidity && c.humOffset !== null ? C.encodeCorrection(current[1], c.humOffset) : null;
    if (temp !== null) await this.modbus.writeMultipleRegisters(Reg.TempCorrection, [temp]);
    if (hum !== null) await this.modbus.writeMultipleRegisters(Reg.HumCorrection, [hum]);
  }

  /** Back to "not set" (low byte 0xFF), as on an uncalibrated unit. */
  async unsetCalibration(): Promise<void> {
    const current = await this.modbus.readHoldingRegisters(Reg.TempCorrection, 2);
    await this.modbus.writeMultipleRegisters(Reg.TempCorrection, [C.encodeCorrectionNotSet(current[0])]);
    if (this.hasHumidity)
      await this.modbus.writeMultipleRegisters(Reg.HumCorrection, [C.encodeCorrectionNotSet(current[1])]);
  }

  /** Clear the latched ↑/↓ arrows: rewrite reg 0 with its high byte cleared. Refused while recording. */
  async resetAlarms(): Promise<void> {
    const [state] = await this.modbus.readHoldingRegisters(Reg.State, 1);
    if (state & Reg.StateLogging)
      throw new RefusedError('Recording is running; stop it before resetting the alarm arrows.');
    await this.modbus.writeMultipleRegisters(Reg.State, [state & 0x00ff]);
  }

  async readStoredSampleCount(): Promise<number> {
    return C.decodePackedIndex(await this.modbus.readHoldingRegisters(Reg.WriteIndex, 2));
  }

  /** Stored count, and the start time (regs 5–8) and interval that time a download. */
  async readDownloadPlan(): Promise<DownloadPlan> {
    const total = await this.readStoredSampleCount();
    const config = await this.readLoggingConfig();
    const start = C.decodeDateTime(await this.modbus.readHoldingRegisters(Reg.StartTime, 4));
    return { total, start, intervalSeconds: config.intervalSeconds };
  }

  /**
   * The one recording a Modbus logger holds, timed from the current settings (start regs 5–8,
   * interval), hence timesReconstructed. Started by: the current start mode; stopped by: still
   * recording, or unknown. Empty when nothing is stored.
   */
  async listRecordings(): Promise<Recording[]> {
    const { total, start, intervalSeconds } = await this.readDownloadPlan();
    if (total === 0) return [];
    const config = await this.readLoggingConfig();
    const startedBy: Record<StartMode, RecordingEvent> = {
      [StartMode.Button]: 'button',
      [StartMode.FromComputer]: 'computer',
      [StartMode.Scheduled]: 'clock',
    };
    return [
      {
        number: 1,
        start,
        intervalSeconds,
        channels: { temperature: true, humidity: this.hasHumidity },
        startedBy: startedBy[config.startMode] ?? 'unknown',
        stoppedBy: config.isLogging ? 'stillRecording' : 'unknown',
        sampleCount: total,
        timesReconstructed: true,
      },
    ];
  }

  /**
   * Stream the stored samples, as the vendor app does: set readIndex = 1, then read reg 144 with
   * count 0 until done. On a failed batch, re-seek to the next missing sample instead of resending.
   * Timestamps: start time (regs 5–8) + interval × position.
   *
   * With a range, only those samples: readIndex starts at range.first (the same seek as the
   * resume) and the stream stops after range.last. Indexes and times stay those of the full
   * download. Progress counts the range.
   */
  async *download(onProgress?: (p: DownloadProgress) => void, signal?: AbortSignal, range?: SampleRange): AsyncGenerator<Sample> {
    const { total: stored, start, intervalSeconds } = await this.readDownloadPlan();
    const first = Math.max(1, range?.first ?? 1);
    const last = Math.min(stored, range?.last ?? stored);
    const total = Math.max(0, last - first + 1);
    await this.writePackedIndex(Reg.ReadIndex, first);

    let got = 0;
    let failures = 0;
    while (got < total) {
      signal?.throwIfAborted();
      let words: number[];
      try {
        words = await this.modbus.readStream(Reg.LogStream);
        failures = 0;
      } catch (e) {
        if (!(e instanceof ModbusError) || ++failures > MaxBatchFailures) throw e;
        await this.writePackedIndex(Reg.ReadIndex, first + got);
        continue;
      }
      if (words.length < 2) break; // nothing more to give

      for (let w = 0; w + 1 < words.length && got < total; w += 2) {
        const { temp, hum } = C.decodeTempHumPair(words[w], words[w + 1]);
        const index = first + got;
        yield {
          recording: 1,
          index,
          timestamp: new Date(start.getTime() + intervalSeconds * 1000 * (index - 1)),
          temperature: temp,
          humidity: this.hasHumidity ? hum : null,
        };
        got++;
      }
      onProgress?.({ read: got, total });
    }
  }

  /** Pure calculation, no device I/O. */
  estimateCapture(config: LoggingConfig, storedSamples: number): CaptureEstimate {
    return captureEstimateFor(this.profile.maxSamples, config, storedSamples);
  }

  // ---- optional features (features.ts): thin views over the methods above, as in C# ----

  readonly startMode: StartModeFeature = {
    read: async () => {
      const c = await this.readLoggingConfig();
      return { mode: c.startMode, scheduledStart: c.scheduledStart };
    },
    set: (mode, scheduledStart = null) => this.setStart(mode, scheduledStart),
  };

  readonly memoryFull: MemoryFullFeature = {
    read: async () => (await this.readLoggingConfig()).memoryFull,
    set: (policy) => this.setMemoryFullPolicy(policy),
  };

  readonly partialDownload: PartialDownloadFeature = {
    readPlan: () => this.readDownloadPlan(),
    download: (range, onProgress, signal) => this.download(onProgress, signal, range),
  };

  readonly captureEstimate: CaptureEstimateFeature = {
    estimate: (config, storedSamples) => this.estimateCapture(config, storedSamples),
  };

  readonly offsetCalibration: OffsetCalibrationFeature = {
    read: () => this.readCalibration(),
    set: (c) => this.setCalibration(c),
    unset: () => this.unsetCalibration(),
  };

  readonly rawAccess: RegisterAccess = {
    kind: 'registers',
    readRegisters: (address, count) => this.readRegisters(address, count),
  };

  /** Its thresholds always raise an alarm. */
  readonly alarmMode = null;
  readonly alarmFlash = null;
  readonly measurementCountdown: MeasurementCountdownFeature = {
    secondsToNext: (recording, intervalSeconds) => this.readSecondsToNextMeasurement(recording, intervalSeconds),
  };

  readonly triggers: TriggerFeature | null = null;
  readonly displayMinMax: DisplayMinMaxFeature | null = null;
  readonly erase: EraseFeature | null = null;
  readonly lowBattery: LowBatteryFeature | null = null;

  private async writePackedIndex(address: number, index: number) {
    const [next] = await this.modbus.readHoldingRegisters(address + 1, 1);
    await this.modbus.writeMultipleRegisters(address, C.encodePackedIndex(index, C.loByte(next)));
  }
}

/** A refusal (e.g. "stop recording first"): the link is fine, the request was not carried out. */
export class RefusedError extends Error {
  override name = 'RefusedError';
}

/**
 * Checks against the profile's limits. A temperature-only logger has no humidity limits in its
 * profile, yet its humidity bits are written when a value is given, so such a value is checked
 * against the line's humidity range, as before the profile. Also used by the fake device.
 */
export function validateThresholds(t: Thresholds, profile: DeviceProfile) {
  const check = (name: string, v: number, r: ValueRange) => {
    if (!inRange(r, v)) throw new RangeError(`${name} must be between ${r.min} and ${r.max}.`);
  };
  const temp = profile.thresholds.temperature;
  const hum = profile.thresholds.humidity ?? { min: ThresholdLimits.HumMin, max: ThresholdLimits.HumMax };
  check('Lower temperature', t.tempMin, temp);
  check('Upper temperature', t.tempMax, temp);
  if (t.tempMin > t.tempMax) throw new RangeError(`The lower temperature (${t.tempMin}) is above the upper (${t.tempMax}).`);
  if (t.humMin !== null) check('Lower humidity', t.humMin, hum);
  if (t.humMax !== null) check('Upper humidity', t.humMax, hum);
  if (t.humMin !== null && t.humMax !== null && t.humMin > t.humMax)
    throw new RangeError(`The lower humidity (${t.humMin}) is above the upper (${t.humMax}).`);
}

/**
 * Probe the device type and return the matching device, already connected. Like the vendor app,
 * a high byte of 0x02 (0x02xx) means temperature + humidity.
 */
export async function createLoggerDevice(modbus: ModbusClient): Promise<LoggerDevice> {
  const [deviceType] = await modbus.readHoldingRegisters(Reg.DeviceType, 1);
  const device = new LoggerDevice(modbus, deviceType >> 8 === 0x02);
  await device.connect();
  return device;
}
