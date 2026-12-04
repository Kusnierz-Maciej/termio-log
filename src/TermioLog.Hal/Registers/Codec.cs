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
