using System.CommandLine;
using Spectre.Console;

namespace TermioLog.Console.Commands;

/// <summary>The latched ↑/↓ alarm arrows (reg 0 high byte).</summary>
internal static class AlarmsCommand
{
    public static Command Create()
    {
        var cmd = new Command("alarms", "Show or reset the latched alarm arrows (↑ above max, ↓ below min).");

        var get = new Command("get", "Show the alarm arrows.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            System.Console.WriteLine(Alarms.Describe(await device.ReadLiveAsync(ct)))));

        var reset = new Command("reset", "Clear the alarm arrows without starting a recording (not while recording).");
        reset.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            await device.ResetAlarmsAsync(ct);
            var live = await device.ReadLiveAsync(ct);
            Ui.Out.MarkupLine($"[green]Alarms reset.[/] Device now reports: {Alarms.Markup(live)}");
            if (live.WentAboveMax || live.WentBelowMin)
                Ui.Warn("The temperature is still outside the thresholds, so the device set the arrow again.");
        }));

        cmd.Add(get);
        cmd.Add(reset);
        return cmd;
    }
}
