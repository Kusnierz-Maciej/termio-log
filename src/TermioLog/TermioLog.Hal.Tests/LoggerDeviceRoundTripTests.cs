using TermioLog.Hal.Devices;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

public class LoggerDeviceRoundTripTests
{
    private static (LoggerDevice device, MockTransport mock) NewDevice()
    {
        var mock = new MockTransport();
        var device = new LoggerDevice(new ModbusClient(mock));
        return (device, mock);
    }

    [Fact]
    public async Task Clock_write_then_read_roundtrips()
    {
        var (device, _) = NewDevice();
        var when = new DateTime(2026, 12, 4, 16, 8, 36);
        await device.SetClockAsync(when);
        Assert.Equal(when, await device.ReadClockAsync());
    }

    [Fact]
    public async Task Name_write_then_read_roundtrips()
    {
        var (device, _) = NewDevice();
        await device.SetNameAsync("Freezer A");
        Assert.Equal("Freezer A", await device.ReadNameAsync());
    }

    [Fact]
    public async Task Interval_write_then_read_roundtrips()
    {
        var (device, _) = NewDevice();
        await device.SetIntervalAsync(TimeSpan.FromMinutes(5));
        var config = await device.ReadLoggingConfigAsync();
        Assert.Equal(TimeSpan.FromMinutes(5), config.Interval);
    }

    [Fact]
    public async Task StartMode_button_sets_expected_registers()
    {
        var (device, mock) = NewDevice();
        await device.SetStartAsync(StartMode.Button);
        Assert.Equal(0, mock[Registers.Reg.StartModeBit0]); // 2 & 1 == 0
        Assert.Equal(2, mock[Registers.Reg.StartModeBit1]); // 2 & 2 == 2
    }

    [Fact]
    public async Task Logging_start_stop_writes_register_82()
    {
        var (device, mock) = NewDevice();
        await device.StartLoggingNowAsync();
        Assert.Equal(1, mock[Registers.Reg.Logging]);
        await device.StopLoggingNowAsync();
        Assert.Equal(0, mock[Registers.Reg.Logging]);
    }

    [Fact]
    public void Capacity_estimate_uses_model_constant_and_interval()
    {
        var (device, _) = NewDevice();
        var config = new LoggingConfig(
            StartMode.Scheduled,
            new DateTime(2026, 1, 1, 0, 0, 0),
            TimeSpan.FromMinutes(1),
            MemoryFullPolicy.Stop,
            IsLogging: false);

        var est = device.EstimateCapture(config, storedSamples: 100);

        Assert.Equal(DeviceCapacity.DefaultMaxSamples, est.MaxSamples); // 32000 for unknown type
        Assert.Equal(TimeSpan.FromMinutes(32000), est.FullDuration);
        Assert.Equal(new DateTime(2026, 1, 1) + TimeSpan.FromMinutes(32000), est.EstimatedEnd);
        Assert.Equal(31900, est.RemainingSamples);
        Assert.False(est.IsContinuous);
    }

    [Fact]
    public void Capacity_estimate_is_continuous_when_overwriting()
    {
        var (device, _) = NewDevice();
        var config = new LoggingConfig(
            StartMode.Scheduled, new DateTime(2026, 1, 1), TimeSpan.FromMinutes(1),
            MemoryFullPolicy.Overwrite, IsLogging: true);

        var est = device.EstimateCapture(config, storedSamples: 0);

        Assert.True(est.IsContinuous);
        Assert.Null(est.EstimatedEnd);
    }
}
