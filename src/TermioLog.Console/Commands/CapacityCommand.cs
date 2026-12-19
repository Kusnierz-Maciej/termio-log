using System.CommandLine;
using TermioLog.Hal.Devices;

namespace TermioLog.Console.Commands;

internal static class CapacityCommand
{
    public static Command Create()
    {
        var cmd = new Command("capacity", "Estimate recording capacity / projected end.");
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var capture = DeviceCommand.Require(device.CaptureEstimate, "This logger cannot estimate its capacity.");
            var config = await device.ReadLoggingConfigAsync(ct);
            int stored = await device.ReadStoredSampleCountAsync(ct);
            var est = capture.Estimate(config, stored);
            Ui.KeyValues(
                ("Interval", Ui.V(est.Interval)),
                ("Max samples", Ui.V(est.MaxSamples)),
                ("Stored", device.Profile.StoredText(est.StoredSamples)),
                ("Remaining", Ui.V(est.RemainingSamples)),
                ("Full duration", Ui.V(est.FullDuration)),
                est.IsContinuous
                    ? ("End", device.Profile.OverwriteStartsOver
                        ? "continuous (when full, erases everything and starts again)"
                        : "continuous (overwrites oldest)")
                    : ("Estimated end", Ui.V(est.EstimatedEnd is { } e ? e.ToString("yyyy-MM-dd HH:mm:ss") : "unknown (no scheduled start)")));
        }));
        return cmd;
    }
}
