using System.CommandLine;
using Spectre.Console;
using TermioLog.Hal.Devices;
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
            Print(await Feature(device).ReadAsync(ct))));

        var temp = new Option<float?>("--temp") { Description = $"Temperature correction, °C ({Codec.CorrectionMin}..{Codec.CorrectionMax}, 0.1 steps)." };
        var hum = new Option<float?>("--hum") { Description = $"Humidity correction, %RH ({Codec.CorrectionMin}..{Codec.CorrectionMax}); humidity models only." };
        var unset = new Option<bool>("--unset") { Description = "Return all corrections to \"not set\" (raw low byte 0xFF, as from the factory)." };
        var yes = Ui.YesOption();
        var save = new Command("save", "Write calibration corrections to the device; values not given are kept.")
            { temp, hum, unset, yes };
        save.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            var calibration = Feature(device);
            float? newTemp = parse.GetValue(temp), newHum = parse.GetValue(hum);
            if (parse.GetValue(unset))
            {
                if (newTemp is not null || newHum is not null)
                    throw new ArgumentException("--unset cannot be combined with --temp/--hum.");
                await Unset(calibration, parse.GetValue(yes), ct);
                return;
            }
            if (newTemp is null && newHum is null)
                throw new ArgumentException("Give --temp and/or --hum, or --unset.");
            if (newHum is not null && !device.Info.HasHumidity)
                throw new ArgumentException("This logger has no humidity sensor.");

            var current = await calibration.ReadAsync(ct);
            // Only the values given are written; validate them before asking.
            ushort? newTempRaw = newTemp is { } t ? Codec.EncodeCorrection(current.TempRaw ?? 0, t) : null;
            ushort? newHumRaw = newHum is { } h ? Codec.EncodeCorrection(current.HumRaw ?? 0, h) : null;

            Ui.Out.MarkupLine("[bold]Current[/]");
            Print(current);
            Ui.Out.MarkupLine("[bold]Will write[/]");
            var rows = new List<(string, string)>();
            if (newTempRaw is { } nt) rows.Add(("Temperature", Row(Value(newTemp, "°C"), $"0x{nt:X4}")));
            if (newHumRaw is { } nh) rows.Add(("Humidity", Row(Value(newHum, "%RH"), $"0x{nh:X4}")));
            Ui.KeyValues([.. rows]);

            if (!Ui.Confirm("Write calibration to the device?", parse.GetValue(yes)))
            {
                Ui.Out.WriteLine("Not written.");
                return;
            }
            await calibration.SetAsync(new Calibration(newTemp, newHum), ct);
            Ui.Success("Saved. Device now reports:");
            Print(await calibration.ReadAsync(ct));
            Ui.Warn("This may have no effect: on a tested TERMIOPLUS even +10 changed neither the readings, "
                + "the recorded samples nor the display. Check the logger's display.");
        }));

        cmd.Add(get);
        cmd.Add(save);
        return cmd;
    }

    /// <summary>The offset calibration feature, or a refusal on a logger without it.</summary>
    private static IOffsetCalibrationFeature Feature(ILoggerDevice device) =>
        DeviceCommand.Require(device.OffsetCalibration, "This logger has no offset calibration.");

    private static async Task Unset(IOffsetCalibrationFeature calibration, bool yes, CancellationToken ct)
    {
        var current = await calibration.ReadAsync(ct);
        Ui.Out.MarkupLine("[bold]Current[/]");
        Print(current);
        Ui.Out.MarkupLine("[bold]Will write[/]");
        var rows = new List<(string, string)>
            { ("Temperature", Row("not set", $"0x{Codec.EncodeCorrectionNotSet(current.TempRaw ?? 0):X4}")) };
        if (current.HumRaw is { } hr)
            rows.Add(("Humidity", Row("not set", $"0x{Codec.EncodeCorrectionNotSet(hr):X4}")));
        Ui.KeyValues([.. rows]);

        if (!Ui.Confirm("Reset calibration to not set?", yes))
        {
            Ui.Out.WriteLine("Not written.");
            return;
        }
        await calibration.UnsetAsync(ct);
        Ui.Success("Saved. Device now reports:");
        Print(await calibration.ReadAsync(ct));
    }

    private static void Print(Calibration c)
    {
        var rows = new List<(string, string)> { ("Temperature", Row(Value(c.TempOffset, "°C"), Raw(c.TempRaw))) };
        if (c.HumRaw is not null)
            rows.Add(("Humidity", Row(Value(c.HumOffset, "%RH"), Raw(c.HumRaw))));
        Ui.KeyValues([.. rows]);
    }

    /// <summary>Signed offset with unit, or "not set" for an erased register (low byte 0xFF).</summary>
    private static string Value(float? v, string unit) => v is { } x ? $"{x.ToString("+0.0;-0.0;0.0")} {unit}" : "not set";
    private static string Raw(ushort? w) => w is { } x ? $"0x{x:X4}" : "-";

    /// <summary>Value plus its raw register word, dimmed.</summary>
    private static string Row(string value, string raw) => $"{Ui.V(value),-10} [grey](raw {raw})[/]";
}
