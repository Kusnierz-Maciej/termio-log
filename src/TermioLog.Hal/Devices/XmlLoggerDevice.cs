using System.Runtime.CompilerServices;
using System.Text;
using TermioLog.Hal.Model;
using TermioLog.Hal.Xml;
using P = TermioLog.Hal.Devices.XmlProfile.Paths;

namespace TermioLog.Hal.Devices;

/// <summary>
/// An XML-line logger (TERMIO-1 line, docs/xml-protocol.md) behind the common interface: the info
/// tree for settings and live values, <c>s</c> for changes, <c>R</c> / <c>S</c> / <c>A</c> / <c>B</c>
/// for commands, the <c>f</c> file for the recordings. Follows LogSoft where the protocol leaves a
/// choice (reads the whole tree again after every change, writes one value per <c>s</c>, clears the
/// power-on trigger before a stop). <b>Not checked on hardware yet</b>: built against the synthetic
/// files and the mock (docs/hardware-checks.md § 3). <see cref="Erase"/> follows LogSoft (<c>D</c> or
/// <c>e DELETE</c> by firmware); the client refuses the service commands.
/// <para>Not thread-safe, like the Modbus device: one caller at a time.</para>
/// </summary>
public sealed class XmlLoggerDevice : ILoggerDevice
{
    private readonly XmodemCommandClient _client;
    private InfoTree? _tree;
    private LoggerConfiguration? _conf;
    private IReadOnlyList<XmlRecording>? _recordings;

    public XmlLoggerDevice(XmodemCommandClient client)
    {
        _client = client;
        Profile = XmlProfile.Default(hasHumidity: false);
        Triggers = new TriggerFeature(this);
        DisplayMinMax = new DisplayMinMaxFeature(this);
        LowBattery = new LowBatteryFeature(this);
        Erase = new EraseFeature(this);
        CaptureEstimate = new CaptureEstimateFeature(this);
        RawAccess = new TreeAccessFeature(this);
    }

    public bool IsConnected { get; private set; }
    public DeviceInfo Info { get; private set; }

    /// <summary>From the tree and the configuration (<see cref="XmlProfile.For"/>); the line's default before connect.</summary>
    public DeviceProfile Profile { get; private set; }

    /// <summary>The configuration file (<c>c</c>) read at connect: converters and the command list.</summary>
    public LoggerConfiguration? Configuration => _conf;

    /// <summary>As LogSoft: <c>c</c>, then the whole tree (<c>a</c>).</summary>
    public async Task ConnectAsync(CancellationToken ct = default)
    {
        await Task.Run(() =>
        {
            _conf = LoggerConfiguration.Parse(XmodemCommandClient.PayloadText(_client.ReadFile('c', ct: ct)));
            _tree = ReadTree(ct);
        }, ct).ConfigureAwait(false);
        Profile = XmlProfile.For(_tree!, _conf);
        Info = new DeviceInfo(
            Name: _tree!.String(P.Name) ?? "",
            DeviceType: 0,
            FirmwareVersion: XmlProfile.Firmware(_tree.String(P.Firmware)),
            SerialNumber: _tree.String(P.Serial) ?? "",
            ProductionDate: null,
            ActivationDate: null,
            IsActivated: true,
            HasHumidity: Profile.HasHumidity);
        IsConnected = true;
    }

    // ---- tree --------------------------------------------------------------------------------

    private InfoTree Tree => _tree ?? throw new InvalidOperationException("Not connected: call ConnectAsync first.");

    private InfoTree ReadTree(CancellationToken ct) =>
        InfoTree.Parse(XmodemCommandClient.PayloadText(_client.ReadFile('a', ct: ct)));

    /// <summary>The changing values (<c>d</c>) over the tree; what every read of a status value does.</summary>
    private Task<InfoTree> RefreshAsync(CancellationToken ct) => Task.Run(() =>
        _tree = Tree.With(InfoTree.Parse(XmodemCommandClient.PayloadText(_client.ReadFile('d', ct: ct)))), ct);

    /// <summary>One <c>s</c> per value, then the whole tree again (LogSoft).</summary>
    private Task ChangeAsync(IEnumerable<(string Path, object Value)> changes, CancellationToken ct, bool evenIfLocked = false) => Task.Run(() =>
    {
        var tree = Tree;
        foreach (var (path, value) in changes)
            _client.SendTreeChange(tree.Change(path, value, evenIfLocked), ct);
        _tree = ReadTree(ct);
    }, ct);

    private Task ChangeAsync(string path, object value, CancellationToken ct, bool evenIfLocked = false) =>
        ChangeAsync([(path, value)], ct, evenIfLocked);

    private static T Need<T>(T? value, string path) where T : struct =>
        value ?? throw new XmlFileException($"The logger's tree has no {path}.");

    private static string Need(string? value, string path) =>
        value ?? throw new XmlFileException($"The logger's tree has no {path}.");

    private static float Value(InfoTree t, string path) => (float)Need(t.Thousandths(path), path);

    private static int Raw(float value) => (int)Math.Round(value * 1000.0);

    private bool IsRunning(InfoTree t) => t.Enum(P.State)?.Value == XmlProfile.StateRunning;

    private async Task RefuseWhileRecordingAsync(string what, CancellationToken ct)
    {
        if (IsRunning(await RefreshAsync(ct).ConfigureAwait(false)))
            throw new InvalidOperationException($"Logging is running; stop it before {what}.");
    }

    // ---- common interface --------------------------------------------------------------------

    /// <summary>
    /// The live values, the recording state and the low-battery flag. The tree has no alarm arrows
    /// that LogSoft reads, so <see cref="LiveReading.Alarms"/> is always none ❓.
    /// </summary>
    public async Task<LiveReading> ReadLiveAsync(CancellationToken ct = default)
    {
        var t = await RefreshAsync(ct).ConfigureAwait(false);
        return new LiveReading(
            Value(t, P.Value(0, "aktual")),
            Profile.HasHumidity ? Value(t, P.Value(1, "aktual")) : null,
            AlarmState.None,
            IsRunning(t),
            Battery.FromLowFlag(t.Bool(P.LowBattery) ?? false));
    }

    public async Task<DateTime> ReadClockAsync(CancellationToken ct = default) =>
        Need((await RefreshAsync(ct).ConfigureAwait(false)).Time(P.Clock), P.Clock);

    /// <summary>Writes <c>status/device/time</c>, which our tree reads as locked (the <c>status</c> node's lock); LogSoft writes dates regardless.</summary>
    public Task SetClockAsync(DateTime value, CancellationToken ct = default) =>
        ChangeAsync(P.Clock, value, ct, evenIfLocked: true);

    public Task<string> ReadNameAsync(CancellationToken ct = default) => Task.FromResult(Need(Tree.String(P.Name), P.Name));

    /// <summary>Refuses a name over the profile's <see cref="DeviceProfile.NameMaxBytes"/>.</summary>
    public async Task SetNameAsync(string name, CancellationToken ct = default)
    {
        int bytes = Encoding.UTF8.GetByteCount(name);
        if (bytes > Profile.NameMaxBytes)
            throw new ArgumentException($"The name is {bytes} bytes; this logger takes at most {Profile.NameMaxBytes}.", nameof(name));
        await ChangeAsync(P.Name, name, ct).ConfigureAwait(false);
        Info = Info with { Name = name };
    }

    public Task<TimeSpan> ReadIntervalAsync(CancellationToken ct = default) => Task.FromResult(Need(Tree.Duration(P.Interval), P.Interval));

    /// <summary>Refuses an interval outside the profile's limits.</summary>
    public Task SetIntervalAsync(TimeSpan interval, CancellationToken ct = default)
    {
        if (interval < Profile.MinInterval || interval > Profile.MaxInterval)
            throw new ArgumentOutOfRangeException(nameof(interval), interval,
                $"The interval must be between {Profile.MinInterval} and {Profile.MaxInterval}.");
        return ChangeAsync(P.Interval, interval, ct);
    }

    /// <summary><c>R</c>: a new recording, with the current interval (the memory keeps the earlier ones).</summary>
    public async Task StartLoggingNowAsync(CancellationToken ct = default)
    {
        await Task.Run(() => _client.Run('R', ct), ct).ConfigureAwait(false);
        _recordings = null;
        await RefreshAsync(ct).ConfigureAwait(false);
    }

    /// <summary>As LogSoft: the power-on trigger off first (so the logger does not start again at the next power-on ❓), then <c>S</c>.</summary>
    public async Task StopLoggingNowAsync(CancellationToken ct = default)
    {
        if (Tree.Bool(P.StartPowerOn) == true) await ChangeAsync(P.StartPowerOn, false, ct).ConfigureAwait(false);
        await Task.Run(() => _client.Run('S', ct), ct).ConfigureAwait(false);
        _recordings = null;
        await RefreshAsync(ct).ConfigureAwait(false);
    }

    public Task<Thresholds> ReadThresholdsAsync(CancellationToken ct = default)
    {
        var t = Tree;
        bool hum = Profile.HasHumidity;
        return Task.FromResult(new Thresholds(
            Value(t, P.Alarm(0, "min")), Value(t, P.Alarm(0, "max")),
            hum ? Value(t, P.Alarm(1, "min")) : null, hum ? Value(t, P.Alarm(1, "max")) : null));
    }

    /// <summary>
    /// Checked against the profile, refused while recording (as on Modbus). Only the values that
    /// differ are sent; a humidity value on a logger without humidity is ignored.
    /// </summary>
    public async Task SetThresholdsAsync(Thresholds thresholds, CancellationToken ct = default)
    {
        LoggerDevice.ValidateThresholds(thresholds, Profile);
        await RefuseWhileRecordingAsync("changing thresholds", ct).ConfigureAwait(false);
        var t = Tree;
        var changes = new List<(string, object)>();
        void Add(int sensor, string which, float? value)
        {
            string path = P.Alarm(sensor, which);
            if (value is { } v && t.Int(path) != Raw(v)) changes.Add((path, Raw(v)));
        }
        Add(0, "min", thresholds.TempMin);
        Add(0, "max", thresholds.TempMax);
        if (Profile.HasHumidity)
        {
            Add(1, "min", thresholds.HumMin);
            Add(1, "max", thresholds.HumMax);
        }
        if (changes.Count > 0) await ChangeAsync(changes, ct).ConfigureAwait(false);
    }

    /// <summary><c>A</c>, confirmed with ACK: clears the alarms (what it clears on the display is not known ❓).</summary>
    public Task ResetAlarmsAsync(CancellationToken ct = default) => Task.Run(() => _client.RunConfirmed('A', ct), ct);

    /// <summary><c>devinfo/logger/reccnt</c> (that it counts stored samples is a guess ❓).</summary>
    public async Task<int> ReadStoredSampleCountAsync(CancellationToken ct = default) =>
        Need((await RefreshAsync(ct).ConfigureAwait(false)).Int(P.RecordCount), P.RecordCount);

    /// <summary>
    /// The recordings in the data file (<c>f</c>), as the logger lists them (one with no samples
    /// included). The file holds everything, so this downloads it unless <see cref="DownloadAsync"/>
    /// just did; a start or stop makes the next call read it again.
    /// </summary>
    public async Task<IReadOnlyList<Recording>> ListRecordingsAsync(CancellationToken ct = default)
    {
        var recordings = _recordings ?? await Task.Run(() => ReadData(null, ct), ct).ConfigureAwait(false);
        return [.. recordings.Select(r => r.ToRecording())];
    }

    /// <summary>
    /// Reads the whole data file, then yields the samples of every recording, oldest first. The
    /// file's length is not known in advance: progress estimates the samples from the bytes so far
    /// against <c>reccnt</c>, and ends with the exact count.
    /// </summary>
    public async IAsyncEnumerable<Sample> DownloadAsync(
        IProgress<DownloadProgress>? progress = null, [EnumeratorCancellation] CancellationToken ct = default)
    {
        var recordings = await Task.Run(() => ReadData(progress, ct), ct).ConfigureAwait(false);
        int total = recordings.Sum(r => r.SampleCount);
        foreach (var r in recordings)
            foreach (var s in r.Samples())
            {
                ct.ThrowIfCancellationRequested();
                yield return s;
            }
        progress?.Report(new DownloadProgress(total, total));
    }

    private IReadOnlyList<XmlRecording> ReadData(IProgress<DownloadProgress>? progress, CancellationToken ct)
    {
        int expected = Math.Max(1, Tree.Int(P.RecordCount) ?? 0);
        // A temperature sample is 4 bytes, 16/3 in base64: an estimate, the XML around it ignored.
        var blocks = progress is null ? null : new Progress(n =>
            progress.Report(new DownloadProgress(Math.Min(expected - 1, n * XmodemCommandClient.BlockData * 3 / 16), expected)));
        var data = _client.ReadFile('f', blocks, ct);
        return _recordings = DataFile.Parse(XmodemCommandClient.PayloadText(data));
    }

    /// <summary>Reports at once on the calling thread (<see cref="Progress{T}"/> would post).</summary>
    private sealed class Progress(Action<int> report) : IProgress<int>
    {
        public void Report(int value) => report(value);
    }

    public ValueTask DisposeAsync()
    {
        IsConnected = false;
        return ValueTask.CompletedTask;
    }

    // ---- optional features -------------------------------------------------------------------

    public IStartModeFeature? StartMode => null;
    public ITriggerFeature? Triggers { get; }
    /// <summary>Null until <c>config/logger/logmode</c>'s options are known ❓.</summary>
    public IMemoryFullFeature? MemoryFull => null;
    public IPartialDownloadFeature? PartialDownload => null;
    public ICaptureEstimateFeature? CaptureEstimate { get; }
    public IOffsetCalibrationFeature? OffsetCalibration => null;
    public IDisplayMinMaxFeature? DisplayMinMax { get; }
    /// <summary>Null: <c>D</c> / <c>e</c> are refused by the client until checked on hardware.</summary>
    public IEraseFeature? Erase { get; }
    public ILowBatteryFeature? LowBattery { get; }
    public IRawAccessFeature? RawAccess { get; }

    private sealed class TriggerFeature(XmlLoggerDevice d) : ITriggerFeature
    {
        public Task<TriggerSetting> ReadAsync(CancellationToken ct = default)
        {
            var t = d.Tree;
            var start = (t.Bool(P.StartButton) == true ? StartTriggers.Button : 0)
                | (t.Bool(P.StartClock) == true ? StartTriggers.Clock : 0)
                | (t.Bool(P.StartPowerOn) == true ? StartTriggers.PowerOn : 0);
            var stop = (t.Bool(P.StopButton) == true ? StopTriggers.Button : 0)
                | (t.Bool(P.StopClock) == true ? StopTriggers.Clock : 0);
            return Task.FromResult(new TriggerSetting(start, stop, t.Time(P.StartTime), t.Time(P.StopTime)));
        }

        /// <summary>Sends only what differs from the tree; a time is sent only when given.</summary>
        public Task SetAsync(TriggerSetting s, CancellationToken ct = default)
        {
            if (s.Start.HasFlag(StartTriggers.Clock) && s.StartTime is null)
                throw new ArgumentException("A clock start needs its start time.", nameof(s));
            if (s.Stop.HasFlag(StopTriggers.Clock) && s.StopTime is null)
                throw new ArgumentException("A clock stop needs its stop time.", nameof(s));
            var t = d.Tree;
            var changes = new List<(string, object)>();
            void Flag(string path, bool on)
            {
                if (t.Bool(path) != on) changes.Add((path, on));
            }
            void Time(string path, DateTime? at)
            {
                if (at is { } v && t.Time(path) != v) changes.Add((path, v));
            }
            // The times first, so a clock trigger never runs with an old time.
            Time(P.StartTime, s.StartTime);
            Time(P.StopTime, s.StopTime);
            Flag(P.StartButton, s.Start.HasFlag(StartTriggers.Button));
            Flag(P.StartClock, s.Start.HasFlag(StartTriggers.Clock));
            Flag(P.StartPowerOn, s.Start.HasFlag(StartTriggers.PowerOn));
            Flag(P.StopButton, s.Stop.HasFlag(StopTriggers.Button));
            Flag(P.StopClock, s.Stop.HasFlag(StopTriggers.Clock));
            return changes.Count > 0 ? d.ChangeAsync(changes, ct) : Task.CompletedTask;
        }
    }

    private sealed class DisplayMinMaxFeature(XmlLoggerDevice d) : IDisplayMinMaxFeature
    {
        public async Task<MinMaxValues> ReadAsync(CancellationToken ct = default)
        {
            var t = await d.RefreshAsync(ct).ConfigureAwait(false);
            bool hum = d.Profile.HasHumidity;
            return new MinMaxValues(Value(t, P.Value(0, "min")), Value(t, P.Value(0, "max")),
                hum ? Value(t, P.Value(1, "min")) : null, hum ? Value(t, P.Value(1, "max")) : null);
        }
    }

    /// <summary>
    /// As LogSoft's "Kasuj": refused while recording; firmware below 1.42 (<c>devinfo/device/fwver</c>)
    /// gets <c>D</c>, newer <c>e DELETE</c>. LogSoft compares the digits without the dot (so "2.0"
    /// would be 20, below 142); here major then minor, the same for every 1.xx. Then the tree again,
    /// and the recordings are read afresh.
    /// </summary>
    private sealed class EraseFeature(XmlLoggerDevice d) : IEraseFeature
    {
        public async Task EraseAsync(CancellationToken ct = default)
        {
            await d.RefuseWhileRecordingAsync("erasing", ct).ConfigureAwait(false);
            string version = Need(d.Tree.String(P.Firmware), P.Firmware);
            ushort firmware = XmlProfile.Firmware(version);
            if (firmware == 0)
                throw new XmlFileException($"Firmware version \"{version}\" is not major.minor: erase needs it to pick the command.");
            await Task.Run(() =>
            {
                d._client.Erase(beforeFirmware142: firmware < (1 << 8 | 42), ct);
                d._recordings = null;
                d._tree = d.ReadTree(ct);
            }, ct).ConfigureAwait(false);
        }
    }

    private sealed class LowBatteryFeature(XmlLoggerDevice d) : ILowBatteryFeature
    {
        public async Task<bool> ReadAsync(CancellationToken ct = default) =>
            (await d.RefreshAsync(ct).ConfigureAwait(false)).Bool(P.LowBattery) ?? false;

        /// <summary><c>B</c>, confirmed with ACK.</summary>
        public async Task ClearAsync(CancellationToken ct = default)
        {
            await Task.Run(() => d._client.RunConfirmed('B', ct), ct).ConfigureAwait(false);
            await d.RefreshAsync(ct).ConfigureAwait(false);
        }
    }

    private sealed class CaptureEstimateFeature(XmlLoggerDevice d) : ICaptureEstimateFeature
    {
        public CaptureEstimate Estimate(LoggingConfig config, int storedSamples) =>
            Model.CaptureEstimate.For(d.Profile.MaxSamples, config, storedSamples);
    }

    private sealed class TreeAccessFeature(XmlLoggerDevice d) : ITreeAccess
    {
        public Task<InfoTree> ReadTreeAsync(CancellationToken ct = default) => Task.Run(() => d._tree = d.ReadTree(ct), ct);
    }
}
