using TermioLog.Hal.Devices;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The XML mock's simulation: clock, live values, recording into the data file. Mirrored in
/// web/test/xml-demo.test.ts.
/// </summary>
public class XmlMockSimulationTests
{
    private static readonly XmodemOptions Fast = new() { ReplyTimeout = TimeSpan.FromMilliseconds(5), CommandRetries = 1 };
    private static readonly DateTime T0 = new(2026, 12, 17, 12, 0, 0);

    /// <summary>A live sample mock with no recordings, measuring 4 °C plus a hundredth per second.</summary>
    private static XmlMockTransport Simulated()
    {
        var mock = XmlMockTransport.WithSamples(live: true);
        mock.Recordings = [];
        mock.Measure = t => (4 + (t - T0).TotalSeconds / 100, null);
        mock.AdvanceTo(T0);
        return mock;
    }

    [Fact]
    public void AdvanceTo_sets_the_clock_and_the_live_value_and_keeps_the_min_max()
    {
        var mock = Simulated();
        mock.AdvanceTo(T0.AddSeconds(60));
        var t = mock.Tree;
        Assert.Equal(T0.AddSeconds(60), t.Time("status/device/time"));
        Assert.Equal(4600, t.Int("status/sensor0/value/aktual"));
        Assert.Equal(2310, t.Int("status/sensor0/value/min"));
        Assert.Equal(11080, t.Int("status/sensor0/value/max"));
    }

    [Fact]
    public async Task R_records_at_the_interval_from_the_logger_time_S_ends_it_the_data_file_and_counts_follow()
    {
        var mock = Simulated();
        var device = new XmlLoggerDevice(new XmodemCommandClient(mock, Fast));
        await device.ConnectAsync();
        await device.StartLoggingNowAsync();
        mock.AdvanceTo(T0.AddSeconds(150));
        await device.StopLoggingNowAsync();
        mock.AdvanceTo(T0.AddSeconds(300));
        var r = Assert.Single(DataFile.Parse(mock.Files['f']));
        Assert.Equal((T0, TimeSpan.FromMinutes(1), "PC", "PC"), (r.Start, r.Interval, r.StartEvent, r.StopEvent));
        Assert.Equal([4000, 4600, 5200], r.Values);
        Assert.Equal(32000, mock.Tree.Int("devinfo/logger/reccnt")); // the memory's size, fixed
        Assert.Equal(32000 - 3, mock.Tree.Int("status/logger/free_records"));
        Assert.Equal(3, await device.ReadStoredSampleCountAsync());
    }

    [Fact]
    public async Task A_full_memory_stops_the_recording()
    {
        var mock = Simulated();
        mock.Capacity = 2;
        var device = new XmlLoggerDevice(new XmodemCommandClient(mock, Fast));
        await device.ConnectAsync();
        await device.StartLoggingNowAsync();
        mock.AdvanceTo(T0.AddSeconds(600));
        var r = Assert.Single(DataFile.Parse(mock.Files['f']));
        Assert.Equal((2, "EOM"), (r.SampleCount, r.StopEvent));
        Assert.False((await device.ReadLiveAsync()).IsLogging);
    }
}
