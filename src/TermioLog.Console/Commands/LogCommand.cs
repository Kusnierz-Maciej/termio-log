using System.CommandLine;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class LogCommand
{
    public static Command Create()
    {
        var cmd = new Command("log", "Start or stop recording now.");

        var start = new Command("start", "Start recording now (switches the start mode to FromComputer if needed).");
        start.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, device => StartNowAsync(device, ct)));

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

    /// <summary>
    /// Switch the start mode to FromComputer if needed, start recording, and wait until the device
    /// reports it. Shared by <c>log start</c> and <c>start --now</c>.
    /// </summary>
    internal static async Task StartNowAsync(ILoggerDevice device, CancellationToken ct)
    {
        var previous = await device.StartLoggingNowAsync(ct);
        if (previous != StartMode.FromComputer)
            System.Console.WriteLine($"Start mode was {previous}; switched to FromComputer so recording can start now.");

        // The device sets its logging bit a moment after the command; poll briefly.
        for (int attempt = 0; attempt < 6; attempt++)
        {
            if ((await device.ReadLoggingConfigAsync(ct)).IsLogging)
            {
                System.Console.WriteLine("Recording started.");
                return;
            }
            await Task.Delay(500, ct);
        }
        throw new InvalidOperationException("Start command sent, but the device does not report recording.");
    }
}
