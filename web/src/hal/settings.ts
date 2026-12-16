// The recording settings as one summary (LoggingConfig) for the pages, from the common interface
// and the optional features only: the interval (readInterval), the recording state (the live
// reading), the start mode and memory-full setting where the logger has them. A logger without a
// start mode reports From computer and no start time; without a memory-full setting, Stop.
// Mirrors LoggerDeviceExtensions.ReadLoggingConfigAsync in C#.

import type { CommonLoggerDevice } from './device';
import { LoggerDevice } from './logger-device';
import { type LoggingConfig, MemoryFullPolicy, StartMode } from './models';

export async function readLoggingConfig(d: CommonLoggerDevice): Promise<LoggingConfig> {
  // The Modbus device reads all of it in one go (regs 0, 5–10): the pages poll this every second.
  if (d instanceof LoggerDevice) return d.readLoggingConfig();
  const intervalSeconds = await d.readInterval();
  const { isLogging } = await d.readLive();
  const start = d.startMode ? await d.startMode.read() : null;
  const memoryFull = d.memoryFull ? await d.memoryFull.read() : MemoryFullPolicy.Stop;
  return {
    startMode: start?.mode ?? StartMode.FromComputer,
    scheduledStart: start?.scheduledStart ?? null,
    intervalSeconds,
    memoryFull,
    isLogging,
  };
}
