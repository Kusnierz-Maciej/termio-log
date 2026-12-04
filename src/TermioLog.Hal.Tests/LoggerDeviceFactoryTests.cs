using TermioLog.Hal.Devices;
using TermioLog.Hal.Devices.Variants;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>
/// Pins the vendor app's device-type rule (GM.ReadConfig_1_Ok): reg 17 formatted as "X4"
/// starting with "02" (high byte 0x02) means a humidity-capable model.
/// </summary>
public class LoggerDeviceFactoryTests
{
    private static ILoggerDevice SelectFor(ushort type)
        => LoggerDeviceFactory.Select(type, new ModbusClient(new MockTransport()));

    [Theory]
    [InlineData((ushort)0x0200)]
    [InlineData((ushort)0x0201)]
    [InlineData((ushort)0x02FF)]
    public void High_byte_0x02_selects_temp_hum_variant(ushort type)
        => Assert.IsType<LoggerDeviceTempHum>(SelectFor(type));

    [Theory]
    [InlineData((ushort)0x0000)]
    [InlineData((ushort)0x0002)] // low byte 0x02 is NOT humidity ("0002" doesn't start with "02")
    [InlineData((ushort)0x0100)]
    [InlineData((ushort)0x0300)]
    [InlineData((ushort)0x2002)]
    public void Other_types_select_temp_only_base(ushort type)
        => Assert.IsType<LoggerDevice>(SelectFor(type));
}
