using System.CommandLine;
using Spectre.Console;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class LogCommand
{
    public static Command Create()
    {
        var cmd = new Command("log", "Start or stop recording now.");

        var yes = Ui.YesOption();
        var start = new Command("start", "Start recording now (switches the start mode to FromComputer if needed).") { yes };
        start.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, device => StartNowAsync(device, parse.GetValue(yes), ct)));

        var stop = new Command("stop", "Stop recording now.");
        stop.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            await device.StopLoggingNowAsync(ct);
            // The logger clears its recording flag a moment later: wait for it, as the web app does.
            bool logging = true;
            for (int i = 0; i < 6 && logging; i++)
            {
                await Task.Delay(500, ct);
                logging = (await device.ReadLiveAsync(ct)).IsLogging;
            }
            if (logging) Ui.Warn("The logger still reports recording after 3 s. Check again with 'termiolog capacity' or the logger's display.");
            else Ui.Success("Recording stopped.");
        }));

        cmd.Add(start);
        cmd.Add(stop);
        return cmd;
    }

    /// <summary>
    /// Switch the start mode to FromComputer if needed (a logger with a start mode), start
    /// recording, and wait until the device reports it. Shared by <c>log start</c> and
    /// <c>start --now</c>. Asks first when stored samples would be replaced, unless
    /// <paramref name="yes"/>.
    /// </summary>
    internal static async Task StartNowAsync(ILoggerDevice device, bool yes, CancellationToken ct)
    {
        if (!await ConfirmReplaceStoredAsync(device, "This starts a new recording", yes, ct))
            return;

        // A logger with a start mode is switched to FromComputer to start: say so when it was another.
        StartMode? previous = device.StartMode is { } mode ? (await mode.ReadAsync(ct)).Mode : null;
        await device.StartLoggingNowAsync(ct);
        if (previous is not null && previous != StartMode.FromComputer)
            Ui.Warn($"Start mode was {previous}; switched to FromComputer so recording can start now.");

        // The device sets its logging bit a moment after the command; poll briefly.
        for (int attempt = 0; attempt < 6; attempt++)
        {
            if ((await device.ReadLiveAsync(ct)).IsLogging)
            {
                Ui.Success(device.Profile.MultipleRecordings
                    ? "Recording started (added after the recordings stored)." : "Recording started.");
                return;
            }
            await Task.Delay(500, ct);
        }
        throw new InvalidOperationException("Start command sent, but the device does not report recording.");
    }

    /// <summary>
    /// A new recording replaces the stored samples. If there are any, say how many and ask.
    /// Returns false (and says so) when the user declines. Nothing to ask on a logger that keeps
    /// several recordings (<see cref="DeviceProfile.MultipleRecordings"/>): a start adds one.
    /// </summary>
    internal static async Task<bool> ConfirmReplaceStoredAsync(ILoggerDevice device, string what, bool yes, CancellationToken ct)
    {
        if (yes || device.Profile.MultipleRecordings) return true;
        int stored = await device.ReadStoredSampleCountAsync(ct);
        if (stored == 0) return true;
        Ui.Warn($"{what}, which replaces the {stored} sample{(stored == 1 ? "" : "s")} stored on the logger.");
        Ui.Out.MarkupLine($"[grey]To keep {(stored == 1 ? "it" : "them")}, run [bold]termiolog download -o file.csv[/] first.[/]");
        if (Ui.Confirm("Continue?", yes: false)) return true;
        Ui.Out.WriteLine("Nothing changed.");
        return false;
    }
}
