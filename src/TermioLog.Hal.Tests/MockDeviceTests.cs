using TermioLog.Application.Devices;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>The CLI's simulated loggers (<c>--mock</c>, <c>--mock-humidity</c>, <c>--mock-xml</c>).</summary>
public class MockDeviceTests
{
    [Fact]
    public async Task Humidity_mock_is_a_temperature_and_humidity_logger()
    {
        await using var device = await DeviceConnection.OpenAsync(DeviceSource.MockHumidity, "Logger", default);
        Assert.True(device.Info.HasHumidity);
        Assert.Equal(DeviceConnection.MockHumidityDeviceType, device.Info.DeviceType);
        Assert.Equal(55f, (await device.ReadLiveAsync()).Humidity);
        var t = await device.ReadThresholdsAsync();
        Assert.Equal((0f, 10f, 30f, 70f), (t.TempMin, t.TempMax, t.HumMin!.Value, t.HumMax!.Value));
        await foreach (var s in device.DownloadAsync())
            Assert.InRange(s.Humidity!.Value, 50f, 60f);
        // Humidity models hold 16000 samples (TERMIOPLUS datasheet).
        Assert.Equal(16000, device.CaptureEstimate!.Estimate(await device.ReadLoggingConfigAsync(), 40).MaxSamples);
    }

    [Fact]
    public async Task Plain_mock_has_no_humidity()
    {
        await using var device = await DeviceConnection.OpenAsync(DeviceSource.Mock, "Logger", default);
        Assert.False(device.Info.HasHumidity);
        Assert.Null((await device.ReadLiveAsync()).Humidity);
        await foreach (var s in device.DownloadAsync())
            Assert.Null(s.Humidity);
    }

    [Fact]
    public async Task Xml_mock_is_the_real_XML_device_on_the_XML_mock_seeded_as_the_web_demo()
    {
        await using var device = await DeviceConnection.OpenAsync(DeviceSource.MockXml, "Logger", default);
        Assert.IsType<XmlLoggerDevice>(device);
        Assert.Equal(LoggerLine.Xml, device.Profile.Line);
        Assert.True(device.Profile.MultipleRecordings);
        Assert.NotNull(device.Triggers);
        Assert.NotNull(device.LowBattery);
        Assert.NotNull(device.DisplayMinMax);
        Assert.Null(device.Erase);   // not on the XML device until checked on hardware
        Assert.Null(device.StartMode);
        Assert.Null(device.MemoryFull);
        Assert.Null(device.OffsetCalibration);
        Assert.Equal("MOCK XML", await device.ReadNameAsync());
        Assert.Equal([1440, 48], (await device.ListRecordingsAsync()).Select(r => r.SampleCount));
        Assert.True((await device.ReadLiveAsync()).Battery.Low);
        Assert.Equal(11.08f, (await device.DisplayMinMax!.ReadAsync()).TempMax);
        Assert.IsType<XmlMockTransport>(DeviceConnection.CreateTransport(DeviceSource.MockXml));
    }
}
