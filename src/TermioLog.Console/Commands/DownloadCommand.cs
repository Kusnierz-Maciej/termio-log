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
        var cmd = new Command("download", "Download all stored samples to CSV.") { output };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var file = parse.GetValue(output)!;
            var samples = Ui.Interactive
                ? await DownloadWithProgressBarAsync(device, ct)
                : await CollectAsync(device, progress: null, ct);

            var info = device.Info;
            var config = await device.ReadLoggingConfigAsync(ct);
            // Start = first sample's timestamp (logging start, regs 5–8), not only a scheduled start.
            DateTime? start = samples.Count > 0 ? samples[0].Timestamp : null;
            var meta = new ExportMetadata(info.Name, info.SerialNumber, info.FirmwareVersion,
                start, config.Interval, info.HasHumidity);

            await using var stream = file.Create();
            await new CsvSampleExporter().ExportAsync(meta, samples, stream, ct);
            Ui.Success($"Wrote {samples.Count} sample{(samples.Count == 1 ? "" : "s")} to {file.FullName}.");
        }));
        return cmd;
    }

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
