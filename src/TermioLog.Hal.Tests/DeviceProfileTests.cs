using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The Modbus device builds its <see cref="DeviceProfile"/> at connect from reg 17 and the line's
/// limits (docs/hal-split.md, "Profile and features"); the limits it enforces come from there.
/// </summary>
public class DeviceProfileTests
{
    private static async Task<ILoggerDevice> Connect(ushort deviceType)
    {
        var mock = new MockTransport();
        mock.Load(Reg.DeviceType, deviceType);
        return await LoggerDeviceFactory.CreateAsync(mock);
    }

    [Fact]
    public async Task Temperature_only_logger()
    {
        var p = (await Connect(0x0310)).Profile;

        Assert.Equal(LoggerLine.Modbus, p.Line);
        Assert.Equal(Channels.Temperature, p.Channels);
        Assert.False(p.HasHumidity);
        Assert.Equal(0.1f, p.TemperatureResolution);
        Assert.Null(p.HumidityResolution);
        Assert.Equal(new ValueRange(-100f, 300f), p.TemperatureThresholds);
        Assert.Null(p.HumidityThresholds);
        Assert.Equal(TimeSpan.FromSeconds(1), p.MinInterval);
        Assert.Equal(TimeSpan.FromSeconds(0xFFFFFF), p.MaxInterval);
        Assert.Equal(44, p.NameMaxBytes);
        Assert.Equal(BatteryKind.Percent, p.Battery);
        Assert.Equal(TimeSpan.FromSeconds(30), p.LiveRefresh);
        Assert.Equal(32000, p.MaxSamples);
        Assert.False(p.MultipleRecordings);
    }

    [Fact]
    public async Task Humidity_logger()
    {
        var p = (await Connect(0x0210)).Profile;

        Assert.Equal(Channels.Temperature | Channels.Humidity, p.Channels);
        Assert.True(p.HasHumidity);
        Assert.Equal(0.1f, p.HumidityResolution);
        Assert.Equal(new ValueRange(0f, 100f), p.HumidityThresholds);
        Assert.Equal(16000, p.MaxSamples);
    }

    [Fact]
    public async Task Unknown_type_gets_the_default_capacity()
        => Assert.Equal(DeviceCapacity.DefaultMaxSamples, (await Connect(0xBEEF)).Profile.MaxSamples);

    [Fact]
    public async Task Capture_estimate_uses_the_profile_capacity()
    {
        var device = await Connect(0x0210);
        var config = new LoggingConfig(StartMode.Button, null, TimeSpan.FromMinutes(1), MemoryFullPolicy.Stop, false);
        Assert.Equal(device.Profile.MaxSamples, device.CaptureEstimate!.Estimate(config, 0).MaxSamples);
    }

    [Theory]
    [InlineData(-100f, true)]
    [InlineData(300f, true)]
    [InlineData(-100.1f, false)]
    [InlineData(float.NaN, false)]
    public void Value_range_is_inclusive(float value, bool inside)
        => Assert.Equal(inside, new ValueRange(-100f, 300f).Contains(value));
}
