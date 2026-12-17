using System.CommandLine;
using TermioLog.Console.Commands;

namespace TermioLog.Console;

internal static class Program
{
    private static Task<int> Main(string[] args)
    {
        var root = new RootCommand("TermioLog — control a Termoprodukt Logger datalogger.");
        root.Add(DeviceCommand.MockOption);
        root.Add(DeviceCommand.MockHumidityOption);
        root.Add(DeviceCommand.MockXmlOption);
        root.Add(DeviceCommand.DeviceOption);

        root.Add(TestCommand.Create());
        root.Add(DumpCommand.Create());
        root.Add(InfoCommand.Create());
        root.Add(LiveCommand.Create());
        root.Add(ClockCommand.Create());
        root.Add(NameCommand.Create());
        root.Add(IntervalCommand.Create());
        root.Add(StartCommand.Create());
        root.Add(LogCommand.Create());
        root.Add(TriggersCommand.Create());
        root.Add(WrapCommand.Create());
        root.Add(ThresholdsCommand.Create());
        root.Add(CalibrateCommand.Create());
        root.Add(AlarmsCommand.Create());
        root.Add(BatteryCommand.Create());
        root.Add(CapacityCommand.Create());
        root.Add(DownloadCommand.Create());
        root.Add(EraseCommand.Create());

        return root.Parse(args).InvokeAsync();
    }
}
