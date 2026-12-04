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

    [Theory]
    [InlineData((ushort)0x2019, 2019)]
    [InlineData((ushort)0x0313, 313)]
    [InlineData((ushort)0x0009, 9)]
    public void Bcd_decodes_each_nibble_as_a_decimal_digit(ushort bcd, int expected)
        => Assert.Equal(expected, Codec.BcdToInt(bcd));

    [Fact]
    public void Production_date_matches_vendor_layout()
    {
        // Real unit (serial ...1903) decodes to 2019-03-13:
        // year = BCD(r25.Lo:r26.Hi) = 0x2019, month = BCD r26.Lo = 0x03, day = BCD r27.Hi = 0x13.
        Assert.Equal(new DateTime(2019, 3, 13), Codec.DecodeProductionDate(0xAA20, 0x1903, 0x13BB));
    }

    [Fact]
    public void Activation_date_adds_2000_to_two_digit_year()
    {
        // year = BCD(r283.Lo + 0x2000) = 0x2019, month = BCD r284.Hi, day = BCD r284.Lo.
        Assert.Equal(new DateTime(2019, 3, 13), Codec.DecodeActivationDate(0xCC19, 0x0313));
    }

    [Theory]
    [InlineData((ushort)0x0000, (ushort)0x0000, (ushort)0x0000)] // blank memory
    [InlineData((ushort)0xFFFF, (ushort)0xFFFF, (ushort)0xFFFF)] // erased flash
    [InlineData((ushort)0x0020, (ushort)0x1913, (ushort)0x0100)] // month 13
    public void Invalid_production_date_is_null_not_an_exception(ushort r25, ushort r26, ushort r27)
        => Assert.Null(Codec.DecodeProductionDate(r25, r26, r27));

    [Fact]
    public void Invalid_activation_date_is_null()
        => Assert.Null(Codec.DecodeActivationDate(0x0000, 0x0000));
}
