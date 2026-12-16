using TermioLog.Hal.Model;

namespace TermioLog.Hal.Registers;

/// <summary>
/// Byte/word packing helpers and the device's value encodings, mirrored from the reference
/// app (Gl.cs, CParTempHumBase.cs). All device words are big-endian.
/// </summary>
public static class Codec
{
    public static ushort MakeWord(byte high, byte low) => (ushort)((high << 8) | low);
    public static uint MakeLong(ushort high, ushort low) => ((uint)high << 16) | low;

    public static byte HiByte(this ushort v) => (byte)(v >> 8);
    public static byte LoByte(this ushort v) => (byte)(v & 0xFF);
    public static ushort HiWord(this uint v) => (ushort)(v >> 16);
    public static ushort LoWord(this uint v) => (ushort)(v & 0xFFFF);

    /// <summary>Packed BCD (up to 4 digits) to its decimal value, e.g. 0x2023 → 2023 (vendor <c>Gl.BCDToWord</c>).</summary>
    public static int BcdToInt(ushort bcd)
        => (bcd & 0xF) + ((bcd >> 4) & 0xF) * 10 + ((bcd >> 8) & 0xF) * 100 + ((bcd >> 12) & 0xF) * 1000;

    /// <summary>
    /// Production date from regs 25–27 (vendor <c>CParProductionDate</c>): year = BCD of
    /// <c>MakeWord(r25.Lo, r26.Hi)</c>, month = BCD r26.Lo, day = BCD r27.Hi.
    /// Returns null when the bytes don't form a valid date (e.g. unprogrammed 0x0000/0xFFFF).
    /// </summary>
    public static DateTime? DecodeProductionDate(ushort r25, ushort r26, ushort r27)
        => TryDate(BcdToInt(MakeWord(r25.LoByte(), r26.HiByte())), BcdToInt(r26.LoByte()), BcdToInt(r27.HiByte()));

    /// <summary>
    /// Activation date from regs 283–284 (vendor <c>CParActivationDate</c>): year = BCD of
    /// <c>r283.Lo + 0x2000</c> (two-digit year in the 2000s), month = BCD r284.Hi, day = BCD r284.Lo.
    /// Returns null when the bytes don't form a valid date.
    /// </summary>
    public static DateTime? DecodeActivationDate(ushort r283, ushort r284)
        => TryDate(BcdToInt((ushort)(r283.LoByte() + 0x2000)), BcdToInt(r284.HiByte()), BcdToInt(r284.LoByte()));

    private static DateTime? TryDate(int year, int month, int day)
        => year is >= 1 and <= 9999 && month is >= 1 and <= 12 && day >= 1 && day <= DateTime.DaysInMonth(year, month)
            ? new DateTime(year, month, day)
            : null;

    /// <summary>Calibration correction limits, as enforced by the vendor app's edit dialog.</summary>
    public const float CorrectionMin = -10f, CorrectionMax = 10f;

    /// <summary>Low byte of an erased / never-programmed correction register.</summary>
    public const byte CorrectionNotSet = 0xFF;

    /// <summary>
    /// Calibration correction from reg 300/301 (vendor <c>CParCorrectionTemp/Hum</c>): a signed
    /// offset in tenths stored in the low byte with a +128 bias, i.e. <c>(Lo − 128) / 10</c>.
    /// The high byte is not part of the value. A low byte of 0xFF (erased memory, as on the real
    /// unit) means "not set" and returns null — the vendor app would show it as +12.7, which is
    /// also outside the range it lets you enter.
    /// </summary>
    public static float? DecodeCorrection(ushort raw)
        => raw.LoByte() == CorrectionNotSet ? null : (raw.LoByte() - 128) / 10f;

    /// <summary>Mark a correction register "not set" (low byte 0xFF), keeping the high byte.</summary>
    public static ushort EncodeCorrectionNotSet(ushort current) => MakeWord(current.HiByte(), CorrectionNotSet);

    /// <summary>
    /// Encode a correction into the register, keeping <paramref name="current"/>'s high byte as
    /// the vendor app does. Rounds to the nearest tenth (the vendor truncates a float, which can
    /// land one tenth low, e.g. −0.7 → −0.8).
    /// </summary>
    public static ushort EncodeCorrection(ushort current, float value)
    {
        if (float.IsNaN(value) || value < CorrectionMin || value > CorrectionMax)
            throw new ArgumentOutOfRangeException(nameof(value), value,
                $"Correction must be between {CorrectionMin} and {CorrectionMax}.");
        byte lo = (byte)Math.Round((decimal)value * 10m + 128m, MidpointRounding.AwayFromZero);
        return MakeWord(current.HiByte(), lo);
    }

    /// <summary>
    /// Battery level in percent from reg 23. The percentage sits in the high byte
    /// (verified on hardware: raw 0x6400 = 100 %, matching the device display).
    /// </summary>
    public static int DecodeBatteryPercent(ushort raw) => raw.HiByte();

    /// <summary>
    /// The latched alarm arrows from reg 0's high byte: temperature ↑ bit 10, ↓ bit 9; humidity
    /// ↑ bit 12, ↓ bit 11 (verified on hardware, docs/register-map.md).
    /// </summary>
    public static AlarmState DecodeAlarmState(ushort state) => new(
        TempAboveMax: (state & Reg.StateAboveMax) != 0,
        TempBelowMin: (state & Reg.StateBelowMin) != 0,
        HumAboveMax: (state & Reg.StateHumAboveMax) != 0,
        HumBelowMin: (state & Reg.StateHumBelowMin) != 0);

    /// <summary>Recording is running: reg 0 bit 2.</summary>
    public static bool DecodeIsLogging(ushort state) => (state & Reg.StateLogging) != 0;

    /// <summary>
    /// Decode the logger's packed BCD-ish temperature/humidity value: nibbles are
    /// 0.1 / 1 / 10 / (top-2-bits × 100), with a sign bit. Range ≈ ±399.9, one decimal.
    /// </summary>
    public static float DecodeTempHum(int raw)
    {
        int d0 = raw & 0xF;
        int d1 = (raw >> 4) & 0xF;
        int d2 = (raw >> 8) & 0xF;
        int rest = raw >> 12;
        int hundreds = rest & 3;
        int negative = (rest >> 2) & 1;
        float value = (float)(d0 / 10.0 + d1 + d2 * 10.0 + hundreds * 100.0);
        return negative != 0 ? -value : value;
    }

    /// <summary>Device date-time (4 words: year, month/day, hour/minute, second/0).</summary>
    public static DateTime DecodeDateTime(ushort[] w) => new(
        year: w[0], month: w[1].HiByte(), day: w[1].LoByte(),
        hour: w[2].HiByte(), minute: w[2].LoByte(), second: w[3].HiByte());

    /// <summary>Inverse of <see cref="DecodeDateTime"/>.</summary>
    public static ushort[] EncodeDateTime(DateTime dt) =>
    [
        (ushort)dt.Year,
        MakeWord((byte)dt.Month, (byte)dt.Day),
        MakeWord((byte)dt.Hour, (byte)dt.Minute),
        MakeWord((byte)dt.Second, 0),
    ];

    /// <summary>Interval from regs 9–10: seconds = u32 &gt;&gt; 8.</summary>
    public static TimeSpan DecodeInterval(ushort[] w) => TimeSpan.FromSeconds(MakeLong(w[0], w[1]) >> 8);

    /// <summary>
    /// A temperature + humidity double word (live reading, thresholds, stored samples):
    /// temperature from word 0 shifted right by one, humidity from bits 4..16 of the pair.
    /// </summary>
    public static (float Temp, float Hum) DecodeTempHumPair(ushort w0, ushort w1)
    {
        float temp = DecodeTempHum(w0 >> 1);
        uint combined = MakeLong(w0, w1);
        float hum = DecodeTempHum((int)((combined >> 4) & 0x1FFF));
        return (temp, hum);
    }

    /// <summary>Inverse of <see cref="DecodeTempHumPair"/>.</summary>
    public static ushort[] EncodeTempHumPair(float temp, float hum)
    {
        ushort t = EncodeTempHum((decimal)temp);
        uint h = EncodeTempHum((decimal)Math.Abs(hum));
        uint packed = (uint)(t << 17) | ((h & 0x1FFF) << 4);
        return [packed.HiWord(), packed.LoWord()];
    }

    /// <summary>Inverse of <see cref="DecodeTempHum"/> — pack a value into the 16-bit field.</summary>
    public static ushort EncodeTempHum(decimal value)
    {
        bool negative = value < 0m;
        int scaled = (int)(Math.Abs(value) * 10m);   // tenths
        byte d0 = (byte)(scaled % 10); scaled /= 10;
        byte d1 = (byte)(scaled % 10); scaled /= 10;
        byte d2 = (byte)(scaled % 10); scaled /= 10;
        byte hundreds = (byte)(scaled % 10);
        int packed = 0;
        if (negative) packed = (packed | 1) << 2;
        packed = (packed | (hundreds & 3)) << 4;
        packed = (packed | d2) << 4;
        packed = (packed | d1) << 4;
        packed |= d0;
        return (ushort)packed;
    }
}
