using System.Globalization;
using TermioLog.Hal.Model;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Devices;

/// <summary>
/// The <see cref="DeviceProfile"/> of an XML-line logger (docs/hal-split.md, "Profile and features"):
/// from what the logger says where it says it (the sensors in its tree, its converters' precision,
/// the <c>min</c> / <c>max</c> props of the interval and the alarm limits, <c>free_records</c>), and
/// a default, roughly a TERMIO-1, for the rest. The TERMIOPLUS lists no converters and no interval
/// limits, only a step (docs/xml-protocol.md § 4).
/// </summary>
public static class XmlProfile
{
    /// <summary>The paths the profile and the device read (LogSoft's, docs/xml-protocol.md § 4).</summary>
    public static class Paths
    {
        public const string Serial = "devinfo/device/sn";
        public const string Firmware = "devinfo/device/fwver";
        public const string Model = "devinfo/device/model";
        /// <summary>How many records the memory has (not how many are used), and the values in each.</summary>
        public const string RecordCount = "devinfo/logger/reccnt", RecordSize = "devinfo/logger/recsize";
        public const string LogMode = "config/logger/logmode";
        public const string Name = "config/device/name";
        public const string Interval = "config/logger/logduration";
        public const string StartTime = "config/logger/start_time";
        public const string StopTime = "config/logger/stop_time";
        public const string StartButton = "config/logger/start_triggers/btn";
        public const string StartClock = "config/logger/start_triggers/rtc";
        public const string StartPowerOn = "config/logger/start_triggers/devon";
        public const string StopButton = "config/logger/stop_triggers/btn";
        public const string StopClock = "config/logger/stop_triggers/rtc";
        public const string Clock = "status/device/time";
        public const string LowBattery = "status/device/alarm/lobatt_detected";
        public const string State = "status/logger/state";
        public const string FreeRecords = "status/logger/free_records";

        /// <summary>0 always off, 1 blink on an alarm.</summary>
        public const string LedMode = "config/device/led_mode";

        /// <summary><c>config/sensorN/alarm/min|max|mode</c>: sensor 0 temperature, 1 humidity.</summary>
        public static string Alarm(int sensor, string which) => $"config/sensor{sensor}/alarm/{which}";

        /// <summary><c>status/sensorN/alarm/min|max</c>: the latched alarm, below min / above max.</summary>
        public static string AlarmFlag(int sensor, string which) => $"status/sensor{sensor}/alarm/{which}";

        /// <summary><c>status/sensorN/value/aktual|min|max</c>: the live value and the display's MIN / MAX.</summary>
        public static string Value(int sensor, string which) => $"status/sensor{sensor}/value/{which}";
    }

    /// <summary><c>status/logger/state</c>: Stopped, Waiting event, Running, Problem: Full (LogSoft).</summary>
    public const int StateRunning = 2;

    /// <summary>
    /// The profile used where the logger does not say: roughly a TERMIO-1 (docs/xml-protocol.md). The
    /// live refresh is a guess; the name length and the longest interval are the TERMIOPLUS's (it took
    /// 30 days and refused 365).
    /// </summary>
    public static DeviceProfile Default(bool hasHumidity) => new(
        Line: LoggerLine.Xml,
        Channels: hasHumidity ? Channels.Temperature | Channels.Humidity : Channels.Temperature,
        TemperatureResolution: 0.1f, // a TERMIOPLUS has no converters and shows tenths
        HumidityResolution: hasHumidity ? 0.1f : null,
        MinInterval: TimeSpan.FromSeconds(1),
        MaxInterval: TimeSpan.FromDays(30),
        TemperatureThresholds: new ValueRange(-100f, 300f),
        HumidityThresholds: hasHumidity ? new ValueRange(0f, 100f) : null,
        NameMaxBytes: 31,
        Battery: BatteryKind.LowFlag,
        LiveRefresh: TimeSpan.FromSeconds(0.5),
        MaxSamples: hasHumidity ? 16000 : 32000,
        MultipleRecordings: true);

    /// <summary>
    /// A humidity sensor: <c>sensor1</c>'s live value in the tree. Not the converters: the
    /// configuration may list one for a sensor the model lacks ❓.
    /// </summary>
    public static bool HasHumidity(InfoTree tree) => tree[Paths.Value(1, "aktual")] is not null;

    public static DeviceProfile For(InfoTree tree, LoggerConfiguration? conf)
    {
        bool hum = HasHumidity(tree);
        var p = Default(hum);
        var step = DurationProp(tree, Paths.Interval, "step");
        int perRecord = SamplesPerRecord(tree, hum);
        return p with
        {
            TemperatureResolution = Resolution(conf, "sensor0") ?? p.TemperatureResolution,
            HumidityResolution = hum ? Resolution(conf, "sensor1") ?? p.HumidityResolution : null,
            MinInterval = DurationProp(tree, Paths.Interval, "min") ?? step ?? p.MinInterval,
            MaxInterval = DurationProp(tree, Paths.Interval, "max") ?? p.MaxInterval,
            TemperatureThresholds = Limits(tree, 0) ?? p.TemperatureThresholds,
            HumidityThresholds = hum ? Limits(tree, 1) ?? p.HumidityThresholds : null,
            IntervalStep = step ?? p.IntervalStep,
            NameMaxBytes = int.TryParse(tree[Paths.Name]?.Props.GetValueOrDefault("max"), NumberStyles.None, CultureInfo.InvariantCulture, out int name) && name > 0 ? name : p.NameMaxBytes,
            // A logger with a coarse step measures once per step, on its clock's multiples of it,
            // also while recording at a longer interval (TERMIOPLUS: at :00, :15, :30, :45).
            LiveRefresh = step > TimeSpan.FromSeconds(1) ? step.Value : p.LiveRefresh,
            SamplesPerRecord = perRecord,
            MaxSamples = tree.Int(Paths.RecordCount) is > 0 and { } records ? records * perRecord : p.MaxSamples,
        };
    }

    /// <summary><c>recsize</c> counts values: a sample with humidity takes two. One sample per record when the tree does not say.</summary>
    public static int SamplesPerRecord(InfoTree tree, bool humidity) =>
        Math.Max(1, (tree.Int(Paths.RecordSize) ?? 1) / (humidity ? 2 : 1));

    /// <summary>
    /// The samples stored, at most: the used records (<c>reccnt</c> − <c>free_records</c>) full. Each
    /// recording starts a record of its own; the exact count is only in the data file. Null when the
    /// tree does not say.
    /// </summary>
    public static int? StoredSamples(InfoTree tree, bool humidity) =>
        tree.Int(Paths.RecordCount) is { } all && tree.Int(Paths.FreeRecords) is { } free
            ? Math.Max(0, all - free) * SamplesPerRecord(tree, humidity)
            : null;

    /// <summary>The converter's first unit: <c>precision</c> decimals → 10^−precision.</summary>
    private static float? Resolution(LoggerConfiguration? conf, string sensor) =>
        conf?.Converters.GetValueOrDefault(sensor) is [var unit, ..] && unit.Precision is >= 0 and <= 6
            ? MathF.Pow(10, -unit.Precision)
            : null;

    /// <summary>A threshold's <c>min</c> / <c>max</c> props (raw thousandths), from the lower limit's var.</summary>
    private static ValueRange? Limits(InfoTree tree, int sensor)
    {
        var props = tree[Paths.Alarm(sensor, "min")]?.Props ?? tree[Paths.Alarm(sensor, "max")]?.Props;
        if (props is null) return null;
        static float? Raw(IReadOnlyDictionary<string, string> props, string name) =>
            int.TryParse(props.GetValueOrDefault(name), NumberStyles.Integer, CultureInfo.InvariantCulture, out int v) ? v / 1000f : null;
        return Raw(props, "min") is { } min && Raw(props, "max") is { } max && min <= max ? new ValueRange(min, max) : null;
    }

    /// <summary>A duration prop with parts (<c>min/days</c>, <c>min/hours</c>…); null when it has none.</summary>
    private static TimeSpan? DurationProp(InfoTree tree, string path, string prop)
    {
        var props = tree[path]?.Props;
        if (props is null || !props.Keys.Any(k => k.StartsWith(prop + "/", StringComparison.Ordinal))) return null;
        int Part(string name) =>
            int.TryParse(props.GetValueOrDefault($"{prop}/{name}"), NumberStyles.Integer, CultureInfo.InvariantCulture, out int v) ? v : 0;
        var span = new TimeSpan(Part("days"), Part("hours"), Part("mins"), Part("secs"), Part("msecs"));
        return span > TimeSpan.Zero ? span : null;
    }

    /// <summary>
    /// The firmware version as <see cref="DeviceInfo.FirmwareVersion"/>: <c>1.42</c> → major in the high
    /// byte, minor in the low (shown "1:42"); 0 when it is not two numbers. Three parts are the same
    /// version with a dot more, as LogSoft reads it (without the dots): <c>1.4.2</c> = <c>1.42</c>.
    /// </summary>
    public static ushort Firmware(string? text)
    {
        var parts = (text ?? "").Split('.');
        if (parts is [_, { Length: 1 }, { Length: 1 }]) parts = [parts[0], parts[1] + parts[2]];
        return parts.Length == 2
            && byte.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out byte hi)
            && byte.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out byte lo)
            ? (ushort)(hi << 8 | lo)
            : (ushort)0;
    }
}
