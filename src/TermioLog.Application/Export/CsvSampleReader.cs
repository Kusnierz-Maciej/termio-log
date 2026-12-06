using System.Globalization;
using TermioLog.Hal.Model;

namespace TermioLog.Application.Export;

/// <summary>
/// Reads back a file written by <see cref="CsvSampleExporter"/>: the <c># Key: value</c> header
/// lines, the column header, then one sample per line. Header lines that are missing (a file
/// edited by hand) leave defaults; a sample line that does not parse is an error with its line
/// number, so a damaged file is never shown as if it were complete.
/// </summary>
public static class CsvSampleReader
{
    public sealed record Result(ExportMetadata Metadata, IReadOnlyList<Sample> Samples);

    public static async Task<Result> ReadAsync(Stream source, CancellationToken ct = default)
    {
        using var reader = new StreamReader(source, leaveOpen: true);
        string name = "", serial = "";
        ushort firmware = 0;
        DateTime? start = null;
        var interval = TimeSpan.Zero;
        bool? hasHumidity = null;
        var samples = new List<Sample>();

        int lineNo = 0;
        while (await reader.ReadLineAsync(ct).ConfigureAwait(false) is { } line)
        {
            lineNo++;
            if (string.IsNullOrWhiteSpace(line)) continue;
            if (line.StartsWith('#'))
            {
                int colon = line.IndexOf(':');
                if (colon < 0) continue;
                string key = line[1..colon].Trim(), value = line[(colon + 1)..].Trim();
                switch (key)
                {
                    case "Logger": name = value; break;
                    case "Serial": serial = value; break;
                    case "Revision": HardwareRevision.TryParse(value, out firmware); break;
                    // Files written before v0.4.2: reg 22 as a plain number (286 = "1:30").
                    case "Firmware": ushort.TryParse(value, CultureInfo.InvariantCulture, out firmware); break;
                    case "Start":
                        if (DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var s))
                            start = s;
                        break;
                    case "Interval": TimeSpan.TryParse(value, CultureInfo.InvariantCulture, out interval); break;
                }
                continue;
            }

            string[] fields = line.Split(',');
            if (hasHumidity is null)
            {
                if (!fields[0].Trim().Equals("Index", StringComparison.OrdinalIgnoreCase))
                    throw new FormatException($"Line {lineNo}: expected the column header (Index,Timestamp,Temperature...), found \"{line}\".");
                // By name: the web app may add a last "Note" column (markers set on its chart),
                // which this reader ignores; it is always after Humidity.
                hasHumidity = fields.Any(f => f.Trim().Equals("Humidity", StringComparison.OrdinalIgnoreCase));
                continue;
            }

            samples.Add(ParseSample(fields, hasHumidity.Value, lineNo, line));
        }

        if (hasHumidity is null)
            throw new FormatException("No column header (Index,Timestamp,Temperature...): not a TermioLog CSV file.");
        var meta = new ExportMetadata(name, serial, firmware, start ?? (samples.Count > 0 ? samples[0].Timestamp : null),
            interval, hasHumidity.Value);
        return new Result(meta, samples);
    }

    private static Sample ParseSample(string[] f, bool hasHumidity, int lineNo, string line)
    {
        var inv = CultureInfo.InvariantCulture;
        if (f.Length < (hasHumidity ? 4 : 3)
            || !int.TryParse(f[0], NumberStyles.Integer, inv, out int index)
            || !DateTime.TryParse(f[1].Trim('"'), inv, DateTimeStyles.RoundtripKind, out var time)
            || !float.TryParse(f[2], NumberStyles.Float, inv, out float temp))
            throw new FormatException($"Line {lineNo}: not a sample: \"{line}\".");
        float? hum = null;
        if (hasHumidity)
        {
            if (!float.TryParse(f[3], NumberStyles.Float, inv, out float h))
                throw new FormatException($"Line {lineNo}: not a sample: \"{line}\".");
            hum = h;
        }
        return new Sample(index, time, temp, hum);
    }
}
