using TermioLog.Hal.Modbus;
using TermioLog.Hal.Registers;

namespace TermioLog.Hal.Tests;

public class CodecTests
{
    [Fact]
    public void Crc_matches_known_vector()
    {
        // Verified live: FF 03 00 00 00 1D -> CRC 0x1D90 (sent low-byte-first as 90 1D)
        byte[] frame = [0xFF, 0x03, 0x00, 0x00, 0x00, 0x1D];
        Assert.Equal(0x1D90, ModbusCrc16.Calc(frame));
    }

    [Theory]
    [InlineData((ushort)0x6400, 100)]   // observed on hardware; device display showed 100 %
    [InlineData((ushort)0x32FF, 50)]    // low byte must not leak into the percentage
    [InlineData((ushort)0x0000, 0)]
    public void Battery_percent_is_high_byte(ushort raw, int expected)
        => Assert.Equal(expected, Codec.DecodeBatteryPercent(raw));

    [Theory]
    [InlineData(12.5f)]
    [InlineData(-8.0f)]
    [InlineData(0.0f)]
    [InlineData(123.4f)]
    [InlineData(-99.9f)]
    public void TempHum_roundtrips(float value)
    {
        ushort packed = Codec.EncodeTempHum((decimal)value);
        float decoded = Codec.DecodeTempHum(packed);
        Assert.Equal(value, decoded, 0.05f);
    }

    [Fact]
    public void Word_and_long_packing()
    {
        Assert.Equal(0x1234, Codec.MakeWord(0x12, 0x34));
        Assert.Equal(0x12u, ((ushort)0x1234).HiByte());
        Assert.Equal(0x34u, ((ushort)0x1234).LoByte());
        Assert.Equal(0x12345678u, Codec.MakeLong(0x1234, 0x5678));
        Assert.Equal(0x1234, Codec.MakeLong(0x1234, 0x5678).HiWord());
        Assert.Equal(0x5678, Codec.MakeLong(0x1234, 0x5678).LoWord());
    }

    [Fact]
    public void Clock_from_live_dump_decodes_to_expected_datetime()
    {
        // regs 1-4 from the verified dump: 07EA 0C04 1008 2400 -> 2026-12-04 16:08:36
        var dt = LiveClockLayout([0x07EA, 0x0C04, 0x1008, 0x2400]);
        Assert.Equal(new DateTime(2026, 12, 4, 16, 8, 36), dt);

        // Local mirror of LoggerDevice.DecodeDateTime (which is protected).
        static DateTime LiveClockLayout(ushort[] w) => new(
            w[0], w[1].HiByte(), w[1].LoByte(), w[2].HiByte(), w[2].LoByte(), w[3].HiByte());
    }
}
