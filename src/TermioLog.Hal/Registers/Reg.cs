namespace TermioLog.Hal.Registers;

/// <summary>
/// Single source of truth for Modbus holding-register addresses (word addresses).
/// Derived from the reference app's CPar*/CWrite* classes. See docs/register-map.md.
/// </summary>
public static class Reg
{
    // --- Config block 1 (read 29 regs from 0) ---
    public const ushort State = 0;            // low byte: bit0-1 start mode, bit2 logging, bit3 wrap
    public const ushort Clock = 1;            // regs 1-4: year, mon/day, hr/min, sec
    public const ushort StartTime = 5;        // regs 5-8: same layout as Clock
    public const ushort Interval = 9;         // regs 9-10: seconds = u32 >> 8
    public const ushort WriteIndex = 11;      // regs 11-12: stored sample count
    public const ushort ReadIndex = 13;       // regs 13-14: download pointer
    public const ushort LiveTempHum = 15;     // regs 15-16: packed temp + humidity
    public const ushort DeviceType = 17;      // reg 17
    public const ushort LowerThreshold = 18;  // regs 18-19: temp+hum packed
    public const ushort UpperThreshold = 20;  // regs 20-21: temp+hum packed
    public const ushort Firmware = 22;        // reg 22
    public const ushort BatteryStatus = 23;   // reg 23 (also log counter base)
    public const ushort ProductionDate = 25;  // reg 25 (BCD)
    public const ushort Activation = 28;      // reg 28: 0x55AA = NOT activated

    // --- Config block 2 (read 90 regs from 256) ---
    public const ushort Name = 256;           // regs 256-277: 22 words UTF-8
    public const ushort SerialNumber = 280;   // regs 280-282
    public const ushort ActivationDate = 283; // regs 283+ (BCD)
    public const ushort TempCorrection = 300; // reg 300
    public const ushort HumCorrection = 301;  // reg 301

    // --- Control registers (write single, function 6) ---
    public const ushort StartModeBit0 = 80;   // mode & 1
    public const ushort StartModeBit1 = 81;   // mode & 2
    public const ushort Logging = 82;         // 1 = start now, 0 = stop now
    public const ushort WrapAround = 83;      // 1 = start over from empty, 0 = stop when full

    // --- Log data stream ---
    public const ushort LogStream = 144;      // read to stream stored records

    // Magic value at Activation register meaning "not activated".
    public const ushort NotActivatedMagic = 0x55AA;

    // Latched alarm flags in reg 0's high byte (the ↑/↓ arrows on the display). Verified on
    // hardware: set when a reading crosses a threshold, also while not recording; cleared when a
    // new recording starts or by an alarm reset. Humidity models have their own pair (TERMIOPLUS,
    // 2026-12-09). Not read by the vendor app.
    public const ushort StateLogging = 0x0004;      // bit 2: recording
    public const ushort StateAboveMax = 0x0400;     // bit 10: ↑ temperature went above the upper threshold
    public const ushort StateBelowMin = 0x0200;     // bit 9:  ↓ temperature went below the lower threshold
    public const ushort StateHumAboveMax = 0x1000;  // bit 12: ↑ humidity went above the upper threshold
    public const ushort StateHumBelowMin = 0x0800;  // bit 11: ↓ humidity went below the lower threshold
}
