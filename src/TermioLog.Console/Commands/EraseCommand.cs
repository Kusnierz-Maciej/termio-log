using System.CommandLine;
using Spectre.Console;

namespace TermioLog.Console.Commands;

/// <summary>
/// Erase every recording on the logger (erase feature, XML line). Asks first, refused while
/// recording, and refused on a logger without it (Modbus: a new recording replaces the old one).
/// </summary>
internal static class EraseCommand
{
    public static Command Create()
    {
        var yes = Ui.YesOption();
        var cmd = new Command("erase", "Erase every recording stored on the logger (loggers that can; not while recording).") { yes };
        cmd.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var erase = DeviceCommand.Require(device.Erase,
                "This logger cannot erase its memory: a new recording replaces the samples stored.");
            if ((await device.ReadLiveAsync(ct)).IsLogging)
                throw new InvalidOperationException("Stop recording first: the logger cannot erase while recording.");
            int stored = await device.ReadStoredSampleCountAsync(ct);
            if (stored > 0)
            {
                Ui.Warn($"This erases every recording stored on the logger ({device.Profile.StoredText(stored)}). It cannot be undone.");
                Ui.Out.MarkupLine($"[grey]To keep {(stored == 1 ? "it" : "them")}, run [bold]termiolog download -o file.csv[/] first.[/]");
            }
            else
                Ui.Out.WriteLine("The logger reports no samples stored.");
            if (!Ui.Confirm("Erase the logger's memory?", parse.GetValue(yes)))
            {
                Ui.Out.WriteLine("Nothing erased.");
                return;
            }
            await erase.EraseAsync(ct);
            Ui.Success($"Memory erased. Stored now: {device.Profile.StoredText(await device.ReadStoredSampleCountAsync(ct))}.");
        }));
        return cmd;
    }
}
