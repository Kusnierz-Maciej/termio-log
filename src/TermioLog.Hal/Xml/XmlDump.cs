using System.Diagnostics;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Xml;

/// <summary>
/// The read-only dump of an XML-line logger (roadmap Phase 2, for the first session with the
/// new loggers): only the commands that read, each reply kept as the bytes that came, its text,
/// and whether our parsers read it. Written as one JSON file (<see cref="ToJson"/>), the same
/// format as web/src/hal/xml-dump.ts. Nothing that changes the logger can be sent through it.
/// </summary>
public static class XmlDump
{
    public const string Format = "termiolog-xml-dump";
    public const int FormatVersion = 1;

    /// <summary>
    /// The commands a dump may send, in the order it sends them: <c>c</c> configuration, <c>a</c>
    /// tree, <c>d</c> changing values, <c>X</c> errors, <c>x</c> status report, <c>f</c> recorded
    /// data (last, as the longest). All only read (docs/xml-protocol.md § 2).
    /// </summary>
    public static readonly IReadOnlyList<char> Allowed = ['c', 'a', 'd', 'X', 'x', 'f'];

    /// <summary>
    /// The commands to send: all <see cref="Allowed"/> when <paramref name="only"/> is empty, else
    /// its letters (commas and spaces ignored) in the dump's order. Any other letter is refused.
    /// </summary>
    public static IReadOnlyList<char> Commands(string? only)
    {
        if (string.IsNullOrWhiteSpace(only)) return Allowed;
        var asked = only.Where(c => c is not (',' or ' ')).ToHashSet();
        var refused = asked.Where(c => !Allowed.Contains(c)).ToList();
        if (refused.Count > 0)
            throw new ArgumentException(
                $"A dump only reads: {string.Join(' ', Allowed)}. Refused: {string.Join(' ', refused)}" +
                (refused.Any(XmodemCommandClient.Forbidden.Contains) ? " (changes or harms the logger)." : "."));
        return Allowed.Where(asked.Contains).ToList();
    }

    /// <summary>
    /// Sends one command and keeps its reply. A refusal (<c>E</c>), a timeout or a broken transfer is
    /// recorded, not thrown, so the dump goes on; cancelling stops it.
    /// </summary>
    public static XmlDumpReply Read(XmodemCommandClient client, char command, IProgress<int>? blocks = null, CancellationToken ct = default)
    {
        if (!Allowed.Contains(command))
            throw new ArgumentException($"'{command}' is not a command a dump sends.", nameof(command));
        var clock = Stopwatch.StartNew();
        try
        {
            bool file = XmodemCommandClient.FileCommands.Contains(command);
            byte[] raw = file ? client.ReadFile(command, blocks, ct) : client.ReadTextBytes(command, ct);
            string text = file ? XmodemCommandClient.PayloadText(raw) : Encoding.UTF8.GetString(raw);
            return new(command, true, null, clock.Elapsed, raw, text, Check(command, text));
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception e)
        {
            return new(command, false, e.Message, clock.Elapsed, [], "", null);
        }
    }

    /// <summary>What our parsers make of a reply's text, in a few words; why not, if they cannot read it.</summary>
    public static string? Check(char command, string text)
    {
        try
        {
            switch (command)
            {
                case 'c':
                    var conf = LoggerConfiguration.Parse(text);
                    return $"configuration: {Count(conf.Converters.Count, "converter")} ({string.Join(", ", conf.Converters.Keys)}), " +
                           $"{Count(conf.Commands.Count, "command")} ({string.Join(' ', conf.Commands.Select(c => c.Call))})";
                case 'a' or 'd':
                    var tree = InfoTree.Parse(text);
                    return $"{(command == 'a' ? "tree" : "changes")}: {Count(tree.Vars.Count, "value")}, {tree.Vars.Values.Count(v => v.Locked)} locked";
                case 'f':
                    var files = DataFile.Parse(text);
                    return $"data: {Count(files.Count, "recording")}, {Count(files.Sum(f => f.SampleCount), "sample")}";
                case 'X':
                    var errors = ErrorsFile.Parse(text);
                    return errors.Count == 0 ? "errors: none" : $"errors: {string.Join(", ", errors.Select(e => $"{e.Module} {e.Value}"))}";
                default:
                    return null; // x: its form is not known yet
            }
        }
        catch (XmlFileException e)
        {
            return $"not read: {e.Message}";
        }
    }

    private static string Count(int n, string what) => $"{n} {what}{(n == 1 ? "" : "s")}";

    /// <summary>
    /// The dump as JSON: header, device, then every reply with its text and its bytes in base64.
    /// The XML stays readable (no \u003C for &lt;): the file is data, never put into a page.
    /// </summary>
    public static string ToJson(XmlDumpReport report)
    {
        using var buffer = new MemoryStream();
        using (var w = new Utf8JsonWriter(buffer, new JsonWriterOptions { Indented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            w.WriteStartObject();
            w.WriteString("format", Format);
            w.WriteNumber("version", FormatVersion);
            w.WriteString("tool", report.Tool);
            w.WriteString("taken", report.Taken.ToString("yyyy-MM-dd'T'HH:mm:ss"));
            w.WriteStartObject("device");
            w.WriteString("transport", report.Device.Transport);
            if (report.Device.UartSettings is { } u)
            {
                w.WriteStartObject("uartSettings");
                w.WriteNumber("flowControl", u.FlowControl);
                w.WriteNumber("baudRate", u.BaudRate);
                w.WriteNumber("dataBits", u.DataBits);
                w.WriteNumber("parity", u.Parity);
                w.WriteNumber("stopBits", u.StopBits);
                w.WriteNumber("breaking", u.Breaking);
                w.WriteEndObject();
            }
            else w.WriteNull("uartSettings");
            if (report.Device.UartSetupConfirmed is { } confirmed) w.WriteBoolean("uartSetupConfirmed", confirmed);
            else w.WriteNull("uartSetupConfirmed");
            w.WriteEndObject();
            w.WriteStartArray("replies");
            foreach (var r in report.Replies)
            {
                w.WriteStartObject();
                w.WriteString("command", r.Command.ToString());
                w.WriteBoolean("ok", r.Ok);
                w.WriteString("error", r.Error);
                w.WriteNumber("ms", (long)r.Elapsed.TotalMilliseconds);
                w.WriteNumber("bytes", r.Raw.Length);
                w.WriteString("check", r.Check);
                w.WriteString("text", r.Text);
                w.WriteBase64String("raw", r.Raw);
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.ToArray()) + "\n";
    }
}

/// <summary>One command's reply: the bytes as they came (a file's blocks with their padding), its text, our parsers' check.</summary>
public sealed record XmlDumpReply(char Command, bool Ok, string? Error, TimeSpan Elapsed, byte[] Raw, string Text, string? Check);

/// <summary>How the logger was reached: the transport, and the FT260's UART settings read back (null when not known).</summary>
public sealed record XmlDumpDevice(string Transport, Ft260UartSettings? UartSettings, bool? UartSetupConfirmed);

/// <summary>A whole dump. <paramref name="Taken"/> is the computer's time, for the record only.</summary>
public sealed record XmlDumpReport(string Tool, DateTime Taken, XmlDumpDevice Device, IReadOnlyList<XmlDumpReply> Replies);
