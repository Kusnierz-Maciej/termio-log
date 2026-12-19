// Modbus holding-register addresses (word addresses). Mirrors TermioLog.Hal/Registers/Reg.cs;
// see docs/register-map.md.

export const Reg = {
  // Config block 1 (read 29 regs from 0)
  State: 0, // low byte: bit0-1 start mode, bit2 logging, bit3 wrap
  Clock: 1, // regs 1-4: year, mon/day, hr/min, sec
  StartTime: 5, // regs 5-8: same layout as Clock
  Interval: 9, // regs 9-10: seconds = u32 >> 8
  WriteIndex: 11, // regs 11-12: stored sample count
  ReadIndex: 13, // regs 13-14: download pointer
  LiveTempHum: 15, // regs 15-16: packed temp + humidity
  DeviceType: 17,
  LowerThreshold: 18, // regs 18-19
  UpperThreshold: 20, // regs 20-21
  Firmware: 22,
  BatteryStatus: 23,
  ProductionDate: 25, // regs 25-27 (BCD)
  Activation: 28, // 0x55AA = NOT activated
  // Beyond block 1, not used by the vendor app (docs/register-map.md, verified 2026-12-05):
  SampleCountdown: 35, // 2 words, seconds << 8 like the interval: to the next saved sample, while recording
  MeasureCountdown: 37, // high byte: seconds to the next measurement (every 30 s; 15 s while recording at over 30 s)

  // Config block 2 (read 90 regs from 256)
  Name: 256, // regs 256-277: 22 words UTF-8
  SerialNumber: 280, // regs 280-282
  ActivationDate: 283, // regs 283-284 (BCD)
  TempCorrection: 300,
  HumCorrection: 301,

  // Control registers (function 6)
  StartModeBit0: 80,
  StartModeBit1: 81,
  Logging: 82, // 1 = start now, 0 = stop now
  WrapAround: 83, // 1 = start over from empty, 0 = stop when full

  // Log data stream
  LogStream: 144,

  NotActivatedMagic: 0x55aa,

  // Reg 0 bits
  StateLogging: 0x0004, // bit 2: recording
  StateAboveMax: 0x0400, // bit 10: temperature ↑ latched
  StateBelowMin: 0x0200, // bit 9: temperature ↓ latched
  StateHumAboveMax: 0x1000, // bit 12: humidity ↑ latched (humidity models, verified 2026-12-09)
  StateHumBelowMin: 0x0800, // bit 11: humidity ↓ latched
} as const;
