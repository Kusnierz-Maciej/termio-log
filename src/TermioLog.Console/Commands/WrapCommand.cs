using System.CommandLine;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class WrapCommand
{
    public static Command Create()
    {
        var policy = new Argument<MemoryFullPolicy>("policy") { Description = "Overwrite | Stop (when memory is full)." };
        var cmd = new Command("wrap", "Set the memory-full policy.") { policy };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var p = parse.GetValue(policy);
            await device.SetMemoryFullPolicyAsync(p, ct);
            System.Console.WriteLine($"Memory-full policy set to {p}.");
        }));
        return cmd;
    }
}
