using TermioLog.Hal.Devices;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The Modbus device's optional features (docs/hal-split.md, "Optional features"): the Modbus
/// ones are there and do what the device's own methods do; the XML-line ones are null.
/// </summary>
public class FeatureTests
{
    private static readonly DateTime Start = new(2026, 11, 20, 8, 0, 0);
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    private static async Task<(ILoggerDevice device, MockTransport mock)> Connect(ushort deviceType = 0x0310)
    {
        var mock = new MockTransport();
        mock.Load(Reg.DeviceType, deviceType);
        return (await LoggerDeviceFactory.CreateAsync(mock), mock);
    }

    [Theory]
    [InlineData((ushort)0x0310)]
    [InlineData((ushort)0x0210)]
    public async Task Modbus_logger_has_the_Modbus_features_and_not_the_XML_ones(ushort deviceType)
    {
        var (d, _) = await Connect(deviceType);

        Assert.NotNull(d.StartMode);
        Assert.NotNull(d.MemoryFull);
        Assert.NotNull(d.PartialDownload);
        Assert.NotNull(d.CaptureEstimate);
        Assert.NotNull(d.OffsetCalibration);
        Assert.IsAssignableFrom<IRegisterAccess>(d.RawAccess);

        Assert.Null(d.Triggers);
        Assert.Null(d.DisplayMinMax);
        Assert.Null(d.Erase);
        Assert.Null(d.LowBattery);
    }

    [Fact]
    public async Task Start_mode_writes_the_vendor_bits_and_reads_them_back()
    {
        var (d, mock) = await Connect();
        var when = new DateTime(2027, 1, 1, 8, 0, 0);

        await d.StartMode!.SetAsync(StartMode.Scheduled, when);

        Assert.Equal((0, 2), (mock[Reg.StartModeBit0], mock[Reg.StartModeBit1]));
        mock.Load(Reg.State, (ushort)StartMode.Scheduled);   // the mock does not derive reg 0 from regs 80/81
        Assert.Equal(new StartSetting(StartMode.Scheduled, when), await d.StartMode.ReadAsync());
    }

    [Fact]
    public async Task Start_mode_has_no_time_unless_scheduled()
    {
        var (d, mock) = await Connect();
        mock.Load(Reg.State, (ushort)StartMode.Button);
        Assert.Equal(new StartSetting(StartMode.Button, null), await d.StartMode!.ReadAsync());
    }

    [Fact]
    public async Task Memory_full_writes_reg_83_and_reads_reg_0_bit_3()
    {
        var (d, mock) = await Connect();

        await d.MemoryFull!.SetAsync(MemoryFullPolicy.Overwrite);
        Assert.Equal(1, mock[Reg.WrapAround]);

        mock.Load(Reg.State, 0x0008);
        Assert.Equal(MemoryFullPolicy.Overwrite, await d.MemoryFull.ReadAsync());
        mock.Load(Reg.State, 0x0000);
        Assert.Equal(MemoryFullPolicy.Stop, await d.MemoryFull.ReadAsync());
    }

    [Fact]
    public async Task Capture_estimate_is_the_device_estimate()
    {
        var (d, _) = await Connect(0x0210);
        var config = new LoggingConfig(StartMode.Scheduled, Start, Interval, MemoryFullPolicy.Stop, false);
        Assert.Equal(d.EstimateCapture(config, 100), d.CaptureEstimate!.Estimate(config, 100));
    }

    [Fact]
    public async Task Offset_calibration_round_trips_and_unsets()
    {
        var (d, mock) = await Connect(0x0210);
        mock.Load(Reg.TempCorrection, 0xFFFF, 0xFFFF);
        var cal = d.OffsetCalibration!;

        await cal.SetAsync(new Calibration(1.5f, -0.5f));
        var read = await cal.ReadAsync();
        Assert.Equal((1.5f, -0.5f), (read.TempOffset!.Value, read.HumOffset!.Value));

        await cal.UnsetAsync();
        read = await cal.ReadAsync();
        Assert.Equal((null, null), (read.TempOffset, read.HumOffset));
    }

    [Fact]
    public async Task Raw_access_reads_holding_registers()
    {
        var (d, mock) = await Connect();
        mock.Load(300, 0x1234, 0xABCD);
        var regs = (IRegisterAccess)d.RawAccess!;
        Assert.Equal(new ushort[] { 0x1234, 0xABCD }, await regs.ReadRegistersAsync(300, 2));
    }

    // ---- partial download ----

    /// <summary>A mock with <paramref name="count"/> records whose temperature is i/10 °C.</summary>
    private static async Task<(LoggerDevice device, MockTransport mock)> WithRecords(int count)
    {
        var mock = new MockTransport();
        var device = new LoggerDevice(new ModbusClient(mock));
        await device.SetStartAsync(StartMode.Scheduled, Start);
        await device.SetIntervalAsync(Interval);
        for (int i = 0; i < count; i++)
            mock.LogRecords.Add(((ushort)(Codec.EncodeTempHum(i / 10m) << 1), 0));
        mock.SyncWriteIndexToRecords();
        return (device, mock);
    }

    private static async Task<List<Sample>> Collect(IAsyncEnumerable<Sample> samples)
    {
        var list = new List<Sample>();
        await foreach (var s in samples) list.Add(s);
        return list;
    }

    [Fact]
    public async Task Download_plan_gives_the_stored_count_start_and_interval()
    {
        var (d, _) = await WithRecords(150);
        Assert.Equal(new DownloadPlan(150, Start, Interval), await d.PartialDownload!.ReadPlanAsync());
    }

    [Fact]
    public async Task Partial_download_keeps_the_full_download_indexes_and_times()
    {
        var (d, _) = await WithRecords(150);
        var progress = new List<DownloadProgress>();

        var samples = await Collect(d.PartialDownload!.DownloadAsync(
            new SampleRange(70, 140), new SyncProgress<DownloadProgress>(progress.Add)));

        Assert.Equal(Enumerable.Range(70, 71), samples.Select(s => s.Index));
        Assert.All(samples, s =>
        {
            Assert.Equal(1, s.Recording);
            Assert.Equal(Start + Interval * (s.Index - 1), s.Timestamp);
            Assert.Equal((s.Index - 1) / 10f, s.Temperature, 3);
        });
        Assert.Equal(new DownloadProgress(71, 71), progress[^1]);
    }

    [Fact]
    public async Task Partial_download_is_clamped_to_what_is_stored()
    {
        var (d, _) = await WithRecords(20);
        var samples = await Collect(d.PartialDownload!.DownloadAsync(new SampleRange(0, 999)));
        Assert.Equal(Enumerable.Range(1, 20), samples.Select(s => s.Index));
    }

    [Fact]
    public async Task Partial_download_resumes_inside_the_range_after_a_lost_batch()
    {
        var (d, mock) = await WithRecords(200);
        mock.DropNextStreamReplies = 1;
        var samples = await Collect(d.PartialDownload!.DownloadAsync(new SampleRange(50, 180)));
        Assert.Equal(Enumerable.Range(50, 131), samples.Select(s => s.Index));
    }

    /// <summary>Reports on the caller's thread, unlike <see cref="Progress{T}"/>.</summary>
    private sealed class SyncProgress<T>(Action<T> report) : IProgress<T>
    {
        public void Report(T value) => report(value);
    }
}
