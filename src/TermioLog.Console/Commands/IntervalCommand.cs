using System.CommandLine;
using System.Globalization;
using TermioLog.Application.Devices;

namespace TermioLog.Console.Commands;

internal static class IntervalCommand
{
    public static Command Create()
    {
        var cmd = new Command("interval", "Read or set the logging interval.");

        var get = new Command("get", "Read the logging interval.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            System.Console.WriteLine((await device.ReadLoggingConfigAsync(ct)).Interval)));

        var value = new Argument<string>("duration") { Description = "Interval, e.g. 00:05:00 or 1.00:00:00." };
        var set = new Command("set", "Set the logging interval.") { value };
        set.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var ts = TimeSpan.Parse(parse.GetValue(value)!, CultureInfo.InvariantCulture);
            ProfileChecks.CheckInterval(device.Profile, ts);
            await device.SetIntervalAsync(ts, ct);
            Ui.Success($"Interval set to {ts}.");
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }
}
