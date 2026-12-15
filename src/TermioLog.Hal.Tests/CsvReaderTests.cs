using System.Text;
using TermioLog.Application.Export;
using TermioLog.Hal.Model;

namespace TermioLog.Hal.Tests;

/// <summary>Saved CSV files are read back (the web app reads the CLI's): what the exporter writes must read back unchanged.</summary>
public class CsvReaderTests
{
    private static readonly DateTime Start = new(2026, 12, 4, 9, 0, 0);

    private static async Task<CsvSampleReader.Result> RoundTrip(ExportMetadata meta, IReadOnlyList<Sample> samples)
    {
        using var stream = new MemoryStream();
        await new CsvSampleExporter(CsvFormat.WithInfoLines).ExportAsync(meta, samples, stream);
        stream.Position = 0;
        return await CsvSampleReader.ReadAsync(stream);
    }

    private static CsvSampleReader.Result Read(string text) =>
        CsvSampleReader.ReadAsync(new MemoryStream(Encoding.UTF8.GetBytes(text))).GetAwaiter().GetResult();

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Exported_file_reads_back_unchanged(bool humidity)
    {
        var meta = new ExportMetadata("TEMP LOGGER 1", "000033651903", 286, Start, TimeSpan.FromMinutes(5), humidity);
        var samples = Enumerable.Range(0, 3)
            .Select(i => new Sample(1, i + 1, Start.AddMinutes(5 * i), -1.5f + i, humidity ? 40.5f + i : null))
            .ToList();

        var result = await RoundTrip(meta, samples);

        Assert.Equal(meta, result.Metadata);
        Assert.Equal(samples, result.Samples);
    }

    [Fact]
    public async Task Timestamps_are_written_to_the_second()
    {
        // The logger's shortest interval is one second: no fractional digits in the file.
        var meta = new ExportMetadata("L", "S", 1, Start, TimeSpan.FromMinutes(1), false);
        using var stream = new MemoryStream();
        await new CsvSampleExporter(CsvFormat.WithInfoLines).ExportAsync(meta, [new Sample(1, 1, Start, 21.5f, null)], stream);
        var text = Encoding.UTF8.GetString(stream.ToArray());
        Assert.Contains("# Start: 2026-12-04T09:00:00\n", text.Replace("\r", ""));
        Assert.Contains("1,2026-12-04T09:00:00,21.5", text);
    }

    [Fact]
    public async Task Empty_download_reads_back_as_no_samples()
    {
        var meta = new ExportMetadata("L", "S", 1, null, TimeSpan.FromMinutes(1), false);
        var result = await RoundTrip(meta, []);
        Assert.Empty(result.Samples);
        Assert.Null(result.Metadata.Start);
    }

    [Fact]
    public void A_damaged_sample_line_is_an_error_with_its_line_number()
    {
        var ex = Assert.Throws<FormatException>(() => Read(
            "# Logger: L\nIndex,Timestamp,Temperature\n1,2026-12-04T09:00:00.0000000,21.5\n2,oops,21.6\n"));
        Assert.Contains("Line 4", ex.Message);
    }

    [Fact]
    public void A_file_without_the_column_header_is_rejected()
    {
        Assert.Throws<FormatException>(() => Read("name,age\nbob,3\n"));
        Assert.Throws<FormatException>(() => Read("# only comments\n"));
    }

    [Fact]
    public void A_note_column_from_the_web_app_is_ignored()
    {
        // Temperature-only file with notes: four columns, but no humidity. A note may hold commas.
        var result = Read("# Logger: L\nIndex,Timestamp,Temperature,Note\n"
            + "1,2026-12-04T09:00:00.0000000,21.5,\n"
            + "2,2026-12-04T09:05:00.0000000,21.6,\"door open, 5 min\"\n");
        Assert.False(result.Metadata.HasHumidity);
        Assert.Equal([21.5f, 21.6f], result.Samples.Select(s => s.Temperature));
        Assert.All(result.Samples, s => Assert.Null(s.Humidity));

        var withHumidity = Read("Index,Timestamp,Temperature,Humidity,Note\n1,2026-12-04T09:00:00.0000000,21.5,40.0,start\n");
        Assert.Equal(40f, withHumidity.Samples[0].Humidity);
    }

    [Fact]
    public void A_measurement_name_line_from_the_web_app_is_ignored()
    {
        var result = Read("# Measurement: Fridge test 1\n# Logger: L\nIndex,Timestamp,Temperature\n"
            + "1,2026-12-04T09:00:00.0000000,21.5\n");
        Assert.Equal("L", result.Metadata.LoggerName);
        Assert.Equal([21.5f], result.Samples.Select(s => s.Temperature));
    }

    [Fact]
    public async Task The_revision_is_written_as_the_vendor_app_shows_it()
    {
        var meta = new ExportMetadata("L", "1", 286, Start, TimeSpan.FromMinutes(1), false);
        using var stream = new MemoryStream();
        await new CsvSampleExporter(CsvFormat.WithInfoLines).ExportAsync(meta, [], stream);
        string text = Encoding.UTF8.GetString(stream.ToArray());
        Assert.Contains("# Revision: 1:30" + Environment.NewLine, text);
        Assert.DoesNotContain("Firmware", text);
    }

    [Fact]
    public void Older_files_with_a_firmware_number_still_read_the_revision()
    {
        var result = Read("# Logger: L\n# Firmware: 286\nIndex,Timestamp,Temperature\n1,2026-12-04T09:00:00,21.5\n");
        Assert.Equal(286, result.Metadata.FirmwareVersion);
    }

    private static async Task<string> Write(ExportMetadata meta, IReadOnlyList<Sample> samples, CsvFormat format)
    {
        using var stream = new MemoryStream();
        await new CsvSampleExporter(format).ExportAsync(meta, samples, stream);
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    private static readonly Sample[] HumSamples =
    [
        new(1, 1, new DateTime(2026, 12, 5, 1, 0, 0), 4.2f, 55f),
        new(1, 2, new DateTime(2026, 12, 5, 1, 1, 0), -0.5f, 54.9f),
    ];

    [Fact]
    public async Task Excel_comma_preset_matches_the_web_app()
    {
        // Same line as web/test/app.test.ts: semicolons, comma decimals, plain timestamps, BOM.
        var meta = new ExportMetadata("L", "S", 286, HumSamples[0].Timestamp, TimeSpan.FromMinutes(1), true);
        var text = await Write(meta, HumSamples, CsvFormat.Presets["excel-comma"]);
        Assert.StartsWith("\uFEFFIndex;Timestamp;Temperature;Humidity", text);
        Assert.Contains("2;2026-12-05 01:01:00;-0,5;54,9", text);
    }

    public static TheoryData<string, bool, bool> Formats()
    {
        var data = new TheoryData<string, bool, bool>();
        foreach (var name in CsvFormat.Presets.Keys)
            foreach (bool humidity in new[] { false, true })
                foreach (bool info in new[] { false, true })
                    data.Add(name, humidity, info);
        return data;
    }

    [Theory]
    [MemberData(nameof(Formats))]
    public async Task Every_preset_reads_back_unchanged(string preset, bool humidity, bool infoLines)
    {
        var format = CsvFormat.Presets[preset] with { InfoLines = infoLines };
        var samples = HumSamples.Select(s => humidity ? s : s with { Humidity = null }).ToList();
        var meta = new ExportMetadata("Fridge; left", "000012341903", 286, samples[0].Timestamp, TimeSpan.FromMinutes(1), humidity);

        var text = await Write(meta, samples, format);
        var back = Read(text);

        Assert.Equal(samples, back.Samples);
        Assert.Equal(humidity, back.Metadata.HasHumidity);
        // Only a humidity logger's file has a Humidity column.
        Assert.Equal(humidity, text.Contains("Humidity"));
        if (infoLines) Assert.Equal(meta, back.Metadata);
    }

    [Fact]
    public void Tab_separated_custom_format_reads_back()
    {
        var back = Read("Index\tTimestamp\tTemperature\tHumidity\n1\t2026-12-05T01:00:00\t4,2\t55,0\n");
        Assert.Equal(new Sample(1, 1, new DateTime(2026, 12, 5, 1, 0, 0), 4.2f, 55f), back.Samples[0]);
    }

    [Fact]
    public void A_web_app_file_with_notes_reads_back_ignoring_the_notes()
    {
        var back = Read("\uFEFF# Measurement: Fridge 2\nIndex;Timestamp;Temperature;Humidity;Note\n"
            + "1;2026-12-05 01:00:00;4,2;55,0;\n2;2026-12-05 01:01:00;-0,5;54,9;\"door; open\"\n");
        Assert.True(back.Metadata.HasHumidity);
        Assert.Equal(HumSamples, back.Samples);
    }

    [Fact]
    public async Task By_default_a_plain_table_like_the_web_app()
    {
        // No # info lines unless asked for: the column header comes first.
        var meta = new ExportMetadata("L", "S", 286, Start, TimeSpan.FromMinutes(1), false);
        using var stream = new MemoryStream();
        await new CsvSampleExporter().ExportAsync(meta, [new Sample(1, 1, Start, 21.5f, null)], stream);
        var lines = Encoding.UTF8.GetString(stream.ToArray()).Replace("\r", "").Split('\n');
        Assert.Equal(["Index,Timestamp,Temperature", "1,2026-12-04T09:00:00,21.5"], lines[..2]);
    }

    [Fact]
    public async Task Same_column_and_decimal_separator_is_refused()
    {
        var meta = new ExportMetadata("L", "S", 1, null, TimeSpan.FromMinutes(1), false);
        await Assert.ThrowsAsync<ArgumentException>(() => Write(meta, [], CsvFormat.Default with { Decimal = ',' }));
    }

    [Fact]
    public async Task One_recording_has_no_recording_column_unless_asked()
    {
        var meta = new ExportMetadata("L", "S", 1, null, TimeSpan.FromMinutes(1), true);
        Assert.StartsWith("Index,Timestamp,Temperature,Humidity\n", (await Write(meta, HumSamples, CsvFormat.Default)).Replace("\r", ""));
        string with = (await Write(meta, HumSamples, CsvFormat.Default with { RecordingColumn = true })).Replace("\r", "");
        Assert.Contains("Index,Timestamp,Temperature,Humidity,Recording\n1,2026-12-05T01:00:00,4.2,55.0,1\n", with);
    }

    [Fact]
    public async Task Several_recordings_always_get_the_column_and_read_back()
    {
        var meta = new ExportMetadata("L", "S", 1, null, TimeSpan.FromMinutes(1), true);
        Sample[] two = [HumSamples[0], HumSamples[1] with { Recording = 2, Index = 1 }];
        string text = (await Write(meta, two, CsvFormat.Default)).Replace("\r", "");
        Assert.Contains("Index,Timestamp,Temperature,Humidity,Recording\n", text);
        Assert.Equal(two, Read(text).Samples);
    }

    [Fact]
    public void A_file_without_the_column_is_recording_1()
        => Assert.All(Read("Index,Timestamp,Temperature\n1,2026-12-04T09:00:00,21.5\n").Samples, s => Assert.Equal(1, s.Recording));

    [Fact]
    public void A_bad_recording_number_is_an_error()
        => Assert.Throws<FormatException>(() => Read("Index,Timestamp,Temperature,Recording\n1,2026-12-04T09:00:00,21.5,0\n"));
}
