using TermioLog.Application.Export;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The XML device on the files of a real Termio-2 (testdata/xml-termio-2-131226): temperature only,
/// hundredths, its converters' values as props. Mirrored in web/test/xml-termio-2.test.ts.
/// </summary>
public class XmlTermio2Tests
{
    private static string File(string name) =>
        System.IO.File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "xml-termio-2-131226", name));

    private static async Task<XmlLoggerDevice> Connected()
    {
        var mock = new XmlMockTransport { Live = true };
        mock.Files['c'] = File("conf.xml");
        mock.Files['a'] = File("tree.xml");
        mock.Files['f'] = "<files/>";
        var device = new XmlLoggerDevice(new XmodemCommandClient(mock, new XmodemOptions { ReplyTimeout = TimeSpan.FromMilliseconds(5), CommandRetries = 1 }));
        await device.ConnectAsync();
        return device;
    }

    [Fact]
    public void The_converters_are_read_from_props()
    {
        var units = LoggerConfiguration.Parse(File("conf.xml")).Converters["sensor0"];
        Assert.Equal([new XmlUnit("°C", 2, 1, 1, 0), new XmlUnit("°F", 2, 9, 5, 160000)], units);
        Assert.Equal(73.4, units[1].Apply(23000) / 1000, 6); // in thousandths, like the raw value
    }

    [Fact]
    public async Task The_profile_comes_from_the_tree()
    {
        var device = await Connected();
        Assert.Equal("131226", device.Info.SerialNumber);
        var p = device.Profile;
        Assert.False(p.HasHumidity);
        Assert.Equal(2, p.TemperatureDecimals);
        Assert.Equal(TimeSpan.FromSeconds(30), p.IntervalStep);
        Assert.Equal(TimeSpan.FromSeconds(30), p.LiveRefresh);
        Assert.Equal(new ValueRange(-100, 350), p.TemperatureThresholds);
        Assert.Equal(252, p.SamplesPerRecord); // one value per sample
        Assert.Equal(127 * 252, p.MaxSamples); // the manual's 32,000
        Assert.False((await device.AlarmMode!.ReadAsync()).Humidity.HasValue);
    }

    [Fact]
    public async Task Csv_keeps_the_hundredths_only_for_a_logger_that_gives_them()
    {
        var at = new DateTime(2026, 12, 18, 16, 0, 0);
        Sample[] samples = [new Sample(1, 1, at, 23.179f, null)];
        async Task<string> Csv(int decimals)
        {
            using var stream = new MemoryStream();
            await new CsvSampleExporter().ExportAsync(new ExportMetadata("T", "1", 0, at, TimeSpan.FromSeconds(30), false, decimals), samples, stream);
            return System.Text.Encoding.UTF8.GetString(stream.ToArray());
        }
        Assert.Contains(",23.18", await Csv(2));
        Assert.Contains(",23.2", await Csv(1));
    }

    [Theory]
    [InlineData("1.4.2", 0x012A, "# Revision: 1.4.2")] // as the logger writes it
    [InlineData(null, 286, "# Revision: 1:30")] // with docking station: reg 22
    public async Task Csv_info_lines_give_the_firmware_as_the_logger_writes_it(string? text, int version, string line)
    {
        var at = new DateTime(2026, 12, 18, 16, 0, 0);
        var meta = new ExportMetadata("T", "1", (ushort)version, at, TimeSpan.FromSeconds(30), false, FirmwareText: text);
        using var stream = new MemoryStream();
        await new CsvSampleExporter(CsvFormat.WithInfoLines).ExportAsync(meta, [new Sample(1, 1, at, 21.4f, null)], stream);
        Assert.Contains(line, System.Text.Encoding.UTF8.GetString(stream.ToArray()));
        stream.Position = 0;
        Assert.Equal(text, (await CsvSampleReader.ReadAsync(stream)).Metadata.FirmwareText);
    }
}
