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
            System.Console.WriteLine($"Name:        {info.Name}");
            System.Console.WriteLine($"Serial:      {info.SerialNumber}");
            System.Console.WriteLine($"Type:        0x{info.DeviceType:X4}");
            System.Console.WriteLine($"Firmware:    {info.FirmwareVersion}");
            System.Console.WriteLine($"Produced:    {info.ProductionDate?.ToString("yyyy-MM-dd") ?? "-"}");
            System.Console.WriteLine($"Activated:   {info.IsActivated}"
                + (info.ActivationDate is { } a ? $" ({a:yyyy-MM-dd})" : ""));
            System.Console.WriteLine($"Humidity:    {info.HasHumidity}");
            System.Console.WriteLine($"Clock:       {clock:yyyy-MM-dd HH:mm:ss}");
            System.Console.WriteLine($"Battery:     {live.BatteryPercent} %");
            System.Console.WriteLine($"Alarms:      {Alarms.Describe(live)}");
        }));
        return cmd;
    }
}
