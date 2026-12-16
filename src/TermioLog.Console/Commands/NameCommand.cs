using System.CommandLine;
using TermioLog.Application.Devices;

namespace TermioLog.Console.Commands;

internal static class NameCommand
{
    public static Command Create()
    {
        var cmd = new Command("name", "Read or set the device name.");

        var get = new Command("get", "Read the device name.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            System.Console.WriteLine(await device.ReadNameAsync(ct))));

        var value = new Argument<string>("value") { Description = "New name." };
        var set = new Command("set", "Set the device name.") { value };
        set.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            string name = parse.GetValue(value)!;
            ProfileChecks.CheckName(device.Profile, name);
            await device.SetNameAsync(name, ct);
            Ui.Success("Name set.");
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }
}
