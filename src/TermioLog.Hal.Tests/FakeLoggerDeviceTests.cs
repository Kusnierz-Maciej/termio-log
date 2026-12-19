using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The device-level fake (docs/hal-split.md, decision 6) in both shapes: the profile and features
/// it shows, and the recording rules it keeps itself (Modbus-like as the Modbus mock, XML-like as
/// docs/xml-protocol.md describes).
/// </summary>
public class FakeLoggerDeviceTests
{
    private static readonly DateTime T0 = new(2026, 1, 1, 8, 0, 0);
    private static readonly TimeSpan Minute = TimeSpan.FromMinutes(1);

    private static async Task<FakeLoggerDevice> Connect(FakeShape shape, bool hasHumidity = false)
    {
        var d = new FakeLoggerDevice(shape, hasHumidity);
        await d.ConnectAsync();
        return d;
    }

    private static async Task<List<Sample>> Download(ILoggerDevice d)
    {
        var list = new List<Sample>();
        await foreach (var s in d.DownloadAsync()) list.Add(s);
        return list;
    }

    // ---- shapes ----

    [Fact]
    public async Task Modbus_like_shape_has_the_Modbus_profile_and_features()
    {
        ILoggerDevice d = await Connect(FakeShape.ModbusLike, hasHumidity: true);

        Assert.Equal(ModbusProfile.For(0x0210, true), d.Profile);
        Assert.NotNull(d.StartMode);
        Assert.NotNull(d.MemoryFull);
        Assert.NotNull(d.PartialDownload);
        Assert.NotNull(d.CaptureEstimate);
        Assert.NotNull(d.OffsetCalibration);
        Assert.Null(d.Triggers);
        Assert.Null(d.DisplayMinMax);
        Assert.Null(d.Erase);
        Assert.Null(d.LowBattery);
        Assert.Null(d.RawAccess);
        Assert.Equal(BatteryKind.Percent, (await d.ReadLiveAsync()).Battery.Kind);
    }

    [Fact]
    public async Task Xml_like_shape_has_an_XML_profile_and_features()
    {
        ILoggerDevice d = await Connect(FakeShape.XmlLike);

        Assert.Equal(LoggerLine.Xml, d.Profile.Line);
        Assert.Equal(BatteryKind.LowFlag, d.Profile.Battery);
        Assert.True(d.Profile.MultipleRecordings);
        Assert.False(d.Profile.HasHumidity);
        Assert.NotNull(d.Triggers);
        Assert.NotNull(d.DisplayMinMax);
        Assert.NotNull(d.Erase);
        Assert.NotNull(d.LowBattery);
        Assert.NotNull(d.CaptureEstimate);
        Assert.Null(d.StartMode);
        Assert.Null(d.MemoryFull);
        Assert.Null(d.PartialDownload);
        Assert.Null(d.OffsetCalibration);
        Assert.Null(d.RawAccess);
        Assert.Equal(Battery.FromLowFlag(false), (await d.ReadLiveAsync()).Battery);
    }

    [Fact]
    public async Task A_given_profile_replaces_the_shape_default()
    {
        var profile = FakeLoggerDevice.XmlLikeProfile(true) with { NameMaxBytes = 8, MaxSamples = 5 };
        var d = new FakeLoggerDevice(FakeShape.XmlLike, hasHumidity: true, profile);
        Assert.Same(profile, d.Profile);
        await Assert.ThrowsAsync<ArgumentException>(() => d.SetNameAsync("123456789"));
    }

    [Fact]
    public async Task Info_is_a_default_before_connect()
    {
        var d = new FakeLoggerDevice(FakeShape.ModbusLike);
        Assert.Equal(default, d.Info);
        await d.ConnectAsync();
        Assert.Equal("0310", d.Info.Model);
        Assert.Equal("FAKE", d.Info.Name);
    }

    [Fact]
    public async Task Settings_round_trip_and_are_checked_against_the_profile()
    {
        var d = await Connect(FakeShape.XmlLike, hasHumidity: true);

        await d.SetNameAsync("Fridge");
        await d.SetIntervalAsync(TimeSpan.FromSeconds(30));
        await d.SetThresholdsAsync(new Thresholds(2, 8, null, 60));
        await d.SetClockAsync(T0);

        Assert.Equal("Fridge", await d.ReadNameAsync());
        Assert.Equal(TimeSpan.FromSeconds(30), (await d.ReadLoggingConfigAsync()).Interval);
        Assert.Equal(new Thresholds(2, 8, 30, 60), await d.ReadThresholdsAsync());   // null humidity kept
        Assert.Equal(T0, await d.ReadClockAsync());

        await Assert.ThrowsAsync<ArgumentException>(() => d.SetNameAsync(new string('x', 33)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => d.SetIntervalAsync(TimeSpan.FromDays(31)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => d.SetThresholdsAsync(new Thresholds(-200, 8, null, null)));
    }

    [Fact]
    public async Task Temperature_only_logger_reads_no_humidity()
    {
        var d = await Connect(FakeShape.ModbusLike);
        d.Humidity = 40;
        var live = await d.ReadLiveAsync();
        Assert.Null(live.Humidity);
        Assert.Equal((null, null), ((await d.ReadThresholdsAsync()).HumMin, (await d.ReadThresholdsAsync()).HumMax));
    }

    [Fact]
    public async Task Modbus_only_members_are_refused_on_the_XML_like_shape()
    {
        var d = await Connect(FakeShape.XmlLike);
        await Assert.ThrowsAsync<NotSupportedException>(() => d.SetStartAsync(StartMode.Button));
        await Assert.ThrowsAsync<NotSupportedException>(() => d.SetMemoryFullPolicyAsync(MemoryFullPolicy.Overwrite));
        await Assert.ThrowsAsync<NotSupportedException>(() => d.ReadCalibrationAsync());
    }

    // ---- Modbus-like recording rules (as the Modbus mock) ----

    [Fact]
    public async Task Modbus_like_start_now_switches_the_mode_and_records_from_the_clock()
    {
        var d = await Connect(FakeShape.ModbusLike);
        await d.SetClockAsync(T0);
        d.Measure = t => ((float)(t - T0).TotalMinutes, null);

        await d.StartLoggingNowAsync();
        d.AdvanceTo(T0.AddMinutes(2.5));

        var config = await d.ReadLoggingConfigAsync();
        Assert.Equal((StartMode.FromComputer, true), (config.StartMode, config.IsLogging));
        var rec = Assert.Single(await d.ListRecordingsAsync());
        Assert.Equal(new Recording(1, T0, Minute, Channels.Temperature, RecordingEvent.Computer,
            RecordingEvent.StillRecording, 3, TimesReconstructed: true), rec);
        Assert.Equal([0f, 1f, 2f], (await Download(d)).Select(s => s.Temperature));
        Assert.True((await d.ReadLiveAsync()).IsLogging);
    }

    [Fact]
    public async Task Modbus_like_new_recording_empties_the_memory_and_clears_the_arrows()
    {
        var d = await Connect(FakeShape.ModbusLike);
        d.AddRecording(T0, Minute, [(1, null), (2, null)]);
        d.Alarms = new AlarmState(true, false, false, false);

        await d.StartLoggingNowAsync();

        Assert.Equal(AlarmState.None, (await d.ReadLiveAsync()).Alarms);
        Assert.Equal(1, await d.ReadStoredSampleCountAsync());   // sample 1 at the start
    }

    [Fact]
    public async Task Modbus_like_scheduled_start_waits_for_the_clock()
    {
        var d = await Connect(FakeShape.ModbusLike);
        await d.SetClockAsync(T0);
        await d.StartMode!.SetAsync(StartMode.Scheduled, T0.AddMinutes(10));

        d.AdvanceTo(T0.AddMinutes(9));
        Assert.Empty(await d.ListRecordingsAsync());

        d.AdvanceTo(T0.AddMinutes(12));
        var rec = Assert.Single(await d.ListRecordingsAsync());
        Assert.Equal((T0.AddMinutes(10), RecordingEvent.Clock, 3), (rec.Start, rec.StartedBy, rec.SampleCount));
        Assert.Equal(new StartSetting(StartMode.Scheduled, T0.AddMinutes(10)), await d.StartMode.ReadAsync());
    }

    [Fact]
    public async Task Modbus_like_button_starts_only_in_button_mode()
    {
        var d = await Connect(FakeShape.ModbusLike);
        await d.StartMode!.SetAsync(StartMode.FromComputer);
        d.PressButton();
        Assert.False((await d.ReadLiveAsync()).IsLogging);

        await d.StartMode.SetAsync(StartMode.Button);
        d.PressButton();
        Assert.True((await d.ReadLiveAsync()).IsLogging);
        d.PressButton();   // no stop by the button
        Assert.True((await d.ReadLiveAsync()).IsLogging);
    }

    [Fact]
    public async Task Modbus_like_stop_keeps_the_samples_and_the_times_follow_the_current_settings()
    {
        var d = await Connect(FakeShape.ModbusLike);
        await d.SetClockAsync(T0);
        await d.StartLoggingNowAsync();
        d.AdvanceTo(T0.AddMinutes(4));
        await d.StopLoggingNowAsync();
        d.AdvanceTo(T0.AddMinutes(10));

        await d.SetIntervalAsync(TimeSpan.FromMinutes(2));   // the logger keeps no copy
        var rec = Assert.Single(await d.ListRecordingsAsync());
        Assert.Equal((5, RecordingEvent.Unknown, TimeSpan.FromMinutes(2)), (rec.SampleCount, rec.StoppedBy, rec.Interval));
        Assert.Equal(T0.AddMinutes(8), (await Download(d))[^1].Timestamp);
    }

    [Theory]
    [InlineData(MemoryFullPolicy.Stop, false, new[] { 0f, 1f, 2f })]
    [InlineData(MemoryFullPolicy.Overwrite, true, new[] { 9f })]
    public async Task Modbus_like_memory_full_stops_or_starts_over(MemoryFullPolicy policy, bool stillLogging, float[] kept)
    {
        var d = new FakeLoggerDevice(FakeShape.ModbusLike, profile: ModbusProfile.For(0x0310, false) with { MaxSamples = 3 });
        await d.ConnectAsync();
        await d.SetClockAsync(T0);
        await d.MemoryFull!.SetAsync(policy);
        d.Measure = t => ((float)(t - T0).TotalMinutes, null);

        await d.StartLoggingNowAsync();
        d.AdvanceTo(T0.AddMinutes(9));

        Assert.Equal(stillLogging, (await d.ReadLiveAsync()).IsLogging);
        Assert.Equal(kept, (await Download(d)).Select(s => s.Temperature));
        Assert.Equal(T0.AddMinutes(kept[0]), (await Download(d))[0].Timestamp);
    }

    [Fact]
    public async Task Modbus_like_reset_alarms_is_refused_while_recording()
    {
        var d = await Connect(FakeShape.ModbusLike);
        await d.StartLoggingNowAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => d.ResetAlarmsAsync());
        await Assert.ThrowsAsync<InvalidOperationException>(() => d.SetThresholdsAsync(new Thresholds(0, 5, null, null)));
    }

    [Fact]
    public async Task Modbus_like_partial_download_gives_a_range_with_full_download_indexes()
    {
        var d = await Connect(FakeShape.ModbusLike);
        d.AddRecording(T0, Minute, Enumerable.Range(1, 10).Select(i => ((float)i, (float?)null)));

        Assert.Equal(new DownloadPlan(10, T0, Minute), await d.PartialDownload!.ReadPlanAsync());
        var part = new List<Sample>();
        await foreach (var s in d.PartialDownload.DownloadAsync(new SampleRange(4, 20))) part.Add(s);
        Assert.Equal([4, 5, 6, 7, 8, 9, 10], part.Select(s => s.Index));
        Assert.Equal(T0.AddMinutes(3), part[0].Timestamp);
    }

    [Fact]
    public async Task Modbus_like_calibration_round_trips_and_unsets()
    {
        var d = await Connect(FakeShape.ModbusLike, hasHumidity: true);
        await d.OffsetCalibration!.SetAsync(new Calibration(0.5f, null));
        await d.OffsetCalibration.SetAsync(new Calibration(null, -1f));
        Assert.Equal(new Calibration(0.5f, -1f), await d.OffsetCalibration.ReadAsync());
        await d.OffsetCalibration.UnsetAsync();
        Assert.Equal(new Calibration(null, null), await d.OffsetCalibration.ReadAsync());
    }

    // ---- XML-like recording rules (docs/xml-protocol.md, not seen on hardware) ----

    [Fact]
    public async Task Xml_like_keeps_each_recording_with_its_own_start_and_interval()
    {
        var d = await Connect(FakeShape.XmlLike, hasHumidity: true);
        await d.SetClockAsync(T0);
        d.Measure = t => ((float)(t - T0).TotalMinutes, 50f);

        await d.StartLoggingNowAsync();
        d.AdvanceTo(T0.AddMinutes(2));
        await d.StopLoggingNowAsync();

        await d.SetIntervalAsync(TimeSpan.FromMinutes(5));
        d.AdvanceTo(T0.AddMinutes(10));
        d.PressButton();   // the default start trigger is the button
        d.AdvanceTo(T0.AddMinutes(20));

        var recs = await d.ListRecordingsAsync();
        Assert.Equal(2, recs.Count);
        Assert.Equal(new Recording(1, T0, Minute, Channels.Temperature | Channels.Humidity,
            RecordingEvent.Computer, RecordingEvent.Computer, 3, TimesReconstructed: false), recs[0]);
        Assert.Equal(new Recording(2, T0.AddMinutes(10), TimeSpan.FromMinutes(5), Channels.Temperature | Channels.Humidity,
            RecordingEvent.Button, RecordingEvent.StillRecording, 3, TimesReconstructed: false), recs[1]);

        var samples = await Download(d);
        Assert.Equal([(1, 1), (1, 2), (1, 3), (2, 1), (2, 2), (2, 3)], samples.Select(s => (s.Recording, s.Index)));
        Assert.Equal(T0.AddMinutes(20), samples[^1].Timestamp);
        Assert.Equal(20f, samples[^1].Temperature);
    }

    [Fact]
    public async Task Xml_like_triggers_start_and_stop_at_their_times()
    {
        var d = await Connect(FakeShape.XmlLike);
        await d.SetClockAsync(T0);
        var setting = new TriggerSetting(StartTriggers.Clock, StopTriggers.Clock, T0.AddMinutes(10), T0.AddMinutes(13));
        await d.Triggers!.SetAsync(setting);
        Assert.Equal(setting, await d.Triggers.ReadAsync());

        d.AdvanceTo(T0.AddHours(1));   // both times passed in one step

        var rec = Assert.Single(await d.ListRecordingsAsync());
        Assert.Equal((T0.AddMinutes(10), RecordingEvent.Clock, RecordingEvent.Clock, 4),
            (rec.Start, rec.StartedBy, rec.StoppedBy, rec.SampleCount));
        Assert.False((await d.ReadLiveAsync()).IsLogging);
        // The settings summary has no start time without a start mode (the clock trigger is in Triggers).
        Assert.Null((await d.ReadLoggingConfigAsync()).ScheduledStart);
    }

    [Fact]
    public async Task Xml_like_clock_trigger_needs_its_time()
    {
        var d = await Connect(FakeShape.XmlLike);
        await Assert.ThrowsAsync<ArgumentException>(() =>
            d.Triggers!.SetAsync(new TriggerSetting(StartTriggers.Clock, StopTriggers.None, null, null)));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            d.Triggers!.SetAsync(new TriggerSetting(StartTriggers.Button, StopTriggers.Clock, null, null)));
    }

    [Fact]
    public async Task Xml_like_button_and_power_on_follow_the_triggers()
    {
        var d = await Connect(FakeShape.XmlLike);
        await d.Triggers!.SetAsync(new TriggerSetting(StartTriggers.PowerOn, StopTriggers.Button, null, null));

        d.PressButton();
        Assert.False((await d.ReadLiveAsync()).IsLogging);
        d.PowerOn();
        Assert.True((await d.ReadLiveAsync()).IsLogging);
        d.PressButton();
        Assert.False((await d.ReadLiveAsync()).IsLogging);
        Assert.Equal((RecordingEvent.PowerOn, RecordingEvent.Button),
            ((await d.ListRecordingsAsync())[0].StartedBy, (await d.ListRecordingsAsync())[0].StoppedBy));
    }

    [Fact]
    public async Task Xml_like_memory_full_stops_across_recordings_and_refuses_a_start()
    {
        var d = new FakeLoggerDevice(FakeShape.XmlLike, profile: FakeLoggerDevice.XmlLikeProfile(false) with { MaxSamples = 5 });
        await d.ConnectAsync();
        d.AddRecording(T0, Minute, [(1, null), (2, null)]);

        await d.StartLoggingNowAsync();
        d.AdvanceTo(d.Clock.AddHours(1));

        var recs = await d.ListRecordingsAsync();
        Assert.Equal((3, RecordingEvent.MemoryFull), (recs[1].SampleCount, recs[1].StoppedBy));
        Assert.Equal(5, await d.ReadStoredSampleCountAsync());
        await Assert.ThrowsAsync<InvalidOperationException>(() => d.StartLoggingNowAsync());
    }

    [Fact]
    public async Task Xml_like_erase_empties_the_memory_and_is_refused_while_recording()
    {
        var d = await Connect(FakeShape.XmlLike);
        d.AddRecording(T0, Minute, [(1, null)]);
        await d.StartLoggingNowAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => d.Erase!.EraseAsync());

        await d.StopLoggingNowAsync();
        await d.Erase!.EraseAsync();
        Assert.Empty(await d.ListRecordingsAsync());
        Assert.Empty(await Download(d));
    }

    [Fact]
    public async Task Xml_like_low_battery_flag_reads_and_clears()
    {
        var d = await Connect(FakeShape.XmlLike);
        d.BatteryLow = true;
        Assert.True(await d.LowBattery!.ReadAsync());
        Assert.Equal(Battery.FromLowFlag(true), (await d.ReadLiveAsync()).Battery);

        await d.LowBattery.ClearAsync();
        Assert.False(await d.LowBattery.ReadAsync());
        Assert.Equal(Battery.FromLowFlag(false), (await d.ReadLiveAsync()).Battery);
    }

    [Fact]
    public async Task Xml_like_display_min_max_defaults_to_the_live_value()
    {
        var d = await Connect(FakeShape.XmlLike, hasHumidity: true);
        d.Temperature = 4.25f;
        d.Humidity = 60f;
        Assert.Equal(new MinMaxValues(4.25f, 4.25f, 60f, 60f), await d.DisplayMinMax!.ReadAsync());

        d.DisplayValues = new MinMaxValues(-1f, 12.5f, 40f, 80f);
        Assert.Equal(new MinMaxValues(-1f, 12.5f, 40f, 80f), await d.DisplayMinMax.ReadAsync());
    }

    [Fact]
    public async Task Xml_like_alarm_reset_works_while_recording()
    {
        var d = await Connect(FakeShape.XmlLike);
        await d.StartLoggingNowAsync();
        d.Alarms = new AlarmState(false, true, false, false);
        await d.ResetAlarmsAsync();
        Assert.Equal(AlarmState.None, (await d.ReadLiveAsync()).Alarms);
    }

    [Fact]
    public async Task Capture_estimate_uses_the_profile_capacity_in_both_shapes()
    {
        foreach (var shape in new[] { FakeShape.ModbusLike, FakeShape.XmlLike })
        {
            var d = await Connect(shape);
            var config = await d.ReadLoggingConfigAsync();
            var e = d.CaptureEstimate!.Estimate(config, 100);
            Assert.Equal((d.Profile.MaxSamples, d.Profile.MaxSamples - 100), (e.MaxSamples, e.RemainingSamples));
        }
    }
}
