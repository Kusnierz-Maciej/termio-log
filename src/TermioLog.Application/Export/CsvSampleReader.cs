using System.Globalization;
using TermioLog.Hal.Model;

namespace TermioLog.Application.Export;

/// <summary>
/// Reads back a file written by <see cref="CsvSampleExporter"/> or the web app, in any
/// <see cref="CsvFormat"/>: the optional <c># Key: value</c> header lines, the column header,
/// then one sample per line. The column separator is the character after <c>Index</c> in the
/// column header; with ';' or a tab, numbers may use a decimal comma. Columns are found by name
/// (Humidity, Recording, and the web app's Note, which is ignored). Without a Recording column,
/// every sample is recording 1. Header lines that are missing leave
/// defaults; a sample line that does not parse is an error with its line number, so a damaged
/// file is never shown as if it were complete.
/// </summary>
public static class CsvSampleReader
{
    public sealed record Result(ExportMetadata Metadata, IReadOnlyList<Sample> Samples);

    public static async Task<Result> ReadAsync(Stream source, CancellationToken ct = default)
    {
        using var reader = new StreamReader(source, leaveOpen: true);
        string name = "", serial = "";
        ushort firmware = 0;
        string? firmwareText = null;
        DateTime? start = null;
        var interval = TimeSpan.Zero;
        bool? hasHumidity = null;
        int humCol = -1, recCol = -1;
        char sep = ',';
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
                    case "Revision":
                        // "1:30" is Modbus; anything else is the logger's own text ("1.4.2").
                        if (!HardwareRevision.TryParse(value, out firmware) && value.Length > 0) firmwareText = value;
                        break;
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

            if (hasHumidity is null)
            {
                // The character after "Index" is the column separator.
                string head = line.TrimStart('\uFEFF').TrimStart();
                if (head.Length > 5 && head.StartsWith("Index", StringComparison.OrdinalIgnoreCase) && head[5] is ';' or '\t')
                    sep = head[5];
                string[] names = Split(head, sep);
                if (!names[0].Trim().Equals("Index", StringComparison.OrdinalIgnoreCase))
                    throw new FormatException($"Line {lineNo}: expected the column header (Index,Timestamp,Temperature...), found \"{line}\".");
                // By name: the web app may add a last "Note" column (markers set on its chart),
                // which this reader ignores.
                humCol = Array.FindIndex(names, n => n.Trim().Equals("Humidity", StringComparison.OrdinalIgnoreCase));
                hasHumidity = humCol >= 0;
                recCol = Array.FindIndex(names, n => n.Trim().Equals("Recording", StringComparison.OrdinalIgnoreCase));
                continue;
            }

            samples.Add(ParseSample(Split(line, sep), humCol, recCol, sep, lineNo, line));
        }

        if (hasHumidity is null)
            throw new FormatException("No column header (Index,Timestamp,Temperature...): not a TermioLog CSV file.");
        var meta = new ExportMetadata(name, serial, firmware, start ?? (samples.Count > 0 ? samples[0].Timestamp : null),
            interval, hasHumidity.Value, FirmwareText: firmwareText);
        return new Result(meta, samples);
    }

    private static Sample ParseSample(string[] f, int humCol, int recCol, char sep, int lineNo, string line)
    {
        var inv = CultureInfo.InvariantCulture;
        // With ';' or a tab between columns, a comma in a number is its decimal separator.
        bool Number(string text, out float value) =>
            float.TryParse(sep == ',' ? text : text.Replace(',', '.'), NumberStyles.Float, inv, out value);
        if (f.Length < Math.Max(3, Math.Max(humCol, recCol) + 1)
            || !int.TryParse(f[0], NumberStyles.Integer, inv, out int index)
            || !DateTime.TryParse(f[1].Trim('"'), inv, DateTimeStyles.RoundtripKind, out var time)
            || !Number(f[2], out float temp))
            throw new FormatException($"Line {lineNo}: not a sample: \"{line}\".");
        float? hum = null;
        if (humCol >= 0)
        {
            if (!Number(f[humCol], out float h))
                throw new FormatException($"Line {lineNo}: not a sample: \"{line}\".");
            hum = h;
        }
        int recording = 1;
        if (recCol >= 0 && (!int.TryParse(f[recCol], NumberStyles.None, inv, out recording) || recording < 1))
            throw new FormatException($"Line {lineNo}: not a sample: \"{line}\".");
        return new Sample(recording, index, time, temp, hum);
    }

    /// <summary>Split one CSV line, honouring "quoted; fields" with "" for a quote.</summary>
    private static string[] Split(string line, char sep)
    {
        var fields = new List<string>();
        var cur = new System.Text.StringBuilder();
        bool quoted = false;
        for (int i = 0; i < line.Length; i++)
        {
            char c = line[i];
            if (quoted)
            {
                if (c == '"' && i + 1 < line.Length && line[i + 1] == '"') { cur.Append('"'); i++; }
                else if (c == '"') quoted = false;
                else cur.Append(c);
            }
            else if (c == '"') quoted = true;
            else if (c == sep) { fields.Add(cur.ToString()); cur.Clear(); }
            else cur.Append(c);
        }
        fields.Add(cur.ToString());
        return [.. fields];
    }
}
