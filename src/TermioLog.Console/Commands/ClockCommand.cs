using System.CommandLine;
using System.Globalization;

namespace TermioLog.Console.Commands;

internal static class ClockCommand
{
    public static Command Create()
    {
        var cmd = new Command("clock", "Read or set the device clock.");

        var get = new Command("get", "Read the device clock.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            System.Console.WriteLine((await device.ReadClockAsync(ct)).ToString("yyyy-MM-dd HH:mm:ss"))));

        var toOption = new Option<string?>("--to") { Description = "Date/time to set (yyyy-MM-dd HH:mm:ss)." };
        var nowOption = new Option<bool>("--now") { Description = "Set to the current system time." };
        var set = new Command("set", "Set the device clock.") { toOption, nowOption };
        set.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            DateTime value;
            if (parse.GetValue(nowOption)) value = DateTime.Now;
            else if (parse.GetValue(toOption) is { } s)
                value = DateTime.Parse(s, CultureInfo.InvariantCulture);
            else throw new ArgumentException("Provide --now or --to \"yyyy-MM-dd HH:mm:ss\".");
            await device.SetClockAsync(value, ct);
            System.Console.WriteLine($"Clock set to {value:yyyy-MM-dd HH:mm:ss}.");
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }
}
