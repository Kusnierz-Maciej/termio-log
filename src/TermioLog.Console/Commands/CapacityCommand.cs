using System.CommandLine;

namespace TermioLog.Console.Commands;

internal static class CapacityCommand
{
    public static Command Create()
    {
        var cmd = new Command("capacity", "Estimate recording capacity / projected end.");
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var config = await device.ReadLoggingConfigAsync(ct);
            int stored = await device.ReadStoredSampleCountAsync(ct);
            var est = device.EstimateCapture(config, stored);
            System.Console.WriteLine($"Interval:        {est.Interval}");
            System.Console.WriteLine($"Max samples:     {est.MaxSamples}");
            System.Console.WriteLine($"Stored:          {est.StoredSamples}");
            System.Console.WriteLine($"Remaining:       {est.RemainingSamples}");
            System.Console.WriteLine($"Full duration:   {est.FullDuration}");
            System.Console.WriteLine(est.IsContinuous
                ? "End:             continuous (overwrites oldest)"
                : $"Estimated end:   {(est.EstimatedEnd is { } e ? e.ToString("yyyy-MM-dd HH:mm:ss") : "unknown (no scheduled start)")}");
        }));
        return cmd;
    }
}
