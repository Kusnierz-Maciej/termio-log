using System.CommandLine;
using Spectre.Console;
using Spectre.Console.Rendering;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class LiveCommand
{
    public static Command Create()
    {
        var watch = new Option<bool>("--watch") { Description = "Repeat every second until Ctrl+C." };
        var cmd = new Command("live", "Show the current temperature / humidity.") { watch };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var thresholds = await device.ReadThresholdsAsync(ct);

            if (!parse.GetValue(watch))
            {
                Ui.Out.MarkupLine(Line(await device.ReadLiveAsync(ct), thresholds));
                return;
            }

            if (!Ui.Interactive)
            {
                // Redirected: one line per reading, as before.
                while (!ct.IsCancellationRequested)
                {
                    Ui.Out.MarkupLine(Line(await device.ReadLiveAsync(ct), thresholds));
                    await Task.Delay(1000, ct);
                }
                return;
            }

            await Ui.Out.Live(Panel(await device.ReadLiveAsync(ct), thresholds))
                .AutoClear(false)
                .StartAsync(async ctx =>
                {
                    while (!ct.IsCancellationRequested)
                    {
                        await Task.Delay(1000, ct);
                        ctx.UpdateTarget(Panel(await device.ReadLiveAsync(ct), thresholds));
                    }
                });
        }));
        return cmd;
    }

    private static string Line(LiveReading r, Thresholds t)
    {
        string hum = r.Humidity is { } h ? $"  humidity {Humidity(h, t)}" : "";
        string alarms = r.WentAboveMax || r.WentBelowMin ? $"  alarms [red]{Markup.Escape(Alarms.Describe(r))}[/]" : "";
        return $"{DateTime.Now:HH:mm:ss}  temp {Temperature(r.Temperature, t)}{hum}{alarms}";
    }

    private static IRenderable Panel(LiveReading r, Thresholds t)
    {
        var grid = new Grid().AddColumn(new GridColumn().PadRight(2)).AddColumn();
        grid.AddRow(new Markup("[grey]Temperature[/]"), new Markup($"[bold]{Temperature(r.Temperature, t)}[/]  [grey](alarm {t.TempMin:0.0} .. {t.TempMax:0.0} °C)[/]"));
        if (r.Humidity is { } h)
            grid.AddRow(new Markup("[grey]Humidity[/]"), new Markup($"[bold]{Humidity(h, t)}[/]" +
                (t.HumMin is { } lo && t.HumMax is { } hi ? $"  [grey](alarm {lo:0.0} .. {hi:0.0} %RH)[/]" : "")));
        grid.AddRow(new Markup("[grey]Alarms[/]"), new Markup(r.WentAboveMax || r.WentBelowMin
            ? $"[red]{Markup.Escape(Alarms.Describe(r))}[/]" : "[green]none[/]"));
        grid.AddRow(new Markup("[grey]Updated[/]"), new Markup($"{DateTime.Now:HH:mm:ss}  [grey](Ctrl+C to stop)[/]"));
        return new Panel(grid).Header("Live").Border(BoxBorder.Rounded);
    }

    /// <summary>Red above the upper alarm, blue below the lower, green in range.</summary>
    private static string Temperature(float v, Thresholds t) =>
        $"[{(v > t.TempMax ? "red" : v < t.TempMin ? "blue" : "green")}]{v:0.0} °C[/]";

    private static string Humidity(float v, Thresholds t) =>
        $"[{(t.HumMax is { } hi && v > hi ? "red" : t.HumMin is { } lo && v < lo ? "blue" : "green")}]{v:0.0} %RH[/]";
}
