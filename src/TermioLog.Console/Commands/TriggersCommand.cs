using System.CommandLine;
using System.Globalization;
using TermioLog.Application.Devices;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

/// <summary>
/// Start and stop triggers (triggers feature, XML line): what starts and stops a recording besides
/// the computer, in place of the Modbus start mode. Refused on a logger without them.
/// </summary>
internal static class TriggersCommand
{
    public static Command Create()
    {
        var cmd = new Command("triggers", "Read or set what starts and stops a recording (loggers with triggers).");

        var get = new Command("get", "Show the start and stop triggers.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            Print(await Feature(device).ReadAsync(ct))));

        var start = new Option<string?>("--start") { Description = "Start triggers: button, clock, power-on (comma-separated), or none." };
        var stop = new Option<string?>("--stop") { Description = "Stop triggers: button, clock (comma-separated), or none." };
        var startAt = new Option<string?>("--start-at") { Description = "Clock start time (yyyy-MM-dd HH:mm:ss), for the clock start trigger." };
        var stopAt = new Option<string?>("--stop-at") { Description = "Clock stop time (yyyy-MM-dd HH:mm:ss), for the clock stop trigger." };
        var set = new Command("set", "Set the start and stop triggers; what is not given is kept. Not while recording.")
            { start, stop, startAt, stopAt };
        set.Validators.Add(result =>
        {
            if (result.GetValue(start) is null && result.GetValue(stop) is null && result.GetValue(startAt) is null && result.GetValue(stopAt) is null)
                result.AddError("Give --start, --stop, --start-at and/or --stop-at.");
        });
        set.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var triggers = Feature(device);
            var loaded = await triggers.ReadAsync(ct);
            var setting = new TriggerSetting(
                parse.GetValue(start) is { } s ? TriggerRules.ParseStart(s) : loaded.Start,
                parse.GetValue(stop) is { } p ? TriggerRules.ParseStop(p) : loaded.Stop,
                parse.GetValue(startAt) is { } sa ? DateTime.Parse(sa, CultureInfo.InvariantCulture) : loaded.StartTime,
                parse.GetValue(stopAt) is { } pa ? DateTime.Parse(pa, CultureInfo.InvariantCulture) : loaded.StopTime);
            // As the Recording page: the settings are locked while recording.
            if ((await device.ReadLiveAsync(ct)).IsLogging)
                throw new InvalidOperationException("Recording is running: stop it to change the triggers.");
            TriggerRules.Check(setting, loaded, DateTime.Now);
            await triggers.SetAsync(setting, ct);
            if (parse.GetValue(startAt) is not null && !setting.Start.HasFlag(StartTriggers.Clock))
                Ui.Warn("The start time is stored, but does nothing without the clock start trigger (--start clock).");
            if (parse.GetValue(stopAt) is not null && !setting.Stop.HasFlag(StopTriggers.Clock))
                Ui.Warn("The stop time is stored, but does nothing without the clock stop trigger (--stop clock).");
            Ui.Success("Triggers set. Device now reports:");
            Print(await triggers.ReadAsync(ct));
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }

    private static ITriggerFeature Feature(ILoggerDevice device) => DeviceCommand.Require(device.Triggers,
        "This logger has no start and stop triggers: choose how it starts with `termiolog start --mode`.");

    private static void Print(TriggerSetting t) => Ui.KeyValues(
        ("Starts by", Ui.V(TriggerRules.StartText(t, DateTime.Now))),
        ("Stops by", Ui.V(TriggerRules.StopText(t, DateTime.Now))));
}
