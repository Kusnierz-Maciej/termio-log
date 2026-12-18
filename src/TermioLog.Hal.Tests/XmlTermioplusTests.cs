using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The XML device on the files of a real TERMIOPLUS (testdata/xml-termioplus-1301126), served by the
/// byte-level mock. Mirrored in web/test/xml-termioplus.test.ts.
/// </summary>
public class XmlTermioplusTests
{
    private static readonly XmodemOptions Fast = new() { ReplyTimeout = TimeSpan.FromMilliseconds(5), CommandRetries = 1 };

    private static string File(string name) =>
        System.IO.File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "xml-termioplus-1301126", name));

    private static async Task<(XmlLoggerDevice Device, XmlMockTransport Mock)> Connected(Func<string, string>? tree = null)
    {
        var mock = new XmlMockTransport { Live = true, ErrorsText = File("errors.xml") };
        mock.Files['c'] = File("conf.xml");
        mock.Files['a'] = tree is null ? File("tree.xml") : tree(File("tree.xml"));
        mock.Files['f'] = File("files.xml");
        var device = new XmlLoggerDevice(new XmodemCommandClient(mock, Fast));
        await device.ConnectAsync();
        mock.Commands.Clear();
        return (device, mock);
    }

    [Fact]
    public async Task The_identity_and_the_profile_come_from_the_tree()
    {
        var (device, _) = await Connected();
        Assert.Equal(("TPlogA1", "1.4.2", "1301126"), (device.Info.Model, device.Info.HardwareRevision, device.Info.SerialNumber));
        Assert.Equal(1 << 8 | 42, device.Info.FirmwareVersion);
        var p = device.Profile;
        Assert.True(p.HasHumidity);
        Assert.Equal(TimeSpan.FromSeconds(15), p.IntervalStep);
        Assert.Equal(TimeSpan.FromSeconds(15), p.MinInterval); // it would take 0
        Assert.Equal(TimeSpan.FromSeconds(15), p.LiveRefresh);
        Assert.Equal(31, p.NameMaxBytes);
        Assert.Equal(new ValueRange(-40, 125), p.TemperatureThresholds);
        Assert.Equal(new ValueRange(0, 100), p.HumidityThresholds);
        Assert.Equal(126, p.SamplesPerRecord);  // recsize 252 values, two per sample
        Assert.Equal(127 * 126, p.MaxSamples);  // the manual's 16,000
    }

    [Fact]
    public async Task An_empty_memory_is_0_samples_and_a_used_record_counts_in_full()
    {
        var (device, mock) = await Connected();
        Assert.Equal(0, await device.ReadStoredSampleCountAsync()); // reccnt is 127 all the same
        mock.SetValues([("status/logger/free_records", 125)]);
        Assert.Equal(252, await device.ReadStoredSampleCountAsync());
        Assert.Equal("up to 252 samples", device.Profile.StoredText(252));
        Assert.Equal("0 samples", device.Profile.StoredText(0));
    }

    [Fact]
    public async Task The_recordings_have_their_own_times_and_both_channels()
    {
        var (device, _) = await Connected();
        var samples = await device.DownloadAsync().ToListAsync();
        Assert.Equal(new Sample(1, 1, new DateTime(2026, 12, 18, 14, 43, 0), 23.25f, 51.766f), samples[0]);
        Assert.Equal(new Sample(2, 1, new DateTime(2026, 12, 18, 14, 43, 45), 23.221f, 52.562f), samples[3]);
        var recordings = await device.ListRecordingsAsync();
        Assert.Equal([3, 1], recordings.Select(r => r.SampleCount));
        Assert.All(recordings, r => Assert.Equal((RecordingEvent.Computer, RecordingEvent.Computer), (r.StartedBy, r.StoppedBy)));
    }

    [Fact]
    public async Task The_changing_values_leave_the_rest_of_the_tree()
    {
        var tree = InfoTree.Parse(File("tree.xml"));
        var now = tree.With(InfoTree.Parse(File("changes.xml")));
        Assert.Equal(new DateTime(2012, 2, 2, 19, 31, 21), now.Time(XmlProfile.Paths.Clock));
        Assert.Equal(tree.Vars.Count, now.Vars.Count);
        Assert.Equal("Circular", now.Enum(XmlProfile.Paths.LogMode)?.Name);
        await Task.CompletedTask;
    }

    [Fact]
    public async Task The_latched_alarms_are_read_per_channel()
    {
        var (device, mock) = await Connected();
        Assert.Equal(AlarmState.None, (await device.ReadLiveAsync()).Alarms);
        mock.SetValues([("status/sensor0/alarm/max", true), ("status/sensor1/alarm/min", true)]);
        Assert.Equal(new AlarmState(TempAboveMax: true, TempBelowMin: false, HumAboveMax: false, HumBelowMin: true), (await device.ReadLiveAsync()).Alarms);
    }

    [Fact]
    public async Task Memory_full_and_alarm_mode_are_written_and_read_back()
    {
        var (device, mock) = await Connected();
        Assert.Equal(MemoryFullPolicy.Overwrite, await device.MemoryFull!.ReadAsync());
        await device.MemoryFull.SetAsync(MemoryFullPolicy.Stop);
        Assert.Equal(MemoryFullPolicy.Stop, await device.MemoryFull.ReadAsync());

        Assert.Equal(new AlarmModes(AlarmMode.Off, AlarmMode.Off), await device.AlarmMode!.ReadAsync());
        mock.TreeChanges.Clear();
        await device.AlarmMode.SetAsync(new AlarmModes(AlarmMode.Always, null)); // humidity kept
        Assert.Single(mock.TreeChanges);
        Assert.Equal(new AlarmModes(AlarmMode.Always, AlarmMode.Off), await device.AlarmMode.ReadAsync());

        await device.StartLoggingNowAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => device.AlarmMode.SetAsync(new AlarmModes(AlarmMode.Off, null)));
    }

    [Fact]
    public async Task The_alarm_flash_is_written_and_read_back()
    {
        var (device, mock) = await Connected();
        Assert.False(await device.AlarmFlash!.ReadAsync()); // as delivered
        mock.TreeChanges.Clear();
        await device.AlarmFlash.SetAsync(true);
        Assert.Single(mock.TreeChanges);
        Assert.True(await device.AlarmFlash.ReadAsync());
        await device.AlarmFlash.SetAsync(false);
        Assert.False(await device.AlarmFlash.ReadAsync());
    }

    [Fact]
    public async Task An_interval_off_the_step_is_refused_before_anything_is_sent()
    {
        var (device, mock) = await Connected();
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => device.SetIntervalAsync(TimeSpan.FromSeconds(20)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => device.SetIntervalAsync(TimeSpan.Zero));
        Assert.Empty(mock.Commands);
        await device.SetIntervalAsync(TimeSpan.FromSeconds(45));
        Assert.Equal(TimeSpan.FromSeconds(45), await device.ReadIntervalAsync());
    }

    [Fact]
    public async Task A_lock_from_a_recording_ends_with_it()
    {
        const string free = "<var name=\"logduration\" type=\"timeduration\"><prop name=\"locked\">f</prop>";
        string locked = free.Replace(">f<", ">t<");
        var (device, mock) = await Connected(t => t.Replace(free, locked));
        mock.SetValues([("status/logger/state", 2)]);
        var e = await Assert.ThrowsAsync<InvalidOperationException>(() => device.SetIntervalAsync(TimeSpan.FromSeconds(30)));
        Assert.Contains("running", e.Message);
        Assert.Empty(mock.TreeChanges);

        mock.Files['a'] = mock.Files['a'].Replace(locked, free); // stopped, e.g. with the button
        await device.SetIntervalAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(TimeSpan.FromSeconds(30), await device.ReadIntervalAsync());
    }

    [Fact]
    public async Task Firmware_1_4_2_erases_with_e()
    {
        var (device, mock) = await Connected();
        await device.Erase!.EraseAsync();
        Assert.Equal(['e'], mock.Erased);
    }

    [Fact]
    public async Task A_cancelled_read_is_done_again()
    {
        var (device, mock) = await Connected();
        mock.CancelTransfers = 2;
        Assert.Equal(22.997f, (await device.ReadLiveAsync()).Temperature);
        Assert.Equal(['d', 'd', 'd'], mock.Commands);
        mock.CancelTransfers = 100;
        await Assert.ThrowsAsync<XmlTransferCancelledException>(() => device.ReadLiveAsync());
    }

    [Fact]
    public async Task A_rejected_change_says_why_and_a_transfer_error_is_sent_again()
    {
        var (device, mock) = await Connected();
        mock.RejectChange = true;
        var e = await Assert.ThrowsAsync<XmlProtocolException>(() => device.SetNameAsync("x"));
        Assert.Contains("xml ERR_VARLOCKED", e.Message);
        Assert.Empty(mock.TreeChanges);

        mock.RejectChange = true;
        mock.ErrorsText = "<errors><module name=\"xmodem\" type=\"enum\"><err>ERR_TIME</err></module></errors>";
        await device.SetNameAsync("Fridge");
        Assert.Equal("Fridge", await device.ReadNameAsync());
    }
}
