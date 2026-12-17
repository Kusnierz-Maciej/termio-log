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

    // Vendor numbering (FormStartRegistration): 0 = button, 1 = from computer, 2 = scheduled.
    [Theory]
    [InlineData(StartMode.Button, 0, 0)]
    [InlineData(StartMode.FromComputer, 1, 0)]
    [InlineData(StartMode.Scheduled, 0, 2)]
    public async Task StartMode_sets_vendor_register_bits(StartMode mode, int bit0, int bit1)
    {
        var (device, mock) = NewDevice();
        await device.SetStartAsync(mode);
        Assert.Equal(bit0, mock[Registers.Reg.StartModeBit0]);
        Assert.Equal(bit1, mock[Registers.Reg.StartModeBit1]);
    }

    [Theory]
    [InlineData((ushort)0x0600, StartMode.Button)]        // real unit after a Button-mode write
    [InlineData((ushort)0x0601, StartMode.FromComputer)]
    [InlineData((ushort)0x0602, StartMode.Scheduled)]     // real unit as found (start 2025-08-31)
    public async Task StartMode_decodes_vendor_values_from_reg0(ushort reg0, StartMode expected)
    {
        var (device, mock) = NewDevice();
        mock[Registers.Reg.State] = reg0;
        mock.Load(Registers.Reg.StartTime, 0x07E9, 0x081F, 0x0900, 0x0000);   // real unit: 2025-08-31 09:00:00
        Assert.Equal(expected, (await device.ReadLoggingConfigAsync()).StartMode);
    }

    [Fact]
    public async Task Start_now_switches_to_FromComputer()
    {
        var (device, mock) = NewDevice();
        mock[Registers.Reg.State] = 0x0600;   // Button mode: the device would ignore reg 82

        await device.StartLoggingNowAsync();

        Assert.Equal(1, mock[Registers.Reg.StartModeBit0]);
        Assert.Equal(0, mock[Registers.Reg.StartModeBit1]);
        Assert.Equal(1, mock[Registers.Reg.Logging]);
    }

    [Fact]
    public async Task Start_writes_register_82_and_stop_writes_the_start_mode_back()
    {
        var (device, mock) = NewDevice();
        await device.StartLoggingNowAsync();
        Assert.Equal(1, mock[Registers.Reg.Logging]);
        mock[Registers.Reg.StartModeBit0] = 0xFFFF;   // to see the stop write them
        mock[Registers.Reg.StartModeBit1] = 0xFFFF;
        await device.StopLoggingNowAsync();
        // Reg 82 = 0 stops only in From computer mode; a start-mode write ends any recording.
        Assert.Equal(1, mock[Registers.Reg.Logging]);
        Assert.Equal((1, 0), (mock[Registers.Reg.StartModeBit0], mock[Registers.Reg.StartModeBit1]));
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
