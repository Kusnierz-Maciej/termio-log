using System.CommandLine;
using Spectre.Console;
using TermioLog.Application.Export;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class DownloadCommand
{
    public static Command Create()
    {
        var output = new Option<FileInfo>("--out", "-o") { Description = "CSV output file.", Required = true };
        var preset = new Option<string?>("--preset")
        {
            Description = "CSV layout, as in the web app: iso (default), excel-comma (Excel with a decimal comma, e.g. Polish), excel-dot (Excel with a decimal point).",
        };
        preset.AcceptOnlyFromAmong([.. CsvFormat.Presets.Keys]);
        var separator = new Option<string?>("--separator") { Description = "Column separator, over the preset: comma, semicolon or tab." };
        separator.AcceptOnlyFromAmong("comma", "semicolon", "tab");
        var decimalSep = new Option<string?>("--decimal") { Description = "Decimal separator, over the preset: point (21.5) or comma (21,5)." };
        decimalSep.AcceptOnlyFromAmong("point", "comma");
        var timestamps = new Option<CsvTimestamps?>("--timestamps") { Description = "Timestamps, over the preset: Iso (2026-12-05T01:00:00) or Spreadsheet (2026-12-05 01:00:00)." };
        var bom = new Option<bool?>("--bom") { Description = "Start with a UTF-8 byte-order mark, so Excel reads ° correctly (true/false, over the preset)." };
        var infoLines = new Option<bool>("--info-lines") { Description = "Start with # info lines (logger, serial, start, interval), so the file reads back with the logger's details." };
        var perRecording = new Option<bool>("--per-recording")
        {
            Description = "One file per recording, named from --out and the recording's start (readings.csv → readings-20261214-0800.csv). Default: one file, with a Recording column when it holds several.",
        };
        var recordingColumn = new Option<bool>("--recording-column")
        {
            Description = "Include the recording number: a Recording column also in a file with one recording (a file with several always has it).",
        };
        var cmd = new Command("download", "Download all stored samples to CSV.")
        {
            output, preset, separator, decimalSep, timestamps, bom, infoLines, perRecording, recordingColumn,
        };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var file = parse.GetValue(output)!;
            // Check the layout before downloading, so a bad combination fails at once.
            var format = BuildFormat(parse.GetValue(preset), parse.GetValue(separator), parse.GetValue(decimalSep),
                parse.GetValue(timestamps), parse.GetValue(bom), parse.GetValue(infoLines), parse.GetValue(recordingColumn));
            var samples = Ui.Interactive
                ? await DownloadWithProgressBarAsync(device, ct)
                : await CollectAsync(device, progress: null, ct);

            var info = device.Info;
            var interval = await device.ReadIntervalAsync(ct);
            var exporter = new CsvSampleExporter(format);
            // Start = first sample's timestamp (logging start, regs 5–8), not only a scheduled start.
            ExportMetadata Meta(IReadOnlyList<Sample> part, TimeSpan iv) => new(info.Name, info.SerialNumber, info.FirmwareVersion,
                part.Count > 0 ? part[0].Timestamp : null, iv, info.HasHumidity, device.Profile.TemperatureDecimals, info.FirmwareText);

            if (!parse.GetValue(perRecording))
            {
                await using var stream = file.Create();
                await exporter.ExportAsync(Meta(samples, interval), samples, stream, ct);
                Ui.Success($"Wrote {Plural(samples.Count, "sample")} to {file.FullName}.");
                return;
            }

            var parts = RecordingFiles.Split(samples);
            if (parts.Count == 0)
            {
                Ui.Warn("No samples stored: no files written.");
                return;
            }
            // Several recordings: each file gets its recording's own interval.
            var recordings = parts.Count > 1 ? await device.ListRecordingsAsync(ct) : [];
            var taken = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var part in parts)
            {
                string path = RecordingFiles.PathFor(file.FullName, part[0].Timestamp, taken);
                var iv = recordings.FirstOrDefault(r => r.Number == part[0].Recording)?.Interval ?? interval;
                await using var stream = File.Create(path);
                await exporter.ExportAsync(Meta(part, iv), part, stream, ct);
                Ui.Success($"Wrote recording {part[0].Recording}: {Plural(part.Count, "sample")} to {path}.");
            }
        }));
        return cmd;
    }

    /// <summary>The preset (default: iso, as in the web app), with any of the separate options on top.</summary>
    internal static CsvFormat BuildFormat(string? preset, string? separator, string? decimalSep, CsvTimestamps? timestamps, bool? bom, bool infoLines, bool recordingColumn = false)
    {
        var f = preset is null ? CsvFormat.Default : CsvFormat.Presets[preset];
        if (separator is not null) f = f with { Separator = separator switch { "semicolon" => ';', "tab" => '\t', _ => ',' } };
        if (decimalSep is not null) f = f with { Decimal = decimalSep == "comma" ? ',' : '.' };
        if (timestamps is { } t) f = f with { Timestamps = t };
        if (bom is { } b) f = f with { Bom = b };
        if (infoLines) f = f with { InfoLines = true };
        if (recordingColumn) f = f with { RecordingColumn = true };
        if (!f.IsValid)
            throw new ArgumentException("The column separator and the decimal separator must differ (e.g. --decimal comma needs --separator semicolon or tab).");
        return f;
    }

    private static string Plural(int n, string word) => $"{n} {word}{(n == 1 ? "" : "s")}";

    private static async Task<List<Sample>> DownloadWithProgressBarAsync(ILoggerDevice device, CancellationToken ct)
    {
        List<Sample> samples = [];
        await Ui.Out.Progress()
            .AutoClear(false)
            .Columns(
                new TaskDescriptionColumn(),
                new ProgressBarColumn(),
                new PercentageColumn(),
                new RemainingTimeColumn(),
                new SpinnerColumn())
            .StartAsync(async ctx =>
            {
                var task = ctx.AddTask("Downloading", maxValue: 1);
                var progress = new InlineProgress(p =>
                {
                    task.MaxValue = Math.Max(1, p.Total);
                    task.Value = p.Read;
                    task.Description = $"Downloading {p.Read}/{p.Total}";
                });
                samples = await CollectAsync(device, progress, ct);
                task.Value = task.MaxValue; // also completes an empty download
            });
        return samples;
    }

    private static async Task<List<Sample>> CollectAsync(ILoggerDevice device, IProgress<DownloadProgress>? progress, CancellationToken ct)
    {
        var samples = new List<Sample>();
        await foreach (var s in device.DownloadAsync(progress, ct))
            samples.Add(s);
        return samples;
    }

    /// <summary>
    /// Reports on the caller's thread. <see cref="Progress{T}"/> posts to the thread pool, so
    /// updates could arrive out of order — the old text progress showed exactly that.
    /// </summary>
    private sealed class InlineProgress(Action<DownloadProgress> report) : IProgress<DownloadProgress>
    {
        public void Report(DownloadProgress value) => report(value);
    }
}
