using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The XML-line device against the byte-level mock in live mode (its tree follows the changes and
/// commands), serving the synthetic files of testdata/xml-synthetic/. The real unit's files:
/// <see cref="XmlTermioplusTests"/>.
/// Mirrored in web/test/xml-device.test.ts.
/// </summary>
public class XmlLoggerDeviceTests
{
    private static readonly XmodemOptions Fast = new() { ReplyTimeout = TimeSpan.FromMilliseconds(5), CommandRetries = 1 };

    private static async Task<(XmlLoggerDevice Device, XmlMockTransport Mock)> Connected(Action<XmlMockTransport>? setup = null)
    {
        var mock = XmlMockTransport.WithSamples(live: true);
        setup?.Invoke(mock);
        var device = new XmlLoggerDevice(new XmodemCommandClient(mock, Fast));
        await device.ConnectAsync();
        mock.Commands.Clear();
        return (device, mock);
    }

    /// <summary>The synthetic tree with a humidity sensor (sensor1) beside sensor0.</summary>
    private static void AddHumidity(XmlMockTransport mock) => mock.Files['a'] = mock.Files['a']
        .Replace("<node name=\"sensor0\"><node name=\"value\">",
            "<node name=\"sensor1\"><node name=\"value\"><var name=\"aktual\" type=\"convertable\">55500</var>"
            + "<var name=\"min\" type=\"convertable\">40000</var><var name=\"max\" type=\"convertable\">61200</var></node></node>"
            + "<node name=\"sensor0\"><node name=\"value\">")
        .Replace("<node name=\"sensor0\"><node name=\"alarm\">",
            "<node name=\"sensor1\"><node name=\"alarm\"><var name=\"min\" type=\"convertable\"><prop name=\"min\">0</prop><prop name=\"max\">100000</prop>30000</var>"
            + "<var name=\"max\" type=\"convertable\"><prop name=\"min\">0</prop><prop name=\"max\">100000</prop>70000</var></node></node>"
            + "<node name=\"sensor0\"><node name=\"alarm\">");

    [Fact]
    public async Task Connect_reads_the_configuration_and_the_tree_and_builds_the_profile_from_them()
    {
        var mock = XmlMockTransport.WithSamples(live: true);
        var device = new XmlLoggerDevice(new XmodemCommandClient(mock, Fast));
        await device.ConnectAsync();

        Assert.Equal(['c', 'a'], mock.Commands);
        Assert.True(device.IsConnected);
        Assert.Equal("Fridge 2", device.Info.Name);
        Assert.Equal("000123456789", device.Info.SerialNumber);
        Assert.Equal("1.42", device.Info.HardwareRevision); // as the logger writes it
        Assert.False(device.Info.HasHumidity);

        var p = device.Profile;
        Assert.Equal(LoggerLine.Xml, p.Line);
        Assert.Equal(Channels.Temperature, p.Channels);
        Assert.Equal(0.01f, p.TemperatureResolution, 6);     // converter precision 2
        Assert.Equal(TimeSpan.FromSeconds(1), p.MinInterval); // logduration's min prop
        Assert.Equal(TimeSpan.FromDays(30), p.MaxInterval);   // no max prop: the default
        Assert.Equal(new ValueRange(-50f, 300f), p.TemperatureThresholds); // the alarm's min / max props
        Assert.Equal(32000, p.MaxSamples);                    // reccnt records of one sample
        Assert.Equal(BatteryKind.LowFlag, p.Battery);
        Assert.True(p.MultipleRecordings);
    }

    [Fact]
    public async Task Humidity_comes_from_sensor1_in_the_tree()
    {
        var (device, _) = await Connected(AddHumidity);
        Assert.True(device.Profile.HasHumidity);
        Assert.Equal(new ValueRange(0f, 100f), device.Profile.HumidityThresholds);
        var live = await device.ReadLiveAsync();
        Assert.Equal(55.5f, live.Humidity);
        Assert.Equal(new Thresholds(2f, 8f, 30f, 70f), await device.ReadThresholdsAsync());
        Assert.Equal(new MinMaxValues(2.31f, 11.08f, 40f, 61.2f), await device.DisplayMinMax!.ReadAsync());
    }

    [Fact]
    public async Task Live_values_come_from_the_changing_values()
    {
        var (device, mock) = await Connected();
        var live = await device.ReadLiveAsync();
        Assert.Equal(['d'], mock.Commands);
        Assert.Equal(4.375f, live.Temperature);
        Assert.Null(live.Humidity);
        Assert.False(live.IsLogging);
        Assert.Equal(Battery.FromLowFlag(false), live.Battery);
        Assert.Equal(AlarmState.None, live.Alarms);
        Assert.Equal(new DateTime(2026, 12, 17, 10, 15, 30), await device.ReadClockAsync());
        Assert.Equal(7, await device.ReadStoredSampleCountAsync());
    }

    [Fact]
    public async Task A_change_is_one_s_per_value_then_the_whole_tree_again()
    {
        var (device, mock) = await Connected();
        await device.SetNameAsync("Fridge 3");
        Assert.Equal(['s', 'a'], mock.Commands);
        Assert.Equal(
            "<tploggerdata><node name=\"config\"><node name=\"device\"><var name=\"name\" type=\"string\">Fridge 3</var></node></node></tploggerdata>",
            Assert.Single(mock.TreeChanges));
        Assert.Equal("Fridge 3", await device.ReadNameAsync());
        Assert.Equal("Fridge 3", device.Info.Name);

        await device.SetIntervalAsync(TimeSpan.FromMinutes(5));
        Assert.Equal(TimeSpan.FromMinutes(5), await device.ReadIntervalAsync());
    }

    [Fact]
    public async Task Values_outside_the_profile_are_refused_before_anything_is_sent()
    {
        var (device, mock) = await Connected();
        await Assert.ThrowsAsync<ArgumentException>(() => device.SetNameAsync(new string('x', device.Profile.NameMaxBytes + 1)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => device.SetIntervalAsync(TimeSpan.FromMilliseconds(500)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => device.SetThresholdsAsync(new Thresholds(-60f, 8f, null, null)));
        Assert.Empty(mock.Commands);
    }

    [Fact]
    public async Task The_clock_is_written_although_the_status_node_is_locked()
    {
        var (device, mock) = await Connected();
        var at = new DateTime(2026, 12, 18, 7, 0, 5);
        await device.SetClockAsync(at);
        Assert.Contains("<var name=\"time\" type=\"datetime\"><year>2026</year><month>12</month><day>18</day><hour>7</hour><min>0</min><sec>5</sec></var>",
            Assert.Single(mock.TreeChanges));
        Assert.Equal(at, await device.ReadClockAsync());
    }

    [Fact]
    public async Task Only_the_thresholds_that_differ_are_sent_and_never_while_recording()
    {
        var (device, mock) = await Connected();
        await device.SetThresholdsAsync(new Thresholds(2f, 9.5f, 40f, 60f)); // humidity ignored: no sensor1
        Assert.Contains("<var name=\"max\" type=\"convertable\">9500</var>", Assert.Single(mock.TreeChanges));
        Assert.Equal(new Thresholds(2f, 9.5f, null, null), await device.ReadThresholdsAsync());

        await device.StartLoggingNowAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => device.SetThresholdsAsync(new Thresholds(1f, 9.5f, null, null)));
        Assert.Single(mock.TreeChanges);
    }

    [Fact]
    public async Task Start_and_stop_send_R_and_S_and_a_stop_clears_the_power_on_trigger_first()
    {
        var (device, mock) = await Connected();
        await device.StartLoggingNowAsync();
        Assert.True((await device.ReadLiveAsync()).IsLogging);

        await device.Triggers!.SetAsync(new TriggerSetting(StartTriggers.PowerOn, StopTriggers.Button, null, null));
        mock.Commands.Clear();
        mock.TreeChanges.Clear();
        await device.StopLoggingNowAsync();
        Assert.Equal(['s', 'a', 'S', 'd'], mock.Commands);
        Assert.Contains("<var name=\"devon\" type=\"boolean\">f</var>", Assert.Single(mock.TreeChanges));
        Assert.False((await device.ReadLiveAsync()).IsLogging);

        await device.StopLoggingNowAsync(); // power-on already off: only S
        Assert.Single(mock.TreeChanges);
    }

    [Fact]
    public async Task The_data_file_gives_every_recording_and_its_samples()
    {
        var (device, mock) = await Connected();
        var reports = new List<DownloadProgress>();
        var samples = await device.DownloadAsync(new SyncProgress(reports.Add)).ToListAsync();
        Assert.Equal(7, samples.Count);
        Assert.Equal([1, 1, 1, 1, 2, 2, 2], samples.Select(s => s.Recording));
        Assert.Equal(new Sample(1, 1, new DateTime(2026, 12, 14, 8, 0, 0), 4.5f, null), samples[0]);
        Assert.Equal(new DownloadProgress(7, 7), reports[^1]);
        Assert.All(reports.SkipLast(1), r => Assert.True(r.Read < r.Total));

        var recordings = await device.ListRecordingsAsync();
        Assert.Equal(['f'], mock.Commands); // served from the download
        Assert.Equal([4, 3, 0], recordings.Select(r => r.SampleCount));
        Assert.All(recordings, r => Assert.False(r.TimesReconstructed));
        Assert.Equal(RecordingEvent.StillRecording, recordings[1].StoppedBy);

        await device.StartLoggingNowAsync();
        mock.Commands.Clear();
        await device.ListRecordingsAsync();
        Assert.Equal(['f'], mock.Commands); // a start makes the list stale
    }

    [Fact]
    public async Task Triggers_read_and_write_the_trigger_flags_and_times()
    {
        var (device, mock) = await Connected();
        var t = await device.Triggers!.ReadAsync();
        Assert.Equal(new TriggerSetting(StartTriggers.Button | StartTriggers.Clock, StopTriggers.Button,
            new DateTime(2026, 12, 24, 8, 0, 0), new DateTime(2026, 12, 24, 17, 30, 0)), t);

        await Assert.ThrowsAsync<ArgumentException>(() => device.Triggers.SetAsync(new TriggerSetting(StartTriggers.None, StopTriggers.Clock, null, null)));
        Assert.Empty(mock.Commands);

        var next = new TriggerSetting(StartTriggers.Clock, StopTriggers.Clock, new DateTime(2026, 12, 25, 6, 0, 0), t.StopTime);
        await device.Triggers.SetAsync(next);
        Assert.Equal(4, mock.TreeChanges.Count); // start time, start button off, stop button off, stop clock on; the rest unchanged
        Assert.Contains("start_time", mock.TreeChanges[0]);                // the time before its trigger
        Assert.Equal(next, await device.Triggers.ReadAsync());
    }

    [Fact]
    public async Task Alarms_and_the_low_battery_flag_are_cleared_with_a_confirmed_command()
    {
        var (device, mock) = await Connected(m => m.Files['a'] = m.Files['a'].Replace(
            "<var name=\"lobatt_detected\" type=\"boolean\">f</var>", "<var name=\"lobatt_detected\" type=\"boolean\">t</var>"));
        Assert.True(await device.LowBattery!.ReadAsync());
        await device.LowBattery.ClearAsync();
        await device.ResetAlarmsAsync();
        Assert.Equal(['B', 'A'], mock.Confirmed);
        Assert.False(await device.LowBattery.ReadAsync());
    }

    [Theory]
    [InlineData("1.42", 'e')]
    [InlineData("2.0", 'e')]
    [InlineData("1.41", 'D')]
    public async Task Erase_picks_the_command_by_firmware_as_LogSoft_and_leaves_no_recordings(string firmware, char command)
    {
        var (device, mock) = await Connected(m =>
        {
            m.Files['a'] = m.Files['a'].Replace(">1.42</var>", $">{firmware}</var>");
            m.Recordings = [new XmlRecording(1, Channels.Temperature, new DateTime(2026, 12, 1), TimeSpan.FromMinutes(1), "BTN", "BTN", new List<int> { 4000, 4100 })];
            m.Files['f'] = DataFile.Xml(m.Recordings);
            m.Capacity = 32000;
        });
        Assert.Single(await device.ListRecordingsAsync());
        await device.Erase!.EraseAsync();
        Assert.Equal([command], mock.Erased);
        Assert.Empty(await device.ListRecordingsAsync());
        Assert.Equal(0, await device.ReadStoredSampleCountAsync());
    }

    [Fact]
    public async Task Erase_is_refused_while_recording()
    {
        var (device, mock) = await Connected();
        await device.StartLoggingNowAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => device.Erase!.EraseAsync());
        Assert.Empty(mock.Erased);
    }

    [Fact]
    public async Task Features_follow_what_the_line_can_do()
    {
        var (device, _) = await Connected();
        Assert.Null(device.StartMode);
        Assert.NotNull(device.MemoryFull); // config/logger/logmode
        Assert.NotNull(device.AlarmMode);
        Assert.Null(device.PartialDownload);
        Assert.Null(device.OffsetCalibration);
        Assert.NotNull(device.Erase); // as LogSoft, checked on a TERMIOPLUS
        Assert.NotNull(device.Triggers);
        Assert.NotNull(device.DisplayMinMax);
        Assert.NotNull(device.LowBattery);
        var tree = await Assert.IsAssignableFrom<ITreeAccess>(device.RawAccess).ReadTreeAsync();
        Assert.Equal("Fridge 2", tree.String("config/device/name"));
        var estimate = device.CaptureEstimate!.Estimate(new LoggingConfig(StartMode.FromComputer, null, TimeSpan.FromMinutes(1), MemoryFullPolicy.Stop, false), 7);
        Assert.Equal(31993, estimate.RemainingSamples);
    }

    [Fact]
    public async Task The_factory_opens_the_transport_and_connects_the_XML_device()
    {
        var mock = XmlMockTransport.WithSamples(live: true);
        var device = await LoggerDeviceFactory.CreateXmlAsync(mock, Fast);
        Assert.True(mock.IsOpen);
        Assert.IsType<XmlLoggerDevice>(device);
        Assert.True(device.IsConnected);
        Assert.Equal(['c', 'a'], mock.Commands);
    }

    [Fact]
    public async Task Reads_before_connect_say_so()
    {
        var device = new XmlLoggerDevice(new XmodemCommandClient(new XmlMockTransport(), Fast));
        Assert.Equal(LoggerLine.Xml, device.Profile.Line);
        await Assert.ThrowsAsync<InvalidOperationException>(() => device.ReadNameAsync());
    }

    private sealed class SyncProgress(Action<DownloadProgress> report) : IProgress<DownloadProgress>
    {
        public void Report(DownloadProgress value) => report(value);
    }
}
