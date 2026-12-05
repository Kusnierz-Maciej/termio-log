using System.CommandLine;

namespace TermioLog.Console.Commands;

internal static class InfoCommand
{
    public static Command Create()
    {
        var cmd = new Command("info", "Show device identity, clock and battery.");
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var info = device.Info;
            var clock = await device.ReadClockAsync(ct);
            var live = await device.ReadLiveAsync(ct);
            string battery = live.BatteryPercent switch
            {
                < 20 => $"[red]{live.BatteryPercent} %[/]",
                < 50 => $"[yellow]{live.BatteryPercent} %[/]",
                _ => $"[green]{live.BatteryPercent} %[/]",
            };
            Ui.KeyValues(
                ("Name", $"[bold]{Ui.V(info.Name)}[/]"),
                ("Serial", Ui.V(info.SerialNumber)),
                // As the vendor app and the web app show them.
                ("Model", info.Model),
                ("Revision", info.HardwareRevision),
                ("Produced", Ui.V(info.ProductionDate?.ToString("yyyy-MM-dd"))),
                ("Activated", info.IsActivated ? Ui.V(info.ActivationDate?.ToString("yyyy-MM-dd") ?? "yes") : "no"),
                ("Humidity", info.HasHumidity ? "yes" : "no"),
                ("Clock", $"{clock:yyyy-MM-dd HH:mm:ss}"),
                ("Battery", battery),
                ("Alarms", Alarms.Markup(live)));
        }));
        return cmd;
    }
}
