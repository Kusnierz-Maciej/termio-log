using TermioLog.Hal.Devices;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The mock acts on reg 0 for writes to the control registers 80–83, as the firmware does
/// (register-map.md, "Control registers"), so tests reach a start mode or a running recording
/// through the writes the HAL sends.
/// </summary>
public class MockTransportTests
{
    private static (ModbusClient modbus, MockTransport mock) NewMock(ushort reg0 = 0)
    {
        var mock = new MockTransport();
        mock[Reg.State] = reg0;
        return (new ModbusClient(mock), mock);
    }

    private static void Store(MockTransport mock, int count)
    {
        for (int i = 0; i < count; i++) mock.LogRecords.Add((0, 0));
        mock.SyncWriteIndexToRecords();
    }

    private static Task<int> WriteIndex(MockTransport mock)
        => new LoggerDevice(new ModbusClient(mock)).ReadStoredSampleCountAsync();

    [Fact]
    public void Start_mode_and_wrap_writes_set_the_low_byte_and_keep_the_arrows()
    {
        var (modbus, mock) = NewMock(0x0600);
        modbus.WriteSingleRegister(Reg.StartModeBit0, 0);
        modbus.WriteSingleRegister(Reg.StartModeBit1, 2);
        modbus.WriteSingleRegister(Reg.WrapAround, 1);
        Assert.Equal(0x060A, mock[Reg.State]);

        modbus.WriteSingleRegister(Reg.StartModeBit0, 1);
        modbus.WriteSingleRegister(Reg.StartModeBit1, 0);
        modbus.WriteSingleRegister(Reg.WrapAround, 0);
        Assert.Equal(0x0601, mock[Reg.State]);
    }

    [Fact]
    public async Task Start_from_computer_mode_clears_the_arrows_and_the_samples_stop_keeps_them()
    {
        var (modbus, mock) = NewMock(0x0609);   // from computer, overwrite, ↑ and ↓ latched
        Store(mock, 5);

        modbus.WriteSingleRegister(Reg.Logging, 1);
        Assert.Equal(0x000D, mock[Reg.State]);
        Assert.Empty(mock.LogRecords);
        Assert.Equal(0, await WriteIndex(mock));

        Store(mock, 3);
        modbus.WriteSingleRegister(Reg.Logging, 1);   // already running: nothing changes
        Assert.Equal(3, mock.LogRecords.Count);

        modbus.WriteSingleRegister(Reg.Logging, 0);
        Assert.Equal(0x0009, mock[Reg.State]);
        Assert.Equal(3, mock.LogRecords.Count);
    }

    [Fact]
    public void A_button_recording_ignores_the_stop_register_but_ends_on_a_start_mode_write()
    {
        // As a TERMIO 15 does (hardware-checks.md § 1, 2026-12-17).
        var (modbus, mock) = NewMock(0x0000);
        mock.PressButton();
        modbus.WriteSingleRegister(Reg.Logging, 0);
        Assert.Equal(0x0004, mock[Reg.State]);

        modbus.WriteSingleRegister(Reg.StartModeBit0, 0);   // the mode it already has
        Assert.Equal(0x0000, mock[Reg.State]);
    }

    [Fact]
    public void A_start_mode_write_ends_a_recording_started_from_the_computer()
    {
        var (modbus, mock) = NewMock(0x0001);
        modbus.WriteSingleRegister(Reg.Logging, 1);
        modbus.WriteSingleRegister(Reg.StartModeBit1, 0);
        Assert.Equal(0x0001, mock[Reg.State]);
    }

    [Theory]
    [InlineData((ushort)0x0600)]   // button
    [InlineData((ushort)0x0602)]   // scheduled
    public void Start_is_ignored_unless_in_from_computer_mode(ushort reg0)
    {
        var (modbus, mock) = NewMock(reg0);
        Store(mock, 5);
        modbus.WriteSingleRegister(Reg.Logging, 1);
        Assert.Equal(reg0, mock[Reg.State]);
        Assert.Equal(5, mock.LogRecords.Count);
    }

    // --- Recording: time moves only through AdvanceTo ---

    private static readonly DateTime T0 = new(2026, 12, 1, 8, 0, 0);
    private static readonly TimeSpan Minute = TimeSpan.FromMinutes(1);

    /// <summary>A temperature-only logger at <see cref="T0"/>, 1-minute interval, that measures the minute / 10 °C.</summary>
    private static async Task<(LoggerDevice device, MockTransport mock)> Recorder()
    {
        var mock = new MockTransport
        {
            Measure = t => ((ushort)(Codec.EncodeTempHum(t.Minute / 10m) << 1), 0),
        };
        var device = new LoggerDevice(new ModbusClient(mock));
        await device.SetClockAsync(T0);
        await device.SetIntervalAsync(Minute);
        return (device, mock);
    }

    private static async Task<List<Sample>> Download(LoggerDevice device)
    {
        var samples = new List<Sample>();
        await foreach (var s in device.DownloadAsync()) samples.Add(s);
        return samples;
    }

    [Fact]
    public async Task Records_a_sample_every_interval_from_the_start()
    {
        var (device, mock) = await Recorder();
        mock.Measure = null;                                   // the live reading
        mock.Load(Reg.LiveTempHum, (ushort)(Codec.EncodeTempHum(4.5m) << 1));
        await device.StartLoggingNowAsync();
        Assert.Equal(T0, Codec.DecodeDateTime([.. Enumerable.Range(Reg.StartTime, 4).Select(a => mock[a])]));   // start time = clock

        mock.AdvanceTo(T0 + Minute * 2 + TimeSpan.FromSeconds(30));
        mock.Load(Reg.LiveTempHum, (ushort)(Codec.EncodeTempHum(5.0m) << 1));
        mock.AdvanceTo(T0 + Minute * 3);

        var samples = await Download(device);
        Assert.Equal([T0, T0 + Minute, T0 + Minute * 2, T0 + Minute * 3], samples.Select(s => s.Timestamp));
        Assert.Equal([4.5f, 4.5f, 4.5f, 5.0f], samples.Select(s => s.Temperature));
        Assert.Equal(T0 + Minute * 3, await device.ReadClockAsync());
        Assert.True((await device.ReadLiveAsync()).IsLogging);
    }

    [Fact]
    public async Task Without_a_recording_time_passes_and_nothing_is_stored()
    {
        var (device, mock) = await Recorder();
        mock.AdvanceTo(T0 + Minute * 10);
        Assert.Empty(mock.LogRecords);
        Assert.Equal(T0 + Minute * 10, await device.ReadClockAsync());
    }

    [Fact]
    public async Task Scheduled_recording_starts_when_the_clock_passes_its_time()
    {
        var (device, mock) = await Recorder();
        Store(mock, 4);                                        // an old recording
        await device.SetStartAsync(StartMode.Scheduled, T0 + Minute * 5);

        mock.AdvanceTo(T0 + Minute * 4);
        Assert.False((await device.ReadLiveAsync()).IsLogging);
        Assert.Equal(4, mock.LogRecords.Count);

        mock.AdvanceTo(T0 + Minute * 7);
        Assert.True((await device.ReadLiveAsync()).IsLogging);
        var samples = await Download(device);
        Assert.Equal([T0 + Minute * 5, T0 + Minute * 6, T0 + Minute * 7], samples.Select(s => s.Timestamp));
        Assert.Equal([0.5f, 0.6f, 0.7f], samples.Select(s => s.Temperature));
        var r = Assert.Single(await device.ListRecordingsAsync());
        Assert.Equal((RecordingEvent.Clock, RecordingEvent.StillRecording), (r.StartedBy, r.StoppedBy));
    }

    [Fact]
    public async Task Stop_ends_a_recording_started_by_the_button_and_keeps_the_start_mode()
    {
        var (device, mock) = await Recorder();
        await device.SetStartAsync(StartMode.Button);
        mock.PressButton();
        mock.AdvanceTo(T0 + Minute * 2);
        await device.StopLoggingNowAsync();
        mock.AdvanceTo(T0 + Minute * 5);
        Assert.False((await device.ReadLiveAsync()).IsLogging);
        Assert.Equal(StartMode.Button, (await device.ReadLoggingConfigAsync()).StartMode);
        Assert.Equal(3, mock.LogRecords.Count);
    }

    [Fact]
    public async Task A_passed_scheduled_time_does_not_start_again_after_a_stop()
    {
        var (device, mock) = await Recorder();
        await device.SetStartAsync(StartMode.Scheduled, T0 + Minute);
        mock.AdvanceTo(T0 + Minute * 2);
        await device.StopLoggingNowAsync();
        mock.AdvanceTo(T0 + Minute * 5);
        Assert.False((await device.ReadLiveAsync()).IsLogging);
        Assert.Equal(2, mock.LogRecords.Count);
    }

    [Fact]
    public async Task Full_memory_stops_the_recording_when_wrap_is_off()
    {
        var (device, mock) = await Recorder();
        mock.Capacity = 5;
        await device.StartLoggingNowAsync();
        mock.AdvanceTo(T0 + Minute * 9);
        Assert.False((await device.ReadLiveAsync()).IsLogging);
        Assert.Equal([0f, 0.1f, 0.2f, 0.3f, 0.4f], (await Download(device)).Select(s => s.Temperature));
    }

    [Fact]
    public async Task Full_memory_starts_over_from_empty_when_wrap_is_on()
    {
        var (device, mock) = await Recorder();
        mock.Capacity = 5;
        await device.SetMemoryFullPolicyAsync(MemoryFullPolicy.Overwrite);
        await device.StartLoggingNowAsync();
        mock.AdvanceTo(T0 + Minute * 6);
        mock.AdvanceTo(T0 + Minute * 9);
        Assert.True((await device.ReadLiveAsync()).IsLogging);
        Assert.Equal(5, await device.ReadStoredSampleCountAsync());
        mock.AdvanceTo(T0 + Minute * 11); // as the TERMIO 15 (2026-12-19): sample 11 is number 1 again
        var samples = await Download(device);
        Assert.Equal([1.0f, 1.1f], samples.Select(s => s.Temperature));
        Assert.Equal([T0 + Minute * 10, T0 + Minute * 11], samples.Select(s => s.Timestamp));
    }

    [Fact]
    public async Task Wrap_over_several_memories_keeps_only_the_last_run()
    {
        var (device, mock) = await Recorder();
        mock.Capacity = 3;
        await device.SetMemoryFullPolicyAsync(MemoryFullPolicy.Overwrite);
        await device.StartLoggingNowAsync();
        mock.AdvanceTo(T0 + Minute * 1);
        mock.AdvanceTo(T0 + Minute * 9);
        var samples = await Download(device);
        Assert.Equal([0.9f], samples.Select(s => s.Temperature));
        Assert.Equal(T0 + Minute * 9, samples[0].Timestamp);
    }

    [Fact]
    public async Task The_button_starts_a_recording_only_in_button_mode()
    {
        var (device, mock) = await Recorder();
        await device.SetStartAsync(StartMode.FromComputer);
        mock.PressButton();
        Assert.False((await device.ReadLiveAsync()).IsLogging);

        await device.SetStartAsync(StartMode.Button);
        mock.AdvanceTo(T0 + Minute * 3);
        mock.PressButton();
        mock.AdvanceTo(T0 + Minute * 4);
        var samples = await Download(device);
        Assert.Equal([T0 + Minute * 3, T0 + Minute * 4], samples.Select(s => s.Timestamp));
        Assert.Equal(RecordingEvent.Button, Assert.Single(await device.ListRecordingsAsync()).StartedBy);
    }
}
