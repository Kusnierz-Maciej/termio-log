using System.CommandLine;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;

namespace TermioLog.Console.Commands;

/// <summary>
/// Calibration corrections (regs 300/301). In the vendor app this is a hidden service tab
/// (Ctrl+Shift+S), set during production — so writes show old → new and ask for confirmation.
/// </summary>
internal static class CalibrateCommand
{
    public static Command Create()
    {
        var cmd = new Command("calibrate", "Read or save the calibration corrections (service setting).");

        var get = new Command("get", "Read the calibration corrections, with raw register values.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            Print(await device.ReadCalibrationAsync(ct))));

        var temp = new Option<float?>("--temp") { Description = $"Temperature correction, °C ({Codec.CorrectionMin}..{Codec.CorrectionMax}, 0.1 steps)." };
        var hum = new Option<float?>("--hum") { Description = $"Humidity correction, %RH ({Codec.CorrectionMin}..{Codec.CorrectionMax}); humidity models only." };
        var unset = new Option<bool>("--unset") { Description = "Return all corrections to \"not set\" (raw low byte 0xFF, as from the factory)." };
        var yes = new Option<bool>("--yes") { Description = "Skip the confirmation prompt." };
        var save = new Command("save", "Write calibration corrections to the device; values not given are kept.")
            { temp, hum, unset, yes };
        save.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            float? newTemp = parse.GetValue(temp), newHum = parse.GetValue(hum);
            if (parse.GetValue(unset))
            {
                if (newTemp is not null || newHum is not null)
                    throw new ArgumentException("--unset cannot be combined with --temp/--hum.");
                await Unset(device, parse.GetValue(yes), ct);
                return;
            }
            if (newTemp is null && newHum is null)
                throw new ArgumentException("Give --temp and/or --hum, or --unset.");
            if (newHum is not null && !device.Info.HasHumidity)
                throw new ArgumentException("This logger has no humidity sensor.");

            var current = await device.ReadCalibrationAsync(ct);
            // Only the values given are written; validate them before asking.
            ushort? newTempRaw = newTemp is { } t ? Codec.EncodeCorrection(current.TempRaw ?? 0, t) : null;
            ushort? newHumRaw = newHum is { } h ? Codec.EncodeCorrection(current.HumRaw ?? 0, h) : null;

            System.Console.WriteLine("Current:");
            Print(current);
            System.Console.WriteLine("Will write:");
            if (newTempRaw is { } nt)
                System.Console.WriteLine($"  Temperature: {Value(newTemp, "°C"),-10} (raw 0x{nt:X4})");
            if (newHumRaw is { } nh)
                System.Console.WriteLine($"  Humidity:    {Value(newHum, "%RH"),-10} (raw 0x{nh:X4})");

            if (!parse.GetValue(yes) && !Confirm("Write calibration to the device?"))
            {
                System.Console.WriteLine("Not written.");
                return;
            }
            await device.SetCalibrationAsync(new Calibration(newTemp, newHum), ct);
            System.Console.WriteLine("Saved. Device now reports:");
            Print(await device.ReadCalibrationAsync(ct));
        }));

        cmd.Add(get);
        cmd.Add(save);
        return cmd;
    }

    private static async Task Unset(Hal.Devices.ILoggerDevice device, bool yes, CancellationToken ct)
    {
        var current = await device.ReadCalibrationAsync(ct);
        System.Console.WriteLine("Current:");
        Print(current);
        System.Console.WriteLine("Will write:");
        System.Console.WriteLine($"  Temperature: {"not set",-10} (raw 0x{Codec.EncodeCorrectionNotSet(current.TempRaw ?? 0):X4})");
        if (current.HumRaw is { } hr)
            System.Console.WriteLine($"  Humidity:    {"not set",-10} (raw 0x{Codec.EncodeCorrectionNotSet(hr):X4})");

        if (!yes && !Confirm("Reset calibration to not set?"))
        {
            System.Console.WriteLine("Not written.");
            return;
        }
        await device.UnsetCalibrationAsync(ct);
        System.Console.WriteLine("Saved. Device now reports:");
        Print(await device.ReadCalibrationAsync(ct));
    }

    private static void Print(Calibration c)
    {
        System.Console.WriteLine($"  Temperature: {Value(c.TempOffset, "°C"),-10} (raw {Raw(c.TempRaw)})");
        if (c.HumRaw is not null)
            System.Console.WriteLine($"  Humidity:    {Value(c.HumOffset, "%RH"),-10} (raw {Raw(c.HumRaw)})");
    }

    /// <summary>Signed offset with unit, or "not set" for an erased register (low byte 0xFF).</summary>
    private static string Value(float? v, string unit) => v is { } x ? $"{x.ToString("+0.0;-0.0;0.0")} {unit}" : "not set";
    private static string Raw(ushort? w) => w is { } x ? $"0x{x:X4}" : "-";

    private static bool Confirm(string question)
    {
        if (System.Console.IsInputRedirected)
            throw new InvalidOperationException("No terminal to confirm on; pass --yes to write.");
        System.Console.Write($"{question} [y/N] ");
        return System.Console.ReadLine()?.Trim().ToLowerInvariant() is "y" or "yes";
    }
}
