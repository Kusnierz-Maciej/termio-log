using System.CommandLine;
using System.Globalization;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class StartCommand
{
    public static Command Create()
    {
        var mode = new Option<StartMode?>("--mode") { Description = "Button | FromComputer | Scheduled." };
        var at = new Option<string?>("--at") { Description = "Scheduled start time (yyyy-MM-dd HH:mm:ss); switches to Scheduled mode." };
        var now = new Option<bool>("--now") { Description = "Switch to FromComputer and start recording now." };
        var yes = Ui.YesOption();
        var cmd = new Command("start", "Configure how recording begins, or start recording now.") { mode, at, now, yes };

        cmd.Validators.Add(result =>
        {
            bool hasNow = result.GetValue(now);
            var m = result.GetValue(mode);
            bool hasAt = result.GetValue(at) is not null;
            if (hasNow && (m is not null || hasAt))
                result.AddError("--now cannot be combined with --mode or --at.");
            else if (hasAt && m is not null && m != StartMode.Scheduled)
                result.AddError($"--at only applies to Scheduled mode, not {m}.");
            else if (!hasNow && m is null && !hasAt)
                result.AddError("Give --mode (Button | FromComputer | Scheduled), --at, or --now.");
        });

        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            if (parse.GetValue(now))
            {
                await LogCommand.StartNowAsync(device, parse.GetValue(yes), ct);
                return;
            }
            var startMode = DeviceCommand.Require(device.StartMode,
                "This logger has no start mode: choose how it starts and stops with `termiolog triggers set`.");
            DateTime? when = parse.GetValue(at) is { } s ? DateTime.Parse(s, CultureInfo.InvariantCulture) : null;
            // --at alone means a scheduled start.
            var m = parse.GetValue(mode) ?? StartMode.Scheduled;
            var previous = (await startMode.ReadAsync(ct)).Mode;

            // A scheduled start begins a new recording by itself at that time, replacing what is
            // stored. Button and FromComputer only take effect on a later, deliberate start.
            if (m == StartMode.Scheduled && when > DateTime.Now
                && !await LogCommand.ConfirmReplaceStoredAsync(device, $"At {when:yyyy-MM-dd HH:mm:ss} the logger starts a new recording",
                    parse.GetValue(yes), ct))
                return;

            await startMode.SetAsync(m, when, ct);
            if (previous != m)
                Ui.Warn($"Start mode was {previous}; switched to {m}.");
            Ui.Success($"Start mode set to {m}{(when is { } w ? $" at {w:yyyy-MM-dd HH:mm:ss}" : "")}.");
        }));
        return cmd;
    }
}
