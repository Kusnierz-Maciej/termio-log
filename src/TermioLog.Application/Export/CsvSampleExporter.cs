using System.Globalization;
using System.Text;
using TermioLog.Hal.Model;

namespace TermioLog.Application.Export;

/// <summary>
/// Hand-rolled CSV exporter (no external dependency). Uses invariant culture so decimals use
/// '.' regardless of locale, and quotes any field containing a delimiter, quote, or newline.
/// </summary>
public sealed class CsvSampleExporter : ISampleExporter
{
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
        await using var writer = new StreamWriter(destination, new UTF8Encoding(false), leaveOpen: true);

        // Header comments (prefixed with #) carry provenance without breaking CSV parsers that skip them.
        await writer.WriteLineAsync($"# Logger: {metadata.LoggerName}").ConfigureAwait(false);
        await writer.WriteLineAsync($"# Serial: {metadata.SerialNumber}").ConfigureAwait(false);
        await writer.WriteLineAsync($"# Revision: {HardwareRevision.Format(metadata.FirmwareVersion)}").ConfigureAwait(false);
        if (metadata.Start is { } start)
            await writer.WriteLineAsync($"# Start: {start.ToString(TimestampFormat, CultureInfo.InvariantCulture)}").ConfigureAwait(false);
        await writer.WriteLineAsync($"# Interval: {metadata.Interval}").ConfigureAwait(false);

        string header = metadata.HasHumidity
            ? "Index,Timestamp,Temperature,Humidity"
            : "Index,Timestamp,Temperature";
        await writer.WriteLineAsync(header).ConfigureAwait(false);

        var sb = new StringBuilder(64);
        foreach (var s in samples)
        {
            ct.ThrowIfCancellationRequested();
            sb.Clear();
            sb.Append(s.Index).Append(',');
            sb.Append(Field(s.Timestamp.ToString(TimestampFormat, CultureInfo.InvariantCulture))).Append(',');
            sb.Append(s.Temperature.ToString("0.0", CultureInfo.InvariantCulture));
            if (metadata.HasHumidity)
            {
                sb.Append(',');
                sb.Append((s.Humidity ?? 0f).ToString("0.0", CultureInfo.InvariantCulture));
            }
            await writer.WriteLineAsync(sb.ToString()).ConfigureAwait(false);
        }

        await writer.FlushAsync(ct).ConfigureAwait(false);
    }

    private static string Field(string value)
    {
        if (value.AsSpan().IndexOfAny(',', '"', '\n') < 0 && !value.Contains('\r'))
            return value;
        return $"\"{value.Replace("\"", "\"\"")}\"";
    }
}
