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
        await new CsvSampleExporter().ExportAsync(meta, samples, stream);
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
            .Select(i => new Sample(i + 1, Start.AddMinutes(5 * i), -1.5f + i, humidity ? 40.5f + i : null))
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
        await new CsvSampleExporter().ExportAsync(meta, [new Sample(1, Start, 21.5f, null)], stream);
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
        await new CsvSampleExporter().ExportAsync(meta, [], stream);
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
}
