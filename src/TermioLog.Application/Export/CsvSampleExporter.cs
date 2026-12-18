using System.Globalization;
using System.Text;
using TermioLog.Hal.Model;

namespace TermioLog.Application.Export;

/// <summary>
/// Hand-rolled CSV exporter (no external dependency). Numbers never follow the computer's locale:
/// the <see cref="CsvFormat"/> says which decimal separator to use. Quotes any field containing
/// the separator, a quote, or a newline. Writes the same files as the web app.
/// </summary>
public sealed class CsvSampleExporter(CsvFormat? format = null) : ISampleExporter
{
    private readonly CsvFormat _format = format ?? CsvFormat.Default;

    /// <summary>Spreadsheet style: what Excel recognises as a date and time.</summary>
    public const string SpreadsheetTimestampFormat = "yyyy-MM-dd HH:mm:ss";

    /// <summary>
    /// ISO 8601 to the second (2026-12-05T01:00:00): the logger's shortest interval is one
    /// second, so fractions would always be zeros. Older files with ".0000000" still read back.
    /// </summary>
    public const string TimestampFormat = "yyyy-MM-dd'T'HH:mm:ss";

    public string Extension => "csv";

    public async Task ExportAsync(
        ExportMetadata metadata,
        IReadOnlyList<Sample> samples,
        Stream destination,
        CancellationToken ct = default)
    {
        var f = _format;
        if (!f.IsValid)
            throw new ArgumentException("The column separator and the decimal separator must differ.");
        await using var writer = new StreamWriter(destination, new UTF8Encoding(false), leaveOpen: true);
        if (f.Bom) await writer.WriteAsync('\uFEFF').ConfigureAwait(false);

        string Time(DateTime t) => t.ToString(f.Timestamps == CsvTimestamps.Iso ? TimestampFormat : SpreadsheetTimestampFormat, CultureInfo.InvariantCulture);
        string Number(float v, int decimals = 1)
        {
            string text = v.ToString($"F{decimals}", CultureInfo.InvariantCulture);
            return f.Decimal == ',' ? text.Replace('.', ',') : text;
        }

        // Header comments (prefixed with #) carry provenance without breaking CSV parsers that skip them.
        if (f.InfoLines)
        {
            await writer.WriteLineAsync($"# Logger: {metadata.LoggerName}").ConfigureAwait(false);
            await writer.WriteLineAsync($"# Serial: {metadata.SerialNumber}").ConfigureAwait(false);
            await writer.WriteLineAsync($"# Revision: {metadata.FirmwareText ?? HardwareRevision.Format(metadata.FirmwareVersion)}").ConfigureAwait(false);
            if (metadata.Start is { } start)
                await writer.WriteLineAsync($"# Start: {Time(start)}").ConfigureAwait(false);
            await writer.WriteLineAsync($"# Interval: {metadata.Interval}").ConfigureAwait(false);
        }

        // A Humidity column only for loggers with a humidity sensor. The Recording column comes
        // after it, so readers that take the first three columns by position still work.
        bool withRecording = f.RecordingColumn || samples.Select(s => s.Recording).Distinct().Skip(1).Any();
        List<string> columns = ["Index", "Timestamp", "Temperature"];
        if (metadata.HasHumidity) columns.Add("Humidity");
        if (withRecording) columns.Add("Recording");
        await writer.WriteLineAsync(string.Join(f.Separator, columns)).ConfigureAwait(false);

        var sb = new StringBuilder(64);
        foreach (var s in samples)
        {
            ct.ThrowIfCancellationRequested();
            sb.Clear();
            sb.Append(s.Index).Append(f.Separator);
            sb.Append(Field(Time(s.Timestamp), f.Separator)).Append(f.Separator);
            sb.Append(Field(Number(s.Temperature, metadata.TemperatureDecimals), f.Separator));
            if (metadata.HasHumidity)
                sb.Append(f.Separator).Append(Field(Number(s.Humidity ?? 0f), f.Separator));
            if (withRecording)
                sb.Append(f.Separator).Append(s.Recording);
            await writer.WriteLineAsync(sb.ToString()).ConfigureAwait(false);
        }

        await writer.FlushAsync(ct).ConfigureAwait(false);
    }

    private static string Field(string value, char separator)
    {
        if (value.AsSpan().IndexOfAny(separator, '"', '\n') < 0 && !value.Contains('\r'))
            return value;
        return $"\"{value.Replace("\"", "\"\"")}\"";
    }
}
