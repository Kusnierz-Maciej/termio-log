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

    /// <summary>
    /// Battery level in percent from reg 23. The percentage sits in the high byte
    /// (verified on hardware: raw 0x6400 = 100 %, matching the device display).
    /// </summary>
    public static int DecodeBatteryPercent(ushort raw) => raw.HiByte();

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
