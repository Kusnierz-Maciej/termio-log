using System.CommandLine;

namespace TermioLog.Console.Commands;

/// <summary>The latched low-battery flag (lowBattery feature, XML line); the level or flag itself is in <c>info</c>.</summary>
internal static class BatteryCommand
{
    public static Command Create()
    {
        var cmd = new Command("battery", "Clear the latched low-battery flag (loggers that report only a flag).");
        var clear = new Command("clear", "Clear the low-battery flag, e.g. after a new battery.");
        clear.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var lowBattery = DeviceCommand.Require(device.LowBattery,
                "This logger has no low-battery flag to clear: it reports its battery level (see `termiolog info`).");
            await lowBattery.ClearAsync(ct);
            bool low = (await device.ReadLiveAsync(ct)).Battery.Low == true;
            if (low) Ui.Warn("Cleared, but the logger reports a low battery again.");
            else Ui.Success("Low-battery flag cleared. Battery: OK.");
        }));
        cmd.Add(clear);
        return cmd;
    }
}
