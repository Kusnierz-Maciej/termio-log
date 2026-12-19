using System.CommandLine;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class WrapCommand
{
    public static Command Create()
    {
        var policy = new Argument<MemoryFullPolicy>("policy") { Description = "Stop | Overwrite (when memory is full). Overwrite: a logger with USB port drops its oldest samples; one with docking station erases everything and starts again." };
        var cmd = new Command("wrap", "Set the memory-full policy.") { policy };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var memoryFull = DeviceCommand.Require(device.MemoryFull, "This logger has no memory-full setting: it stops when the memory is full.");
            var p = parse.GetValue(policy);
            await memoryFull.SetAsync(p, ct);
            Ui.Success($"Memory-full policy set to {p}.");
            if (p == MemoryFullPolicy.Overwrite && device.Profile.OverwriteStartsOver)
                Ui.Warn("When full, this logger erases everything and starts again. To keep the data, use Stop.");
        }));
        return cmd;
    }
}
