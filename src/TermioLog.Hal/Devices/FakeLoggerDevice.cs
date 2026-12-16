using System.Runtime.CompilerServices;
using System.Text;
using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

/// <summary>Which line's profile and features a <see cref="FakeLoggerDevice"/> shows.</summary>
public enum FakeShape
{
    /// <summary>
    /// Like a Modbus logger: start mode, memory full, partial download, capture estimate, offset
    /// calibration; one recording, emptied by each start, timed from the current settings.
    /// </summary>
    ModbusLike,
    /// <summary>
    /// Like an XML logger: triggers, capture estimate, display MIN / MAX, erase, low-battery flag;
    /// several recordings, each with its own start and interval.
    /// </summary>
    XmlLike,
}

/// <summary>
/// A device-level fake (docs/hal-split.md, decision 6): the common device interface with no
/// protocol underneath, for UI and CLI tests of both shapes before an XML logger exists. It holds
/// the settings, the recording state and the samples itself. Like <see cref="Transport.MockTransport"/>,
/// time moves only when asked (<see cref="AdvanceTo"/>), and the Modbus-like shape follows the
/// mock's recording rules (start now / button / scheduled, sample n at start + interval × (n − 1),
/// memory full stops or overwrites). The XML-like rules follow docs/xml-protocol.md and are not
/// seen on hardware. Raw access is null in both shapes: there are no registers or tree to show.
/// </summary>
public sealed class FakeLoggerDevice : ILoggerDevice
{
    private sealed class Stored
    {
        public required DateTime Start;
        public required TimeSpan Interval;
        public required RecordingEvent StartedBy;
        public RecordingEvent StoppedBy = RecordingEvent.StillRecording;
        public readonly List<(float Temp, float? Hum)> Values = [];
        public long Overwritten;   // dropped by wrap-around (Modbus-like)
    }

    private readonly List<Stored> _recordings = [];
    private Stored? _running;
    private DateTime _clock;
    private string _name = "FAKE";
    private TimeSpan _interval = TimeSpan.FromMinutes(1);
    private Thresholds _thresholds;
    private Calibration _calibration = new(null, null);
    private StartMode _startMode = Model.StartMode.Button;
    private DateTime _startTime;   // Modbus regs 5–8: scheduled start, or the last start
    private MemoryFullPolicy _memoryFull = MemoryFullPolicy.Stop;
    private TriggerSetting _triggers = new(StartTriggers.Button, StopTriggers.None, null, null);

    public FakeLoggerDevice(FakeShape shape, bool hasHumidity = false, DeviceProfile? profile = null)
    {
        Shape = shape;
        HasHumidity = hasHumidity;
        Profile = profile ?? (shape == FakeShape.ModbusLike
            ? ModbusProfile.For(hasHumidity ? (ushort)0x0210 : (ushort)0x0310, hasHumidity)
            : XmlLikeProfile(hasHumidity));
        _clock = new DateTime(2026, 1, 1, 8, 0, 0);
        _startTime = _clock;
        _thresholds = new Thresholds(0f, 10f, hasHumidity ? 30f : null, hasHumidity ? 70f : null);
        Humidity = hasHumidity ? 50f : null;

        if (shape == FakeShape.ModbusLike)
        {
            StartMode = new StartModeFeature(this);
            MemoryFull = new MemoryFullFeature(this);
            PartialDownload = new PartialDownloadFeature(this);
            OffsetCalibration = new OffsetCalibrationFeature(this);
        }
        else
        {
            Triggers = new TriggerFeature(this);
            DisplayMinMax = new DisplayMinMaxFeature(this);
            Erase = new EraseFeature(this);
            LowBattery = new LowBatteryFeature(this);
        }
        CaptureEstimate = new CaptureEstimateFeature(this);
    }

    /// <summary>
    /// A stand-in profile for the XML-like shape, roughly a TERMIO-1 (docs/xml-protocol.md): the
    /// name length, longest interval and capacity are guesses until a dump shows the real ones.
    /// </summary>
    public static DeviceProfile XmlLikeProfile(bool hasHumidity) => new(
        Line: LoggerLine.Xml,
        Channels: hasHumidity ? Channels.Temperature | Channels.Humidity : Channels.Temperature,
        TemperatureResolution: 0.01f,
        HumidityResolution: hasHumidity ? 0.1f : null,
        MinInterval: TimeSpan.FromSeconds(1),
        MaxInterval: TimeSpan.FromHours(24),
        TemperatureThresholds: new ValueRange(-100f, 300f),
        HumidityThresholds: hasHumidity ? new ValueRange(0f, 100f) : null,
        NameMaxBytes: 32,
        Battery: BatteryKind.LowFlag,
        LiveRefresh: TimeSpan.FromSeconds(0.5),
        MaxSamples: hasHumidity ? 16000 : 32000,
        MultipleRecordings: true);

    public FakeShape Shape { get; }
    public bool IsConnected { get; private set; }
    public DeviceProfile Profile { get; }
    private bool HasHumidity { get; }
    private bool IsXml => Shape == FakeShape.XmlLike;

    /// <summary>Like <see cref="LoggerDevice.Info"/>: a default before connect. The XML-like shape has no device type (0).</summary>
    public DeviceInfo Info => IsConnected
        ? new DeviceInfo(
            Name: _name,
            DeviceType: IsXml ? (ushort)0 : HasHumidity ? (ushort)0x0210 : (ushort)0x0310,
            FirmwareVersion: IsXml ? (ushort)0 : (ushort)0x011E,
            SerialNumber: "FAKE00000001",
            ProductionDate: null,
            ActivationDate: null,
            IsActivated: true,
            HasHumidity: HasHumidity)
        : default;

    // ---- what a test or the demo sets: the world around the logger ----

    /// <summary>The live temperature, when <see cref="Measure"/> is not set.</summary>
    public float Temperature { get; set; } = 20f;

    /// <summary>The live humidity, when <see cref="Measure"/> is not set; null without a humidity channel.</summary>
    public float? Humidity { get; set; }

    /// <summary>What the logger measures at a time (live and recorded). Default: <see cref="Temperature"/>, <see cref="Humidity"/>.</summary>
    public Func<DateTime, (float Temp, float? Hum)>? Measure { get; set; }

    /// <summary>The latched alarm arrows. A new recording clears them (Modbus rule; assumed for XML).</summary>
    public AlarmState Alarms { get; set; }

    /// <summary>The battery level the Modbus-like shape reports.</summary>
    public int BatteryPercent { get; set; } = 100;

    /// <summary>The low-battery flag the XML-like shape reports, until cleared.</summary>
    public bool BatteryLow { get; set; }

    /// <summary>What the display's MIN / MAX show (XML-like); null = the live value for both.</summary>
    public MinMaxValues? DisplayValues { get; set; }

    /// <summary>The logger's clock (what <see cref="ReadClockAsync"/> returns).</summary>
    public DateTime Clock => _clock;

    /// <summary>
    /// Let the logger's time run to <paramref name="time"/>: start and stop at the set times
    /// (Modbus-like: a scheduled start; XML-like: the clock triggers), and record the samples due,
    /// in time order. A time already passed does not start or stop again.
    /// </summary>
    public void AdvanceTo(DateTime time)
    {
        while (NextEvent(time) is var (at, start))
        {
            RecordDue(at);
            _clock = at;
            if (start) Begin(at, RecordingEvent.Clock);
            else End(RecordingEvent.Clock);
        }
        RecordDue(time);
        _clock = time;
    }

    /// <summary>
    /// The button. Modbus-like: starts in start mode Button when not recording. XML-like: stops
    /// with the button stop trigger, starts with the button start trigger.
    /// </summary>
    public void PressButton()
    {
        if (!IsXml)
        {
            if (_startMode == Model.StartMode.Button && _running is null) Begin(_clock, RecordingEvent.Button);
        }
        else if (_running is not null)
        {
            if (_triggers.Stop.HasFlag(StopTriggers.Button)) End(RecordingEvent.Button);
        }
        else if (_triggers.Start.HasFlag(StartTriggers.Button)) Begin(_clock, RecordingEvent.Button);
    }

    /// <summary>Power-on: XML-like, starts with the power-on trigger. Nothing on the Modbus-like shape.</summary>
    public void PowerOn()
    {
        if (IsXml && _running is null && _triggers.Start.HasFlag(StartTriggers.PowerOn))
            Begin(_clock, RecordingEvent.PowerOn);
    }

    /// <summary>
    /// Put a finished recording in the memory (oldest first), timed from <paramref name="start"/>
    /// at <paramref name="interval"/>. Modbus-like: it replaces what is stored and sets the start
    /// time and the interval, as a recording leaves them.
    /// </summary>
    public void AddRecording(
        DateTime start, TimeSpan interval, IEnumerable<(float Temp, float? Hum)> values,
        RecordingEvent startedBy = RecordingEvent.Button, RecordingEvent stoppedBy = RecordingEvent.Unknown)
    {
        if (_running is not null) throw new InvalidOperationException("A recording is running.");
        var r = new Stored { Start = start, Interval = interval, StartedBy = startedBy, StoppedBy = stoppedBy };
        r.Values.AddRange(values.Select(v => (v.Temp, HasHumidity ? v.Hum : null)));
        if (!IsXml)
        {
            _recordings.Clear();
            _startTime = start;
            _interval = interval;
        }
        _recordings.Add(r);
    }

    // ---- ILoggerDevice ----

    public Task ConnectAsync(CancellationToken ct = default)
    {
        IsConnected = true;
        return Task.CompletedTask;
    }

    public Task<LiveReading> ReadLiveAsync(CancellationToken ct = default)
    {
        var (t, h) = MeasureAt(_clock);
        var battery = IsXml ? Battery.FromLowFlag(BatteryLow) : Battery.FromPercent(BatteryPercent);
        return Task.FromResult(new LiveReading(t, h, Alarms, _running is not null, battery));
    }

    public Task<DateTime> ReadClockAsync(CancellationToken ct = default) => Task.FromResult(_clock);

    /// <summary>Sets the clock without running time: nothing starts, stops or records.</summary>
    public Task SetClockAsync(DateTime value, CancellationToken ct = default)
    {
        _clock = value;
        return Task.CompletedTask;
    }

    public Task<string> ReadNameAsync(CancellationToken ct = default) => Task.FromResult(_name);

    /// <summary>Refuses a name over the profile's <see cref="DeviceProfile.NameMaxBytes"/> (the Modbus device truncates).</summary>
    public Task SetNameAsync(string name, CancellationToken ct = default)
    {
        int bytes = Encoding.UTF8.GetByteCount(name);
        if (bytes > Profile.NameMaxBytes)
            throw new ArgumentException($"The name is {bytes} bytes; this logger takes at most {Profile.NameMaxBytes}.", nameof(name));
        _name = name;
        return Task.CompletedTask;
    }

    /// <summary>
    /// XML-like: there is no start mode or memory-full setting, so it reports From computer, the
    /// clock trigger's time and Stop (stand-ins until the common interface loses them).
    /// </summary>
    public Task<LoggingConfig> ReadLoggingConfigAsync(CancellationToken ct = default) => Task.FromResult(IsXml
        ? new LoggingConfig(Model.StartMode.FromComputer,
            _triggers.Start.HasFlag(StartTriggers.Clock) ? _triggers.StartTime : null,
            _interval, MemoryFullPolicy.Stop, _running is not null)
        : new LoggingConfig(_startMode,
            _startMode == Model.StartMode.Scheduled ? _startTime : null,
            _interval, _memoryFull, _running is not null));

    /// <summary>Refuses an interval outside the profile's limits (the Modbus device does not check).</summary>
    public Task SetIntervalAsync(TimeSpan interval, CancellationToken ct = default)
    {
        if (interval < Profile.MinInterval || interval > Profile.MaxInterval)
            throw new ArgumentOutOfRangeException(nameof(interval), interval,
                $"The interval must be between {Profile.MinInterval} and {Profile.MaxInterval}.");
        _interval = interval;
        return Task.CompletedTask;
    }

    public Task SetStartAsync(StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default)
    {
        RequireModbus("start mode");
        if (mode == Model.StartMode.Scheduled && scheduledStart is { } at) _startTime = at;
        _startMode = mode;
        return Task.CompletedTask;
    }

    public Task SetMemoryFullPolicyAsync(MemoryFullPolicy policy, CancellationToken ct = default)
    {
        RequireModbus("memory-full setting");
        _memoryFull = policy;
        return Task.CompletedTask;
    }

    /// <summary>
    /// Modbus-like: switches to From computer first and returns the mode before, as the Modbus
    /// device does. XML-like (<c>R</c>): starts whatever the triggers, returns From computer
    /// (nothing switched); refused when the memory is full.
    /// </summary>
    public Task<StartMode> StartLoggingNowAsync(CancellationToken ct = default)
    {
        var previous = IsXml ? Model.StartMode.FromComputer : _startMode;
        if (!IsXml) _startMode = Model.StartMode.FromComputer;
        if (_running is null)
        {
            if (IsXml && StoredCount >= Profile.MaxSamples)
                throw new InvalidOperationException("The memory is full; erase it before starting.");
            Begin(_clock, RecordingEvent.Computer);
        }
        return Task.FromResult(previous);
    }

    public Task StopLoggingNowAsync(CancellationToken ct = default)
    {
        if (_running is not null) End(IsXml ? RecordingEvent.Computer : RecordingEvent.Unknown);
        return Task.CompletedTask;
    }

    public Task<Thresholds> ReadThresholdsAsync(CancellationToken ct = default) => Task.FromResult(
        HasHumidity ? _thresholds : _thresholds with { HumMin = null, HumMax = null });

    /// <summary>As the Modbus device: checked against the profile, refused while recording, a null humidity kept.</summary>
    public Task SetThresholdsAsync(Thresholds thresholds, CancellationToken ct = default)
    {
        LoggerDevice.ValidateThresholds(thresholds, Profile);
        RefuseWhileRecording("changing thresholds");
        _thresholds = new Thresholds(thresholds.TempMin, thresholds.TempMax,
            thresholds.HumMin ?? _thresholds.HumMin, thresholds.HumMax ?? _thresholds.HumMax);
        return Task.CompletedTask;
    }

    public Task<Calibration> ReadCalibrationAsync(CancellationToken ct = default)
    {
        RequireModbus("offset calibration");
        return Task.FromResult(new Calibration(_calibration.TempOffset, HasHumidity ? _calibration.HumOffset : null));
    }

    public Task SetCalibrationAsync(Calibration calibration, CancellationToken ct = default)
    {
        RequireModbus("offset calibration");
        _calibration = new Calibration(calibration.TempOffset ?? _calibration.TempOffset,
            HasHumidity ? calibration.HumOffset ?? _calibration.HumOffset : null);
        return Task.CompletedTask;
    }

    public Task UnsetCalibrationAsync(CancellationToken ct = default)
    {
        RequireModbus("offset calibration");
        _calibration = new Calibration(null, null);
        return Task.CompletedTask;
    }

    /// <summary>Modbus-like: refused while recording, as the Modbus device. XML-like (<c>A</c>): always.</summary>
    public Task ResetAlarmsAsync(CancellationToken ct = default)
    {
        if (!IsXml) RefuseWhileRecording("resetting the alarm arrows");
        Alarms = AlarmState.None;
        return Task.CompletedTask;
    }

    public Task<int> ReadStoredSampleCountAsync(CancellationToken ct = default) => Task.FromResult(StoredCount);

    /// <summary>
    /// Modbus-like: the one recording, timed from the current start time and interval
    /// (<see cref="Recording.TimesReconstructed"/>), as <see cref="LoggerDevice.ListRecordingsAsync"/>.
    /// XML-like: every recording with its own start, interval and events.
    /// </summary>
    public Task<IReadOnlyList<Recording>> ListRecordingsAsync(CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<Recording>>(Listed().Select(x => x.Recording).ToList());

    public async IAsyncEnumerable<Sample> DownloadAsync(
        IProgress<DownloadProgress>? progress = null, [EnumeratorCancellation] CancellationToken ct = default)
    {
        int total = StoredCount, read = 0;
        foreach (var (rec, stored) in Listed())
            foreach (var s in SamplesOf(rec, stored, 1, rec.SampleCount))
            {
                ct.ThrowIfCancellationRequested();
                yield return s;
                if (++read % 62 == 0 || read == total) progress?.Report(new DownloadProgress(read, total));
            }
        await Task.CompletedTask.ConfigureAwait(false);
    }

    public CaptureEstimate EstimateCapture(LoggingConfig config, int storedSamples)
        => Model.CaptureEstimate.For(Profile.MaxSamples, config, storedSamples);

    public IStartModeFeature? StartMode { get; }
    public ITriggerFeature? Triggers { get; }
    public IMemoryFullFeature? MemoryFull { get; }
    public IPartialDownloadFeature? PartialDownload { get; }
    public ICaptureEstimateFeature? CaptureEstimate { get; }
    public IOffsetCalibrationFeature? OffsetCalibration { get; }
    public IDisplayMinMaxFeature? DisplayMinMax { get; }
    public IEraseFeature? Erase { get; }
    public ILowBatteryFeature? LowBattery { get; }
    public IRawAccessFeature? RawAccess => null;

    public ValueTask DisposeAsync()
    {
        IsConnected = false;
        return ValueTask.CompletedTask;
    }

    // ---- recording rules ----

    private int StoredCount => _recordings.Sum(r => r.Values.Count);

    /// <summary>The next start or stop at a set time after the clock and not after <paramref name="limit"/>.</summary>
    private (DateTime At, bool Start)? NextEvent(DateTime limit)
    {
        bool InWindow(DateTime? at) => at is { } t && t > _clock && t <= limit;
        if (_running is null)
        {
            DateTime? start = IsXml
                ? _triggers.Start.HasFlag(StartTriggers.Clock) ? _triggers.StartTime : null
                : _startMode == Model.StartMode.Scheduled ? _startTime : null;
            return InWindow(start) ? (start!.Value, true) : null;
        }
        DateTime? stop = IsXml && _triggers.Stop.HasFlag(StopTriggers.Clock) ? _triggers.StopTime : null;
        return InWindow(stop) ? (stop!.Value, false) : null;
    }

    /// <summary>
    /// A new recording, sample 1 at <paramref name="start"/>; the alarm arrows clear. Modbus-like:
    /// the memory empties and the start time is set (regs 5–8). XML-like: added after the others.
    /// </summary>
    private void Begin(DateTime start, RecordingEvent by)
    {
        if (IsXml && StoredCount >= Profile.MaxSamples) return;
        if (!IsXml)
        {
            _recordings.Clear();
            _startTime = start;
        }
        _running = new Stored { Start = start, Interval = _interval, StartedBy = by };
        _recordings.Add(_running);
        Alarms = AlarmState.None;
        RecordDue(_clock);
    }

    private void End(RecordingEvent by)
    {
        if (_running is null) return;
        _running.StoppedBy = by;
        _running = null;
    }

    /// <summary>
    /// The samples due up to <paramref name="time"/>. When the memory is full: Modbus-like, stop or
    /// overwrite the oldest (by the memory-full setting, as the mock); XML-like, stop.
    /// </summary>
    private void RecordDue(DateTime time)
    {
        if (_running is not { } r || time < r.Start || r.Interval <= TimeSpan.Zero) return;
        long due = (time - r.Start).Ticks / r.Interval.Ticks + 1;
        long recorded = r.Values.Count + r.Overwritten;
        if (due <= recorded) return;
        int capacity = Profile.MaxSamples;
        if (IsXml || _memoryFull == MemoryFullPolicy.Stop)
        {
            long add = Math.Min(due - recorded, Math.Max(0, capacity - StoredCount));
            for (long n = recorded; n < recorded + add; n++) r.Values.Add(MeasureAt(r.Start + r.Interval * n));
            if (StoredCount >= capacity) End(RecordingEvent.MemoryFull);
            return;
        }
        if (due - recorded > capacity)
        {
            // More than a memory's worth: only the last `capacity` samples survive.
            r.Overwritten += r.Values.Count + (due - recorded - capacity);
            r.Values.Clear();
            recorded = due - capacity;
        }
        for (long n = recorded; n < due; n++) r.Values.Add(MeasureAt(r.Start + r.Interval * n));
        int excess = r.Values.Count - capacity;
        if (excess > 0)
        {
            r.Values.RemoveRange(0, excess);
            r.Overwritten += excess;
        }
    }

    private (float Temp, float? Hum) MeasureAt(DateTime time)
    {
        var (t, h) = Measure?.Invoke(time) ?? (Temperature, Humidity);
        return (t, HasHumidity ? h : null);
    }

    /// <summary>The recordings as listed, each with what is stored for it.</summary>
    private IEnumerable<(Recording Recording, Stored Stored)> Listed()
    {
        var channels = HasHumidity ? Channels.Temperature | Channels.Humidity : Channels.Temperature;
        if (!IsXml)
        {
            if (_recordings is not [var only] || only.Values.Count == 0) yield break;
            var startedBy = _startMode switch
            {
                Model.StartMode.Button => RecordingEvent.Button,
                Model.StartMode.FromComputer => RecordingEvent.Computer,
                Model.StartMode.Scheduled => RecordingEvent.Clock,
                _ => RecordingEvent.Unknown,
            };
            yield return (new Recording(1, _startTime, _interval, channels, startedBy,
                _running is null ? RecordingEvent.Unknown : RecordingEvent.StillRecording,
                only.Values.Count, TimesReconstructed: true), only);
            yield break;
        }
        int number = 0;
        foreach (var r in _recordings.Where(r => r.Values.Count > 0))
            yield return (new Recording(++number, r.Start, r.Interval, channels, r.StartedBy, r.StoppedBy,
                r.Values.Count, TimesReconstructed: false), r);
    }

    /// <summary>Positions <paramref name="first"/>…<paramref name="last"/> (1-based) of a listed recording, timed as listed.</summary>
    private static IEnumerable<Sample> SamplesOf(Recording rec, Stored stored, int first, int last)
    {
        for (int i = first; i <= last; i++)
        {
            var (t, h) = stored.Values[i - 1];
            yield return new Sample(rec.Number, i, rec.Start + rec.Interval * (i - 1), t, h);
        }
    }

    private void RequireModbus(string what)
    {
        if (IsXml) throw new NotSupportedException($"This logger has no {what}.");
    }

    private void RefuseWhileRecording(string what)
    {
        if (_running is not null)
            throw new InvalidOperationException($"Recording is running; stop it before {what}.");
    }

    // ---- features ----

    private sealed class StartModeFeature(FakeLoggerDevice d) : IStartModeFeature
    {
        public async Task<StartSetting> ReadAsync(CancellationToken ct = default)
        {
            var c = await d.ReadLoggingConfigAsync(ct).ConfigureAwait(false);
            return new StartSetting(c.StartMode, c.ScheduledStart);
        }

        public Task SetAsync(Model.StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default)
            => d.SetStartAsync(mode, scheduledStart, ct);
    }

    private sealed class MemoryFullFeature(FakeLoggerDevice d) : IMemoryFullFeature
    {
        public Task<MemoryFullPolicy> ReadAsync(CancellationToken ct = default) => Task.FromResult(d._memoryFull);
        public Task SetAsync(MemoryFullPolicy policy, CancellationToken ct = default) => d.SetMemoryFullPolicyAsync(policy, ct);
    }

    private sealed class PartialDownloadFeature(FakeLoggerDevice d) : IPartialDownloadFeature
    {
        public Task<DownloadPlan> ReadPlanAsync(CancellationToken ct = default)
            => Task.FromResult(new DownloadPlan(d.StoredCount, d._startTime, d._interval));

        public async IAsyncEnumerable<Sample> DownloadAsync(
            SampleRange range, IProgress<DownloadProgress>? progress = null, [EnumeratorCancellation] CancellationToken ct = default)
        {
            foreach (var (rec, stored) in d.Listed())
            {
                int first = Math.Max(1, range.First), last = Math.Min(rec.SampleCount, range.Last);
                int total = Math.Max(0, last - first + 1), read = 0;
                foreach (var s in SamplesOf(rec, stored, first, last))
                {
                    ct.ThrowIfCancellationRequested();
                    yield return s;
                    if (++read % 62 == 0 || read == total) progress?.Report(new DownloadProgress(read, total));
                }
            }
            await Task.CompletedTask.ConfigureAwait(false);
        }
    }

    private sealed class CaptureEstimateFeature(FakeLoggerDevice d) : ICaptureEstimateFeature
    {
        public Model.CaptureEstimate Estimate(LoggingConfig config, int storedSamples) => d.EstimateCapture(config, storedSamples);
    }

    private sealed class OffsetCalibrationFeature(FakeLoggerDevice d) : IOffsetCalibrationFeature
    {
        public Task<Calibration> ReadAsync(CancellationToken ct = default) => d.ReadCalibrationAsync(ct);
        public Task SetAsync(Calibration calibration, CancellationToken ct = default) => d.SetCalibrationAsync(calibration, ct);
        public Task UnsetAsync(CancellationToken ct = default) => d.UnsetCalibrationAsync(ct);
    }

    private sealed class TriggerFeature(FakeLoggerDevice d) : ITriggerFeature
    {
        public Task<TriggerSetting> ReadAsync(CancellationToken ct = default) => Task.FromResult(d._triggers);

        public Task SetAsync(TriggerSetting setting, CancellationToken ct = default)
        {
            if (setting.Start.HasFlag(StartTriggers.Clock) && setting.StartTime is null)
                throw new ArgumentException("The clock start trigger needs a start time.", nameof(setting));
            if (setting.Stop.HasFlag(StopTriggers.Clock) && setting.StopTime is null)
                throw new ArgumentException("The clock stop trigger needs a stop time.", nameof(setting));
            d._triggers = setting;
            return Task.CompletedTask;
        }
    }

    private sealed class DisplayMinMaxFeature(FakeLoggerDevice d) : IDisplayMinMaxFeature
    {
        public Task<MinMaxValues> ReadAsync(CancellationToken ct = default)
        {
            var (t, h) = d.MeasureAt(d._clock);
            return Task.FromResult(d.DisplayValues ?? new MinMaxValues(t, t, h, h));
        }
    }

    private sealed class EraseFeature(FakeLoggerDevice d) : IEraseFeature
    {
        public Task EraseAsync(CancellationToken ct = default)
        {
            d.RefuseWhileRecording("erasing the memory");
            d._recordings.Clear();
            return Task.CompletedTask;
        }
    }

    private sealed class LowBatteryFeature(FakeLoggerDevice d) : ILowBatteryFeature
    {
        public Task<bool> ReadAsync(CancellationToken ct = default) => Task.FromResult(d.BatteryLow);

        public Task ClearAsync(CancellationToken ct = default)
        {
            d.BatteryLow = false;
            return Task.CompletedTask;
        }
    }
}
