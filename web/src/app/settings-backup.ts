// The settings backup: every setting, decoded and as raw configuration registers, for a JSON file
// (Device page), so there is a record before anything is changed.

import { modeText } from '../format';
import type { LoggerDevice } from '../hal/logger-device';
import { Reg } from '../hal/reg';
import { formatDate, formatIso, formatTimeSpan } from '../hal/time';

/** Raw register words as hex strings. */
async function rawBlock(d: LoggerDevice, start: number, count: number): Promise<string[]> {
  const words = await d.readRegisters(start, count);
  return words.map((w) => w.toString(16).toUpperCase().padStart(4, '0'));
}

export async function readSettingsBackup(d: LoggerDevice) {
  const raw = await rawBlock(d, 0, 29);
  const block2 = await rawBlock(d, Reg.Name, 90);
  const config = await d.readLoggingConfig();
  return {
    savedAt: new Date().toISOString(),
    info: {
      ...d.info,
      productionDate: d.info.productionDate && formatDate(d.info.productionDate),
      activationDate: d.info.activationDate && formatDate(d.info.activationDate),
    },
    clock: formatIso(await d.readClock()),
    logging: {
      startMode: modeText(config.startMode),
      scheduledStart: config.scheduledStart && formatIso(config.scheduledStart),
      interval: formatTimeSpan(config.intervalSeconds),
      memoryFull: config.memoryFull === 1 ? 'Overwrite' : 'Stop',
      isLogging: config.isLogging,
    },
    thresholds: await d.readThresholds(),
    calibration: await d.readCalibration(),
    storedSamples: await d.readStoredSampleCount(),
    registers: { from0: raw, from256: block2 },
  };
}
