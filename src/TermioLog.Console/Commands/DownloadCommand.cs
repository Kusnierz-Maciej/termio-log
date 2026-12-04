using System.CommandLine;
using TermioLog.Application.Export;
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
            var samples = new List<Sample>();
            var progress = new Progress<DownloadProgress>(p =>
                System.Console.Write($"\rDownloading {p.Read}/{p.Total}..."));

            await foreach (var s in device.DownloadAsync(progress, ct))
                samples.Add(s);
            System.Console.WriteLine();

            var info = device.Info;
            var config = await device.ReadLoggingConfigAsync(ct);
            // Start = first sample's timestamp (logging start, regs 5–8), not only a scheduled start.
            DateTime? start = samples.Count > 0 ? samples[0].Timestamp : null;
            var meta = new ExportMetadata(info.Name, info.SerialNumber, info.FirmwareVersion,
                start, config.Interval, info.HasHumidity);

            await using var stream = file.Create();
            await new CsvSampleExporter().ExportAsync(meta, samples, stream, ct);
            System.Console.WriteLine($"Wrote {samples.Count} samples to {file.FullName}.");
        }));
        return cmd;
    }
}
