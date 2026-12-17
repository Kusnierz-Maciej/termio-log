using System.Globalization;
using System.Text.Json;
using TermioLog.Hal.Model;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The XML line's file parsers on the shared synthetic vectors (repo testdata/xml-synthetic, also
/// read by web/test/xml-files.test.ts). The files are written from the docs and LogSoft's code,
/// not read from a logger.
/// </summary>
public class XmlFilesTests
{
    private static string File(string name) => System.IO.File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "xml-synthetic", name));

    private static readonly JsonElement Expected = JsonDocument.Parse(File("expected.json")).RootElement;

    private static DateTime Time(JsonElement e) => DateTime.Parse(e.GetString()!, CultureInfo.InvariantCulture);

    [Fact]
    public void Configuration_converters_and_commands()
    {
        var conf = LoggerConfiguration.Parse(File("conf.xml"));
        var exp = Expected.GetProperty("conf");
        foreach (var sensor in exp.GetProperty("converters").EnumerateObject())
        {
            var u = Assert.Single(conf.Converters[sensor.Name]);
            var e = sensor.Value[0];
            Assert.Equal(new XmlUnit(e.GetProperty("unit").GetString()!, e.GetProperty("precision").GetInt32(), e.GetProperty("mul").GetInt32(),
                e.GetProperty("div").GetInt32(), e.GetProperty("offset").GetInt32()), u);
        }
        Assert.Equal(4.375, conf.Converters["sensor0"][0].Apply(4375));
        Assert.Equal(exp.GetProperty("commands").EnumerateArray().Select(c => (c[0].GetString()![0], c[1].GetString()!)),
            conf.Commands.Select(c => (c.Call, c.Name)));
        Assert.Equal(exp.GetProperty("eraseWarning").GetString(), conf.Command("ERASE")?.Warning);
        Assert.Null(conf.Command("format"));
    }

    [Fact]
    public void Info_tree_typed_reads()
    {
        var tree = InfoTree.Parse(File("tree.xml"));
        var exp = Expected.GetProperty("tree");
        Assert.Equal(exp.GetProperty("varCount").GetInt32(), tree.Vars.Count);
        foreach (var p in exp.GetProperty("strings").EnumerateObject()) Assert.Equal(p.Value.GetString(), tree.String(p.Name));
        foreach (var p in exp.GetProperty("ints").EnumerateObject()) Assert.Equal(p.Value.GetInt32(), tree.Int(p.Name));
        foreach (var p in exp.GetProperty("bools").EnumerateObject()) Assert.Equal(p.Value.GetBoolean(), tree.Bool(p.Name));
        foreach (var p in exp.GetProperty("times").EnumerateObject()) Assert.Equal(Time(p.Value), tree.Time(p.Name));
        foreach (var p in exp.GetProperty("durations").EnumerateObject()) Assert.Equal(TimeSpan.FromSeconds(p.Value.GetInt32()), tree.Duration(p.Name));
        foreach (var p in exp.GetProperty("enums").EnumerateObject())
            Assert.Equal((p.Value[0].GetInt32(), p.Value[1].GetString()), tree.Enum(p.Name));
        foreach (var p in exp.GetProperty("props").EnumerateObject())
            foreach (var prop in p.Value.EnumerateObject())
                Assert.Equal(prop.Value.GetString(), tree[p.Name]!.Props[prop.Name]);
        foreach (var path in exp.GetProperty("locked").EnumerateArray()) Assert.True(tree[path.GetString()!]!.Locked, path.GetString());
        foreach (var path in exp.GetProperty("unlocked").EnumerateArray()) Assert.False(tree[path.GetString()!]!.Locked, path.GetString());
        Assert.Equal(8.0, tree.Thousandths("config/sensor0/alarm/max"));
        Assert.Null(tree.String("config/device/nothing"));
    }

    [Fact]
    public void A_read_of_the_wrong_type_is_an_error()
    {
        var tree = InfoTree.Parse(File("tree.xml"));
        Assert.Throws<XmlFileException>(() => tree.Bool("config/device/name"));
        Assert.Throws<XmlFileException>(() => tree.Time("config/logger/logduration"));
        Assert.Throws<XmlFileException>(() => InfoTree.Parse("<files/>"));
        Assert.Throws<XmlFileException>(() => InfoTree.Parse("<tploggerdata><var"));
        Assert.Throws<XmlFileException>(() => InfoTree.Parse("<tploggerdata><var name=\"b\" type=\"boolean\">maybe</var></tploggerdata>").Bool("b"));
    }

    [Fact]
    public void Changing_values_go_over_the_tree_and_keep_its_props()
    {
        var tree = InfoTree.Parse(File("tree.xml")).With(InfoTree.Parse(File("changes.xml")));
        var exp = Expected.GetProperty("changes");
        foreach (var p in exp.GetProperty("ints").EnumerateObject()) Assert.Equal(p.Value.GetInt32(), tree.Int(p.Name));
        foreach (var p in exp.GetProperty("enums").EnumerateObject())
            Assert.Equal((p.Value[0].GetInt32(), p.Value[1].GetString()), tree.Enum(p.Name));
        foreach (var p in exp.GetProperty("times").EnumerateObject()) Assert.Equal(Time(p.Value), tree.Time(p.Name));
        foreach (var path in exp.GetProperty("stillLocked").EnumerateArray()) Assert.True(tree[path.GetString()!]!.Locked);
        Assert.Equal(Expected.GetProperty("tree").GetProperty("varCount").GetInt32(), tree.Vars.Count);
    }

    [Fact]
    public void Data_file_recordings_and_samples()
    {
        var files = DataFile.Parse(File("files.xml"));
        var exp = Expected.GetProperty("files").EnumerateArray().ToList();
        Assert.Equal(exp.Count, files.Count);
        for (int i = 0; i < files.Count; i++)
        {
            var f = files[i];
            var e = exp[i];
            var channels = e.GetProperty("channels").EnumerateArray().Aggregate((Channels)0, (c, x) => c | (x.GetString() == "humidity" ? Channels.Humidity : Channels.Temperature));
            var r = f.ToRecording();
            Assert.Equal(e.GetProperty("number").GetInt32(), r.Number);
            Assert.Equal(channels, r.Channels);
            Assert.Equal(Time(e.GetProperty("start")), r.Start);
            Assert.Equal(TimeSpan.FromSeconds(e.GetProperty("intervalSeconds").GetInt32()), r.Interval);
            Assert.Equal(e.GetProperty("startEvent").GetString(), f.StartEvent);
            Assert.Equal(e.GetProperty("stopEvent").GetString(), f.StopEvent);
            Assert.Equal(e.GetProperty("startedBy").GetString(), Camel(r.StartedBy));
            Assert.Equal(e.GetProperty("stoppedBy").GetString(), Camel(r.StoppedBy));
            Assert.False(r.TimesReconstructed);
            var samples = f.Samples().ToList();
            var es = e.GetProperty("samples").EnumerateArray().ToList();
            Assert.Equal(es.Count, r.SampleCount);
            Assert.Equal(es.Count, samples.Count);
            for (int n = 0; n < es.Count; n++)
            {
                Assert.Equal(r.Number, samples[n].Recording);
                Assert.Equal(es[n][0].GetInt32(), samples[n].Index);
                Assert.Equal(Time(es[n][1]), samples[n].Timestamp);
                Assert.Equal(es[n][2].GetSingle(), samples[n].Temperature, 0.0001f);
                if (es[n][3].ValueKind == JsonValueKind.Null) Assert.Null(samples[n].Humidity);
                else Assert.Equal(es[n][3].GetSingle(), samples[n].Humidity!.Value, 0.0001f);
            }
        }
    }

    private static string Camel(RecordingEvent e) => char.ToLowerInvariant(e.ToString()[0]) + e.ToString()[1..];

    [Fact]
    public void Data_values_are_big_endian_and_whole_samples()
    {
        Assert.Equal("AAARlA==", DataFile.EncodeValues([4500]));
        Assert.Equal("//+5sA==", DataFile.EncodeValues([-18000]));
        string File1(int sensors, string data) =>
            $"<files><file><sensors>{sensors}</sensors><time><year>2026</year><month>1</month><day>1</day><hour>0</hour><min>0</min><sec>0</sec></time>" +
            $"<duration><days>0</days><hours>0</hours><mins>1</mins><secs>0</secs><msecs>0</msecs></duration><evStart>PC</evStart><data>{data}</data><evStop>PC</evStop></file></files>";
        Assert.Equal(-18f, DataFile.Parse(File1(1, "//+5sA==")).Single().Samples().Single().Temperature);
        Assert.Throws<XmlFileException>(() => DataFile.Parse(File1(3, DataFile.EncodeValues([1, 2, 3]))));
        Assert.Throws<XmlFileException>(() => DataFile.Parse(File1(2, DataFile.EncodeValues([1]))));
        Assert.Throws<XmlFileException>(() => DataFile.Parse(File1(1, "not base64!")));
        Assert.Empty(DataFile.Parse("<files></files>"));
    }

    [Fact]
    public void Errors_list_the_modules()
    {
        var errors = ErrorsFile.Parse(File("errors.xml"));
        Assert.Equal(Expected.GetProperty("errors").EnumerateArray().Select(e => new XmlModuleError(e[0].GetString()!, e[1].GetString()!, e[2].GetString()!)), errors);
        Assert.Empty(ErrorsFile.Parse("<errors></errors>"));
    }

    [Fact]
    public void A_change_carries_only_the_value_under_its_nodes()
    {
        var tree = InfoTree.Parse(File("tree.xml"));
        Assert.Equal(Expected.GetProperty("changeName").GetString(), tree.Change("config/device/name", "Kitchen"));
        Assert.Equal(Expected.GetProperty("changeStart").GetString(), tree.Change("config/logger/start_time", new DateTime(2026, 12, 25, 7, 30, 0)));
        Assert.Equal(Expected.GetProperty("changeInterval").GetString(), tree.Change("config/logger/logduration", new TimeSpan(0, 5, 30)));
        Assert.Equal(Expected.GetProperty("changeTrigger").GetString(), tree.Change("config/logger/start_triggers/devon", true));
        // The change reads back as the value it sets.
        var back = tree.With(InfoTree.Parse(tree.Change("config/device/name", "Kitchen")));
        Assert.Equal("Kitchen", back.String("config/device/name"));
    }

    [Fact]
    public void A_change_to_a_locked_unknown_or_mistyped_value_is_refused()
    {
        var tree = InfoTree.Parse(File("tree.xml"));
        Assert.Throws<InvalidOperationException>(() => tree.Change("devinfo/device/sn", "x"));
        Assert.Throws<InvalidOperationException>(() => tree.Change("status/device/time", DateTime.Now));
        Assert.Throws<ArgumentException>(() => tree.Change("config/device/colour", "red"));
        Assert.Throws<ArgumentException>(() => tree.Change("config/device/name", 5));
        Assert.Throws<ArgumentOutOfRangeException>(() => tree.Change("config/device/led_mode", 7));
        Assert.Contains(">2</var>", tree.Change("config/device/led_mode", 2));
    }
}
