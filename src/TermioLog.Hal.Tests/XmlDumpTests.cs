using System.Text;
using System.Text.Json;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The read-only dump of an XML logger, against the byte-level mock serving the synthetic files.
/// Mirrored in web/test/xml-dump.test.ts (same JSON format).
/// </summary>
public class XmlDumpTests
{
    private static readonly XmodemOptions Fast = new() { ReplyTimeout = TimeSpan.FromMilliseconds(5), CommandRetries = 1 };

    private static List<XmlDumpReply> DumpAll(XmlMockTransport mock)
    {
        var client = new XmodemCommandClient(mock, Fast);
        return XmlDump.Allowed.Select(c => XmlDump.Read(client, c)).ToList();
    }

    [Fact]
    public void Only_reading_commands_are_sent()
    {
        Assert.Equal(['c', 'a', 'd', 'X', 'x', 'f'], XmlDump.Commands(null));
        Assert.Equal(['a', 'f'], XmlDump.Commands("f, a"));
        var e = Assert.Throws<ArgumentException>(() => XmlDump.Commands("a,D,s"));
        Assert.Contains("Refused: D s", e.Message);
        Assert.Contains("harms", e.Message);
        Assert.Throws<ArgumentException>(() => XmlDump.Read(new XmodemCommandClient(new XmlMockTransport()), 'e'));
        Assert.All(XmlDump.Allowed, c => Assert.DoesNotContain(c, XmodemCommandClient.Forbidden));
    }

    [Fact]
    public void Every_reply_is_kept_with_its_bytes_text_and_check()
    {
        var mock = XmlMockTransport.WithSamples();
        var replies = DumpAll(mock);
        Assert.Equal(XmlDump.Allowed, mock.Commands);
        Assert.All(replies, r => Assert.True(r.Ok, r.Error));
        var c = replies[0];
        Assert.Equal(0, c.Raw.Length % XmodemCommandClient.BlockData); // a file's whole blocks, padding kept
        Assert.Equal(XmodemCommandClient.PayloadText(Encoding.UTF8.GetBytes(mock.Files['c'])), c.Text); // line breaks dropped, as LogSoft
        Assert.Equal("configuration: 2 converters (sensor0, sensor1), 8 commands (c a d f R S A e)", c.Check);
        Assert.Equal("tree: 27 values, 12 locked", replies[1].Check);
        Assert.StartsWith("changes: 4 values", replies[2].Check);
        Assert.StartsWith("errors: ", replies[3].Check);
        Assert.Null(replies[4].Check); // x: form unknown
        Assert.Equal("data: 3 recordings, 7 samples", replies[5].Check);
        Assert.Equal(Encoding.UTF8.GetBytes(mock.ErrorsText), replies[3].Raw);
    }

    [Fact]
    public void A_refusal_or_an_unreadable_file_is_recorded_and_the_dump_goes_on()
    {
        var mock = XmlMockTransport.WithSamples();
        mock.Files.Remove('a');          // answered E
        mock.Files['d'] = "<files/>";    // not a tree
        var replies = DumpAll(mock);
        Assert.False(replies[1].Ok);
        Assert.NotNull(replies[1].Error);
        Assert.Empty(replies[1].Raw);
        Assert.True(replies[2].Ok);
        Assert.StartsWith("not read: ", replies[2].Check);
        Assert.True(replies[5].Ok);
    }

    [Fact]
    public void Json_holds_the_header_device_and_replies()
    {
        var replies = DumpAll(XmlMockTransport.WithSamples());
        var report = new XmlDumpReport("termiolog test", new DateTime(2026, 12, 17, 10, 30, 0),
            new XmlDumpDevice("FT260 0403:6030", Ft260.Expected(), true), replies);
        using var doc = JsonDocument.Parse(XmlDump.ToJson(report));
        var root = doc.RootElement;
        Assert.Equal("termiolog-xml-dump", root.GetProperty("format").GetString());
        Assert.Equal(1, root.GetProperty("version").GetInt32());
        Assert.Equal("2026-12-17T10:30:00", root.GetProperty("taken").GetString());
        var device = root.GetProperty("device");
        Assert.Equal(57600, device.GetProperty("uartSettings").GetProperty("baudRate").GetInt32());
        Assert.True(device.GetProperty("uartSetupConfirmed").GetBoolean());
        var first = root.GetProperty("replies")[0];
        Assert.Equal(["command", "ok", "error", "ms", "bytes", "check", "text", "raw"], first.EnumerateObject().Select(p => p.Name));
        Assert.Equal(replies[0].Raw, first.GetProperty("raw").GetBytesFromBase64());
        Assert.Equal(replies[0].Raw.Length, first.GetProperty("bytes").GetInt32());

        var noUart = XmlDump.ToJson(report with { Device = new("mock", null, null) });
        using var doc2 = JsonDocument.Parse(noUart);
        Assert.Equal(JsonValueKind.Null, doc2.RootElement.GetProperty("device").GetProperty("uartSettings").ValueKind);
    }
}
