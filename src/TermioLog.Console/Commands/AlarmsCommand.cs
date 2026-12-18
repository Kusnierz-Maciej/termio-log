using System.CommandLine;
using Spectre.Console;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

/// <summary>The latched ↑/↓ alarm arrows (reg 0 high byte).</summary>
internal static class AlarmsCommand
{
    public static Command Create()
    {
        var cmd = new Command("alarms", "Show or reset the latched alarm arrows (↑ above max, ↓ below min).");

        var get = new Command("get", "Show the alarm arrows.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            System.Console.WriteLine(Alarms.Describe((await device.ReadLiveAsync(ct)).Alarms))));

        var reset = new Command("reset", "Clear the alarm arrows without starting a recording (not while recording).");
        reset.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            await device.ResetAlarmsAsync(ct);
            var live = await device.ReadLiveAsync(ct);
            Ui.Out.MarkupLine($"[green]Alarms reset.[/] Device now reports: {Alarms.Markup(live.Alarms)}");
            if (live.Alarms.Any)
                Ui.Warn("A reading is still outside the thresholds, so the device set the arrow again.");
        }));

        var temp = new Option<AlarmMode?>("--temp") { Description = "Temperature: Off | Always | Recording (only while recording)." };
        var hum = new Option<AlarmMode?>("--hum") { Description = "Humidity: Off | Always | Recording; humidity models only." };
        var mode = new Command("mode", "Show or set when the thresholds raise an alarm (loggers with USB port; not while recording).") { temp, hum };
        mode.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var feature = DeviceCommand.Require(device.AlarmMode, "This logger has no alarm mode: its thresholds always raise an alarm.");
            AlarmMode? t = parse.GetValue(temp), h = parse.GetValue(hum);
            if (h is not null && !device.Info.HasHumidity) throw new ArgumentException("This logger has no humidity sensor.");
            if (t is not null || h is not null)
            {
                var current = await feature.ReadAsync(ct);
                await feature.SetAsync(new AlarmModes(t ?? current.Temperature, h ?? current.Humidity), ct);
                Ui.Success("Alarm mode set. Device now reports:");
            }
            var now = await feature.ReadAsync(ct);
            var rows = new List<(string, string)> { ("Temperature", now.Temperature.ToString()) };
            if (now.Humidity is { } x) rows.Add(("Humidity", x.ToString()));
            Ui.KeyValues([.. rows]);
        }));

        var state = new Argument<FlashState?>("state") { Description = "On | Off; without it, show the setting.", Arity = ArgumentArity.ZeroOrOne };
        var flash = new Command("flash", "Show or set whether the logger flashes its LED or screen on an alarm (loggers with USB port).") { state };
        flash.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var feature = DeviceCommand.Require(device.AlarmFlash, "This logger has no flash on alarm setting.");
            if (parse.GetValue(state) is { } wanted)
            {
                await feature.SetAsync(wanted == FlashState.On, ct);
                Ui.Success("Flash on alarm set. Device now reports:");
            }
            bool on = await feature.ReadAsync(ct);
            Ui.KeyValues([("Flash on alarm", on ? "On" : "Off")]);
            if (on && device.AlarmMode is { } alarm && await alarm.ReadAsync(ct) is { Temperature: AlarmMode.Off, Humidity: null or AlarmMode.Off })
                Ui.Warn("The alarms are off, so it will not flash: turn them on with `termiolog alarms mode`.");
        }));

        cmd.Add(get);
        cmd.Add(reset);
        cmd.Add(mode);
        cmd.Add(flash);
        return cmd;
    }

    private enum FlashState { Off, On }
}
