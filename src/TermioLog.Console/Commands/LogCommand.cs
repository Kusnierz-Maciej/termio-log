using System.CommandLine;

namespace TermioLog.Console.Commands;

internal static class LogCommand
{
    public static Command Create()
    {
        var cmd = new Command("log", "Start or stop recording now.");

        var start = new Command("start", "Start recording now.");
        start.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            await device.StartLoggingNowAsync(ct);
            System.Console.WriteLine("Recording started.");
        }));

        var stop = new Command("stop", "Stop recording now.");
        stop.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            await device.StopLoggingNowAsync(ct);
            System.Console.WriteLine("Recording stopped.");
        }));

        cmd.Add(start);
        cmd.Add(stop);
        return cmd;
    }
}
