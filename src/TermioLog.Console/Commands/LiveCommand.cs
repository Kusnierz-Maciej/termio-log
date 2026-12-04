using System.CommandLine;

namespace TermioLog.Console.Commands;

internal static class LiveCommand
{
    public static Command Create()
    {
        var watch = new Option<bool>("--watch") { Description = "Repeat every second until Ctrl+C." };
        var cmd = new Command("live", "Show the current temperature / humidity.") { watch };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            bool repeat = parse.GetValue(watch);
            do
            {
                var r = await device.ReadLiveAsync(ct);
                string hum = r.Humidity is { } h ? $"  humidity {h:0.0}%" : "";
                string alarms = r.WentAboveMax || r.WentBelowMin ? $"  alarms {Alarms.Describe(r)}" : "";
                System.Console.WriteLine($"{DateTime.Now:HH:mm:ss}  temp {r.Temperature:0.0}°C{hum}{alarms}");
                if (repeat) await Task.Delay(1000, ct);
            } while (repeat && !ct.IsCancellationRequested);
        }));
        return cmd;
    }
}
