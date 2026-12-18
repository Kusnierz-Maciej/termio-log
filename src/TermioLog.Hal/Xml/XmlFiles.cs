using System.Globalization;
using System.Xml;
using System.Xml.Linq;
using TermioLog.Hal.Model;

namespace TermioLog.Hal.Xml;

// The XML line's files (docs/xml-protocol.md § 4), read as LogSoft reads them: the configuration
// (`c`, <tploggerconf>), the info tree (`a` whole, `d` changing values, <tploggerdata>), the
// recorded data (`f`, <files>) and the errors (`X`, <errors>). Checked on a TERMIOPLUS's files
// (testdata/xml-termioplus-1301126); other models may differ.

/// <summary>A malformed file from the logger.</summary>
public sealed class XmlFileException(string message, Exception? inner = null) : Exception(message, inner);

internal static class XmlText
{
    public static XElement Root(string xml, string expected)
    {
        XElement root;
        try
        {
            root = XElement.Parse(xml);
        }
        catch (XmlException ex)
        {
            throw new XmlFileException($"Not XML: {ex.Message}", ex);
        }
        if (root.Name.LocalName != expected)
            throw new XmlFileException($"Expected <{expected}>, found <{root.Name.LocalName}>.");
        return root;
    }

    /// <summary>
    /// A child element's text, an attribute of that name (the vendor's examples use both), or a
    /// <c>&lt;prop name="…"&gt;</c> (a Termio-2's converters).
    /// </summary>
    public static string? Field(XElement e, string name) =>
        e.Element(name)?.Value.Trim() ?? e.Attribute(name)?.Value.Trim()
        ?? e.Elements("prop").FirstOrDefault(p => p.Attribute("name")?.Value == name)?.Value.Trim();

    public static int Int(XElement e, string name, string what)
    {
        string? text = Field(e, name);
        return int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out int v)
            ? v
            : throw new XmlFileException($"{what}: <{name}> is \"{text}\", not a whole number.");
    }

    /// <summary>
    /// Device time from <c>year month day hour min sec</c>; the month is 1–12 as LogSoft reads it
    /// (the vendor's 2012 document says 0–11).
    /// </summary>
    public static DateTime Time(XElement e, string what)
    {
        try
        {
            return new DateTime(Int(e, "year", what), Int(e, "month", what), Int(e, "day", what),
                Int(e, "hour", what), Int(e, "min", what), Int(e, "sec", what));
        }
        catch (ArgumentOutOfRangeException ex)
        {
            throw new XmlFileException($"{what}: not a valid date and time.", ex);
        }
    }

    /// <summary>A span from <c>days hours mins secs msecs</c>.</summary>
    public static TimeSpan Duration(XElement e, string what) =>
        new(Int(e, "days", what), Int(e, "hours", what), Int(e, "mins", what), Int(e, "secs", what), Int(e, "msecs", what));
}

// ---- configuration (c) --------------------------------------------------------------------------

/// <summary>
/// One unit of a sensor's converter: display value = (raw × <see cref="Mul"/> + <see cref="Offset"/>) /
/// <see cref="Div"/>, shown with <see cref="Precision"/> decimals (vendor document; LogSoft ignores
/// the converters and divides by 1000).
/// </summary>
public sealed record XmlUnit(string Unit, int Precision, int Mul, int Div, int Offset)
{
    public double Apply(int raw) => ((double)raw * Mul + Offset) / Div;
}

/// <summary>A command the logger lists: its letter, name, type (system / user) and texts.</summary>
public sealed record XmlCommandInfo(char Call, string Name, string Type, string? Description, string? Warning);

/// <summary>The configuration file (<c>c</c>): each sensor's converter and the command list.</summary>
public sealed record LoggerConfiguration(IReadOnlyDictionary<string, IReadOnlyList<XmlUnit>> Converters, IReadOnlyList<XmlCommandInfo> Commands)
{
    /// <summary>The command with this name (the vendor: find commands by name, only <c>c</c> is fixed).</summary>
    public XmlCommandInfo? Command(string name) => Commands.FirstOrDefault(c => string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase));

    public static LoggerConfiguration Parse(string xml)
    {
        var root = XmlText.Root(xml, "tploggerconf");
        var converters = new Dictionary<string, IReadOnlyList<XmlUnit>>();
        foreach (var conv in root.Element("units")?.Elements("converter") ?? [])
        {
            string sensor = conv.Attribute("name")?.Value ?? throw new XmlFileException("A <converter> without a name.");
            converters[sensor] = [.. conv.Elements("i").Select(i => new XmlUnit(
                XmlText.Field(i, "unit") ?? "",
                XmlText.Int(i, "precision", sensor), XmlText.Int(i, "mul", sensor), XmlText.Int(i, "div", sensor), XmlText.Int(i, "offset", sensor)))];
        }
        var commands = new List<XmlCommandInfo>();
        foreach (var cmd in root.Element("commands")?.Elements("cmd") ?? [])
        {
            string call = XmlText.Field(cmd, "call") ?? "";
            if (call.Length != 1) throw new XmlFileException($"A command's call is \"{call}\", not one letter.");
            commands.Add(new XmlCommandInfo(call[0], XmlText.Field(cmd, "name") ?? "", XmlText.Field(cmd, "type") ?? "",
                XmlText.Field(cmd, "desc"), XmlText.Field(cmd, "warning")));
        }
        return new LoggerConfiguration(converters, commands);
    }
}

// ---- info tree (a, d) ---------------------------------------------------------------------------

/// <summary>One option of an enum: the number the logger keeps and its name.</summary>
public sealed record EnumOption(int Value, string Name);

/// <summary>
/// One value of the info tree: its path (<c>config/device/name</c>), type and text, the parts of a
/// date, time or duration (<c>year</c>, <c>days</c>…), an enum's options, and its props
/// (<c>locked</c>, <c>min</c>, <c>max</c>, <c>step</c>; a prop with parts, like a duration's
/// step, keeps them as <c>step/secs</c>). <see cref="Locked"/>: its own or an ancestor node's
/// <c>locked</c> prop is true.
/// </summary>
public sealed record TreeVar(
    string Path,
    string Type,
    string Text,
    IReadOnlyDictionary<string, string> Parts,
    IReadOnlyList<EnumOption> Options,
    IReadOnlyDictionary<string, string> Props,
    bool Locked);

/// <summary>
/// The info tree (<c>a</c>), or its changing values (<c>d</c>, <see cref="With"/>), with typed
/// reads by path. A read of a missing path is null; a value of the wrong form is an error.
/// </summary>
public sealed class InfoTree
{
    private readonly Dictionary<string, TreeVar> _vars;
    /// <summary>The root element's attributes, sent back with a change as LogSoft does.</summary>
    private readonly XAttribute[] _rootAttributes;

    private InfoTree(Dictionary<string, TreeVar> vars, XAttribute[] rootAttributes)
    {
        _vars = vars;
        _rootAttributes = rootAttributes;
    }

    public IReadOnlyDictionary<string, TreeVar> Vars => _vars;

    public TreeVar? this[string path] => _vars.GetValueOrDefault(path);

    public static InfoTree Parse(string xml)
    {
        var root = XmlText.Root(xml, "tploggerdata");
        var vars = new Dictionary<string, TreeVar>();
        Walk(root, "", ancestorLocked: false, vars);
        return new InfoTree(vars, [.. root.Attributes()]);
    }

    private static void Walk(XElement parent, string prefix, bool ancestorLocked, Dictionary<string, TreeVar> vars)
    {
        foreach (var e in parent.Elements())
        {
            string? name = e.Attribute("name")?.Value;
            if (name is null) continue;
            string path = prefix.Length == 0 ? name : $"{prefix}/{name}";
            bool locked = ancestorLocked || IsTrue(Props(e).GetValueOrDefault("locked"));
            if (e.Name.LocalName == "node") Walk(e, path, locked, vars);
            else if (e.Name.LocalName == "var") vars[path] = Var(e, path, locked);
        }
    }

    private static TreeVar Var(XElement e, string path, bool locked)
    {
        string type = e.Attribute("type")?.Value ?? "";
        // The value is the var's own text (LogSoft: its last child), after any props and options.
        string text = string.Concat(e.Nodes().OfType<XText>().Select(t => t.Value)).Trim();
        var parts = new Dictionary<string, string>();
        foreach (var part in e.Elements().Where(p => p.Name.LocalName is not ("prop" or "i")))
            parts[part.Name.LocalName] = part.Value.Trim();
        var options = e.Elements("i")
            .Select(i => int.TryParse(i.Attribute("value")?.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int v)
                ? new EnumOption(v, i.Attribute("name")?.Value ?? "")
                : throw new XmlFileException($"{path}: an option without a numeric value."))
            .ToList();
        return new TreeVar(path, type, text, parts, options, Props(e), locked);
    }

    private static Dictionary<string, string> Props(XElement e)
    {
        var props = new Dictionary<string, string>();
        foreach (var p in e.Elements("prop"))
        {
            string? name = p.Attribute("name")?.Value;
            if (name is null) continue;
            if (p.HasElements)
                foreach (var part in p.Elements()) props[$"{name}/{part.Name.LocalName}"] = part.Value.Trim();
            else props[name] = p.Value.Trim();
        }
        return props;
    }

    /// <summary>This tree with the values of <paramref name="changes"/> (a <c>d</c> reply) over it.</summary>
    public InfoTree With(InfoTree changes)
    {
        var vars = new Dictionary<string, TreeVar>(_vars);
        foreach (var (path, v) in changes._vars)
            vars[path] = _vars.TryGetValue(path, out var old)
                // A d reply may leave out the props and options: keep the ones a read the whole tree gave.
                ? v with { Options = v.Options.Count > 0 ? v.Options : old.Options, Props = v.Props.Count > 0 ? v.Props : old.Props, Locked = v.Locked || old.Locked }
                : v;
        return new InfoTree(vars, _rootAttributes);
    }

    // ---- typed reads ----

    private TreeVar? Of(string path, params string[] types)
    {
        var v = this[path];
        if (v is not null && types.Length > 0 && !types.Contains(v.Type))
            throw new XmlFileException($"{path} is a {v.Type}, not a {string.Join(" or ", types)}.");
        return v;
    }

    public string? String(string path) => Of(path)?.Text;

    /// <summary><c>t true y yes 1</c> or <c>f false n no 0</c> (vendor document).</summary>
    public bool? Bool(string path)
    {
        var v = Of(path, "boolean");
        if (v is null) return null;
        if (IsTrue(v.Text)) return true;
        if (v.Text.ToLowerInvariant() is "f" or "false" or "n" or "no" or "0") return false;
        throw new XmlFileException($"{path}: \"{v.Text}\" is not a yes / no value.");
    }

    /// <summary>A whole number: <c>integer</c>, <c>inttype</c> or the raw value of a <c>convertable</c>.</summary>
    public int? Int(string path)
    {
        var v = Of(path, "integer", "inttype", "convertable");
        if (v is null) return null;
        return int.TryParse(v.Text, NumberStyles.Integer, CultureInfo.InvariantCulture, out int n)
            ? n
            : throw new XmlFileException($"{path}: \"{v.Text}\" is not a whole number.");
    }

    /// <summary>A <c>convertable</c> (or integer) value / 1000, as LogSoft shows every value (°C, %RH).</summary>
    public double? Thousandths(string path) => Int(path) / 1000.0;

    public DateTime? Time(string path)
    {
        var v = Of(path, "datetime");
        return v is null ? null : XmlText.Time(PartsElement(v), path);
    }

    public TimeSpan? Duration(string path)
    {
        var v = Of(path, "timeduration");
        return v is null ? null : XmlText.Duration(PartsElement(v), path);
    }

    /// <summary>An enum's number and the name of its option (null when the logger lists none for it).</summary>
    public (int Value, string? Name)? Enum(string path)
    {
        var v = Of(path, "enum");
        if (v is null) return null;
        if (!int.TryParse(v.Text, NumberStyles.Integer, CultureInfo.InvariantCulture, out int n))
            throw new XmlFileException($"{path}: \"{v.Text}\" is not an option number.");
        return (n, v.Options.FirstOrDefault(o => o.Value == n)?.Name);
    }

    private static XElement PartsElement(TreeVar v) => new("parts", v.Parts.Select(p => new XElement(p.Key, p.Value)));

    private static bool IsTrue(string? text) => text?.ToLowerInvariant() is "t" or "true" or "y" or "yes" or "1";

    // ---- changes (s) ----

    /// <summary>
    /// The <c>s</c> payload that sets one value: the var with its name and type under its ancestor
    /// nodes, nothing else (LogSoft <c>cSender.ChangeParametr</c>). Booleans go as <c>t</c> / <c>f</c>,
    /// dates and durations as their parts. A locked or unknown value is refused; <paramref name="evenIfLocked"/>
    /// writes a locked one anyway, for the clock: LogSoft never treats a date as locked
    /// (<c>cDateTimeParam</c>), while our <see cref="TreeVar.Locked"/> also takes the <c>status</c> node's lock.
    /// </summary>
    public string Change(string path, object value, bool evenIfLocked = false)
    {
        var v = this[path] ?? throw new ArgumentException($"{path} is not in the logger's tree.", nameof(path));
        if (v.Locked && !evenIfLocked) throw new InvalidOperationException($"{path} is locked: the logger does not take changes to it.");
        var var = new XElement("var", new XAttribute("name", path[(path.LastIndexOf('/') + 1)..]), new XAttribute("type", v.Type));
        switch (v.Type, value)
        {
            case ("boolean", bool b): var.Value = b ? "t" : "f"; break;
            case ("string", string s): var.Value = s; break;
            case ("integer" or "inttype" or "convertable", int n): var.Value = n.ToString(CultureInfo.InvariantCulture); break;
            case ("enum", int n):
                if (v.Options.Count > 0 && v.Options.All(o => o.Value != n))
                    throw new ArgumentOutOfRangeException(nameof(value), $"{path} has no option {n}.");
                var.Value = n.ToString(CultureInfo.InvariantCulture);
                break;
            case ("datetime", DateTime t):
                // LogSoft's order: year, month (1–12), day, hour, min, sec.
                var.Add(new XElement("year", t.Year), new XElement("month", t.Month), new XElement("day", t.Day),
                    new XElement("hour", t.Hour), new XElement("min", t.Minute), new XElement("sec", t.Second));
                break;
            case ("timeduration", TimeSpan d):
                // LogSoft's order: msecs, secs, mins, hours, days.
                var.Add(new XElement("msecs", d.Milliseconds), new XElement("secs", d.Seconds), new XElement("mins", d.Minutes),
                    new XElement("hours", d.Hours), new XElement("days", d.Days));
                break;
            default:
                throw new ArgumentException($"{path} is a {v.Type}; a {value.GetType().Name} does not fit it.", nameof(value));
        }
        XElement inner = var;
        var names = path.Split('/');
        for (int i = names.Length - 2; i >= 0; i--)
            inner = new XElement("node", new XAttribute("name", names[i]), inner);
        var root = new XElement("tploggerdata", _rootAttributes.Select(a => new XAttribute(a)), inner);
        return root.ToString(SaveOptions.DisableFormatting);
    }
}

// ---- recorded data (f) --------------------------------------------------------------------------

/// <summary>
/// One recording in the data file: its sensors, start, interval, the events that started and
/// stopped it (as the logger names them: <c>BTN</c>, <c>RTC</c>…), and its values: one per active
/// sensor per sample, sensor 0 first, raw (thousandths of °C or %RH).
/// </summary>
public sealed record XmlRecording(int Number, Channels Channels, DateTime Start, TimeSpan Interval, string StartEvent, string StopEvent, IReadOnlyList<int> Values)
{
    private int PerSample => Channels.HasFlag(Channels.Humidity) ? 2 : 1;

    public int SampleCount => Values.Count / PerSample;

    /// <summary>As the HAL's other recordings: the times are the logger's own, not reconstructed.</summary>
    public Recording ToRecording() => new(Number, Start, Interval, Channels,
        DataFile.Event(StartEvent), DataFile.Event(StopEvent), SampleCount, TimesReconstructed: false);

    /// <summary>The samples: sample n at start + interval × (n − 1), values / 1000 (LogSoft).</summary>
    public IEnumerable<Sample> Samples()
    {
        int per = PerSample;
        for (int n = 0; n < SampleCount; n++)
            yield return new Sample(Number, n + 1, Start + Interval * n, Values[n * per] / 1000f,
                per == 2 ? Values[n * per + 1] / 1000f : null);
    }
}

public static class DataFile
{
    /// <summary>
    /// The recordings in a data file (<c>f</c>), oldest first, numbered from 1. Each <c>data</c> is
    /// base64 of signed 32-bit values, <b>big-endian</b> (LogSoft reverses every four bytes before
    /// reading them; the vendor's document says little-endian).
    /// </summary>
    public static IReadOnlyList<XmlRecording> Parse(string xml)
    {
        var root = XmlText.Root(xml, "files");
        var list = new List<XmlRecording>();
        foreach (var file in root.Elements("file"))
        {
            int number = list.Count + 1;
            string what = $"Recording {number}";
            int sensors = XmlText.Int(file, "sensors", what);
            var channels = (Channels)(sensors & 3);
            var time = file.Element("time") ?? throw new XmlFileException($"{what}: no <time>.");
            var duration = file.Element("duration") ?? throw new XmlFileException($"{what}: no <duration>.");
            byte[] bytes;
            try
            {
                bytes = Convert.FromBase64String(file.Element("data")?.Value.Trim() ?? "");
            }
            catch (FormatException ex)
            {
                throw new XmlFileException($"{what}: <data> is not base64.", ex);
            }
            int per = channels.HasFlag(Channels.Humidity) ? 2 : 1;
            if (bytes.Length % (4 * per) != 0)
                throw new XmlFileException($"{what}: {bytes.Length} data bytes do not make whole samples of {per} value(s).");
            if (bytes.Length > 0 && !channels.HasFlag(Channels.Temperature))
                throw new XmlFileException($"{what}: samples without temperature (sensors {sensors}).");
            var values = new int[bytes.Length / 4];
            for (int i = 0; i < values.Length; i++)
                values[i] = System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(i * 4, 4));
            list.Add(new XmlRecording(number, channels, XmlText.Time(time, what), XmlText.Duration(duration, what),
                file.Element("evStart")?.Value.Trim() ?? "", file.Element("evStop")?.Value.Trim() ?? "", values));
        }
        return list;
    }

    /// <summary>
    /// The logger's event code as the HAL's <see cref="RecordingEvent"/>: <c>RTC</c> clock,
    /// <c>BTN</c> button, <c>ON</c> power-on, <c>PC</c> computer, <c>EOM</c> memory full, <c>PWR</c>
    /// power loss, <c>CONT</c> still recording; the rest (<c>WND WDT ERR NFILE</c>) unknown.
    /// </summary>
    public static RecordingEvent Event(string code) => code switch
    {
        "RTC" => RecordingEvent.Clock,
        "BTN" => RecordingEvent.Button,
        "ON" => RecordingEvent.PowerOn,
        "PC" => RecordingEvent.Computer,
        "EOM" => RecordingEvent.MemoryFull,
        "PWR" => RecordingEvent.PowerLoss,
        "CONT" => RecordingEvent.StillRecording,
        _ => RecordingEvent.Unknown,
    };

    /// <summary>A data file's <c>data</c> text for values (big-endian int32, base64): for mocks and tests.</summary>
    public static string EncodeValues(IEnumerable<int> values)
    {
        var list = values.ToList();
        var bytes = new byte[list.Count * 4];
        for (int i = 0; i < list.Count; i++)
            System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(bytes.AsSpan(i * 4, 4), list[i]);
        return Convert.ToBase64String(bytes);
    }

    /// <summary>A data file (<c>f</c>) holding recordings, as <see cref="Parse"/> reads it: for mocks and tests.</summary>
    public static string Xml(IEnumerable<XmlRecording> recordings) => new XElement("files", recordings.Select(r =>
    {
        var t = r.Start;
        int s = (int)Math.Round(r.Interval.TotalSeconds);
        return new XElement("file",
            new XElement("sensors", r.Channels.HasFlag(Channels.Humidity) ? 3 : 1),
            new XElement("time", new XElement("year", t.Year), new XElement("month", t.Month), new XElement("day", t.Day),
                new XElement("hour", t.Hour), new XElement("min", t.Minute), new XElement("sec", t.Second)),
            new XElement("duration", new XElement("days", s / 86400), new XElement("hours", s / 3600 % 24),
                new XElement("mins", s / 60 % 60), new XElement("secs", s % 60), new XElement("msecs", 0)),
            new XElement("evStart", r.StartEvent), new XElement("data", EncodeValues(r.Values)), new XElement("evStop", r.StopEvent));
    })).ToString(SaveOptions.DisableFormatting);
}

// ---- errors (X) ---------------------------------------------------------------------------------

/// <summary>
/// One module with an error (<c>X</c>): its name, the kind of value (enum or flags) and the value: the
/// error's name (<c>err</c>, e.g. <c>ERR_VARLOCKED</c>; its line and column are left out), or the
/// module's text where it has no <c>err</c>.
/// </summary>
public sealed record XmlModuleError(string Module, string Type, string Value);

public static class ErrorsFile
{
    /// <summary>The modules with an error; empty when the logger reports none.</summary>
    public static IReadOnlyList<XmlModuleError> Parse(string xml) =>
        [.. XmlText.Root(xml, "errors").Elements("module").Select(m =>
            new XmlModuleError(m.Attribute("name")?.Value ?? "", m.Attribute("type")?.Value ?? "", (m.Element("err")?.Value ?? m.Value).Trim()))];
}
