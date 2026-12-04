using System.CommandLine;
using System.Globalization;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class StartCommand
{
    public static Command Create()
    {
        var mode = new Option<StartMode?>("--mode") { Description = "Button | FromComputer | Scheduled." };
        var at = new Option<string?>("--at") { Description = "Scheduled start time (yyyy-MM-dd HH:mm:ss), for --mode Scheduled." };
        var now = new Option<bool>("--now") { Description = "Switch to FromComputer and start recording now." };
        var cmd = new Command("start", "Configure how recording begins, or start recording now.") { mode, at, now };

        cmd.Validators.Add(result =>
        {
            bool hasNow = result.GetValue(now);
            bool hasMode = result.GetValue(mode) is not null;
            if (hasNow && (hasMode || result.GetValue(at) is not null))
                result.AddError("--now cannot be combined with --mode or --at.");
            else if (!hasNow && !hasMode)
                result.AddError("Give --mode (Button | FromComputer | Scheduled) or --now.");
        });

        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            if (parse.GetValue(now))
            {
                await LogCommand.StartNowAsync(device, ct);
                return;
            }
            var m = parse.GetValue(mode)!.Value;
            DateTime? when = parse.GetValue(at) is { } s ? DateTime.Parse(s, CultureInfo.InvariantCulture) : null;
            await device.SetStartAsync(m, when, ct);
            System.Console.WriteLine($"Start mode set to {m}{(when is { } w ? $" at {w:yyyy-MM-dd HH:mm:ss}" : "")}.");
        }));
        return cmd;
    }
}
