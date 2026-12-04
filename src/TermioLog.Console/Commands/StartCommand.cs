using System.CommandLine;
using System.Globalization;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class StartCommand
{
    public static Command Create()
    {
        var mode = new Option<StartMode>("--mode") { Description = "FromComputer | Scheduled | Button.", Required = true };
        var at = new Option<string?>("--at") { Description = "Scheduled start time (yyyy-MM-dd HH:mm:ss), for --mode Scheduled." };
        var cmd = new Command("start", "Configure how recording begins.") { mode, at };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var m = parse.GetValue(mode);
            DateTime? when = parse.GetValue(at) is { } s ? DateTime.Parse(s, CultureInfo.InvariantCulture) : null;
            await device.SetStartAsync(m, when, ct);
            System.Console.WriteLine($"Start mode set to {m}{(when is { } w ? $" at {w:yyyy-MM-dd HH:mm:ss}" : "")}.");
        }));
        return cmd;
    }
}
