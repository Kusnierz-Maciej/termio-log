namespace TermioLog.Application.Export;

/// <summary>How timestamps are written.</summary>
public enum CsvTimestamps
{
    /// <summary>ISO 8601 to the second: <c>2026-12-05T01:00:00</c>.</summary>
    Iso,
    /// <summary>What spreadsheets recognise as a date and time: <c>2026-12-05 01:00:00</c>.</summary>
    Spreadsheet,
}

/// <summary>
/// The layout of a CSV file, as in the web app (web/src/app/csv.ts): column separator, decimal
/// separator, timestamp style, a UTF-8 byte-order mark (so Excel reads ° correctly), and the
/// <c># Key: value</c> info lines before the column header (logger, serial, start, interval:
/// they let the CLI and the web app read the file back with its logger details).
/// <para><paramref name="RecordingColumn"/>: write the <c>Recording</c> column also when the file
/// holds one recording (off by default). A file with several recordings always has it, or they
/// could not be told apart.</para>
/// </summary>
public sealed record CsvFormat(char Separator, char Decimal, CsvTimestamps Timestamps, bool Bom, bool InfoLines, bool RecordingColumn = false)
{
    /// <summary>
    /// The default, as in the web app: comma, decimal point, ISO timestamps, no info lines (a
    /// plain table, starting with the column header).
    /// </summary>
    public static readonly CsvFormat Default = new(',', '.', CsvTimestamps.Iso, Bom: false, InfoLines: false);

    /// <summary>The default with the info lines, so the file reads back with its logger details.</summary>
    public static readonly CsvFormat WithInfoLines = Default with { InfoLines = true };

    /// <summary>Named presets, the same as the web app's Save CSV dialog (none has info lines).</summary>
    public static readonly IReadOnlyDictionary<string, CsvFormat> Presets = new Dictionary<string, CsvFormat>(StringComparer.OrdinalIgnoreCase)
    {
        // Comma, decimal point, ISO timestamps: the plain format.
        ["iso"] = Default,
        // Excel with a decimal comma (e.g. Polish, German): columns split on ';'.
        ["excel-comma"] = new(';', ',', CsvTimestamps.Spreadsheet, Bom: true, InfoLines: false),
        // Excel with a decimal point (e.g. English).
        ["excel-dot"] = new(',', '.', CsvTimestamps.Spreadsheet, Bom: true, InfoLines: false),
    };

    /// <summary>A separator and a decimal separator that are the same would make the numbers unreadable.</summary>
    public bool IsValid => Separator != Decimal && Separator is ',' or ';' or '\t' && Decimal is '.' or ',';
}
