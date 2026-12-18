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
            // The display's MIN / MAX, on a logger that keeps them (displayMinMax).
            async Task<MinMaxValues?> Display() => device.DisplayMinMax is { } d ? await d.ReadAsync(ct) : null;

            if (!parse.GetValue(watch))
            {
                Ui.Out.MarkupLine(Line(await device.ReadLiveAsync(ct), thresholds, await Display(), device.Profile.TemperatureDecimals));
                return;
            }

            if (!Ui.Interactive)
            {
                // Redirected: one line per reading, as before.
                while (!ct.IsCancellationRequested)
                {
                    Ui.Out.MarkupLine(Line(await device.ReadLiveAsync(ct), thresholds, await Display(), device.Profile.TemperatureDecimals));
                    await Task.Delay(1000, ct);
                }
                return;
            }

            await Ui.Out.Live(Panel(await device.ReadLiveAsync(ct), thresholds, await Display(), device.Profile.TemperatureDecimals))
                .AutoClear(false)
                .StartAsync(async ctx =>
                {
                    while (!ct.IsCancellationRequested)
                    {
                        await Task.Delay(1000, ct);
                        ctx.UpdateTarget(Panel(await device.ReadLiveAsync(ct), thresholds, await Display(), device.Profile.TemperatureDecimals));
                    }
                });
        }));
        return cmd;
    }

    private static string Line(LiveReading r, Thresholds t, MinMaxValues? display, int decimals)
    {
        string hum = r.Humidity is { } h ? $"  humidity {Humidity(h, t)}" : "";
        string alarms = r.Alarms.Any ? $"  alarms [red]{Markup.Escape(Alarms.Describe(r.Alarms))}[/]" : "";
        string shown = display is { } d ? $"  display {DisplayText(d, decimals)}" : "";
        return $"{DateTime.Now:HH:mm:ss}  temp {Temperature(r.Temperature, t, decimals)}{hum}{alarms}{shown}";
    }

    /// <summary>"MIN 2.3 MAX 11.1 °C", plus humidity when the logger has it.</summary>
    private static string DisplayText(MinMaxValues d, int decimals) =>
        $"MIN {Fixed(d.TempMin, decimals)} MAX {Fixed(d.TempMax, decimals)} °C" + (d.HumMin is { } lo && d.HumMax is { } hi ? $", MIN {lo:0.0} MAX {hi:0.0} %RH" : "");

    private static IRenderable Panel(LiveReading r, Thresholds t, MinMaxValues? display, int decimals)
    {
        var grid = new Grid().AddColumn(new GridColumn().PadRight(2)).AddColumn();
        grid.AddRow(new Markup("[grey]Temperature[/]"), new Markup($"[bold]{Temperature(r.Temperature, t, decimals)}[/]  [grey](alarm {t.TempMin:0.0#} .. {t.TempMax:0.0#} °C)[/]"));
        if (r.Humidity is { } h)
            grid.AddRow(new Markup("[grey]Humidity[/]"), new Markup($"[bold]{Humidity(h, t)}[/]" +
                (t.HumMin is { } lo && t.HumMax is { } hi ? $"  [grey](alarm {lo:0.0#} .. {hi:0.0#} %RH)[/]" : "")));
        grid.AddRow(new Markup("[grey]Alarms[/]"), new Markup(Alarms.Markup(r.Alarms)));
        if (display is { } d)
            grid.AddRow(new Markup("[grey]Display[/]"), new Markup(DisplayText(d, decimals)));
        grid.AddRow(new Markup("[grey]Updated[/]"), new Markup($"{DateTime.Now:HH:mm:ss}  [grey](Ctrl+C to stop)[/]"));
        return new Panel(grid).Header("Live").Border(BoxBorder.Rounded);
    }

    /// <summary>Red above the upper alarm, blue below the lower, green in range.</summary>
    private static string Temperature(float v, Thresholds t, int decimals) =>
        $"[{(v > t.TempMax ? "red" : v < t.TempMin ? "blue" : "green")}]{Fixed(v, decimals)} °C[/]";

    private static string Fixed(float v, int decimals) => v.ToString($"F{decimals}");

    private static string Humidity(float v, Thresholds t) =>
        $"[{(t.HumMax is { } hi && v > hi ? "red" : t.HumMin is { } lo && v < lo ? "blue" : "green")}]{v:0.0} %RH[/]";
}
