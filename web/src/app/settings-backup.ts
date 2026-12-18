// The settings backup: every setting, decoded and (on a logger with register access) as raw
// configuration registers, for a JSON file (Device page), so there is a record before anything is
// changed. What a logger lacks (start mode, calibration, registers) is left out.

import { modeText } from '../format';
import { readLoggingConfig } from '../hal/settings';
import type { CommonLoggerDevice } from '../hal/device';
import type { RegisterAccess } from '../hal/features';
import { Reg } from '../hal/reg';
import { formatDate, formatIso, formatTimeSpan } from '../hal/time';

/** Raw register words as hex strings. */
async function rawBlock(r: RegisterAccess, start: number, count: number): Promise<string[]> {
  const words = await r.readRegisters(start, count);
  return words.map((w) => w.toString(16).toUpperCase().padStart(4, '0'));
}

export async function readSettingsBackup(d: CommonLoggerDevice) {
  const regs = d.rawAccess?.kind === 'registers' ? d.rawAccess : null;
  const registers = regs && { from0: await rawBlock(regs, 0, 29), from256: await rawBlock(regs, Reg.Name, 90) };
  const config = await readLoggingConfig(d);
  return {
    savedAt: new Date().toISOString(),
    info: {
      ...d.info,
      productionDate: d.info.productionDate && formatDate(d.info.productionDate),
      activationDate: d.info.activationDate && formatDate(d.info.activationDate),
    },
    clock: formatIso(await d.readClock()),
    profile: d.profile,
    logging: {
      ...(d.startMode && {
        startMode: modeText(config.startMode),
        scheduledStart: config.scheduledStart && formatIso(config.scheduledStart),
      }),
      ...(d.triggers && { triggers: await d.triggers.read() }),
      interval: formatTimeSpan(config.intervalSeconds),
      ...(d.memoryFull && { memoryFull: config.memoryFull === 1 ? 'Overwrite' : 'Stop' }),
      isLogging: config.isLogging,
    },
    thresholds: await d.readThresholds(),
    ...(d.alarmMode && { alarmModes: await d.alarmMode.read() }),
    ...(d.alarmFlash && { alarmFlash: await d.alarmFlash.read() }),
    ...(d.offsetCalibration && { calibration: await d.offsetCalibration.read() }),
    storedSamples: await d.readStoredSampleCount(),
    ...(registers && { registers }),
  };
}
