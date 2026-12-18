using System.CommandLine;
using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

internal static class ThresholdsCommand
{
    public static Command Create()
    {
        var cmd = new Command("thresholds", "Read or set the alarm thresholds.");

        var get = new Command("get", "Read the alarm thresholds.");
        get.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
            Print(await device.ReadThresholdsAsync(ct))));

        var tMin = new Option<float?>("--temp-min") { Description = $"Lower temperature alarm, °C ({ThresholdLimits.TempMin}..{ThresholdLimits.TempMax})." };
        var tMax = new Option<float?>("--temp-max") { Description = $"Upper temperature alarm, °C ({ThresholdLimits.TempMin}..{ThresholdLimits.TempMax})." };
        var hMin = new Option<float?>("--hum-min") { Description = $"Lower humidity alarm, %RH ({ThresholdLimits.HumMin}..{ThresholdLimits.HumMax}); humidity models only." };
        var hMax = new Option<float?>("--hum-max") { Description = $"Upper humidity alarm, %RH ({ThresholdLimits.HumMin}..{ThresholdLimits.HumMax}); humidity models only." };
        var set = new Command("set", "Set alarm thresholds; values not given are kept. Not allowed while logging.")
            { tMin, tMax, hMin, hMax };
        set.SetAction((parse, ct) => DeviceCommand.Run(parse, ct, async device =>
        {
            float? newTMin = parse.GetValue(tMin), newTMax = parse.GetValue(tMax);
            float? newHMin = parse.GetValue(hMin), newHMax = parse.GetValue(hMax);
            if (newTMin is null && newTMax is null && newHMin is null && newHMax is null)
                throw new ArgumentException("Give at least one of --temp-min, --temp-max, --hum-min, --hum-max.");
            if ((newHMin ?? newHMax) is not null && !device.Info.HasHumidity)
                throw new ArgumentException("This logger has no humidity sensor.");

            var current = await device.ReadThresholdsAsync(ct);
            var wanted = new Thresholds(
                newTMin ?? current.TempMin, newTMax ?? current.TempMax,
                newHMin ?? current.HumMin, newHMax ?? current.HumMax);
            await device.SetThresholdsAsync(wanted, ct);

            Ui.Success("Thresholds set. Device now reports:");
            Print(await device.ReadThresholdsAsync(ct));
            if (device.AlarmMode is { } alarm)
            {
                var modes = await alarm.ReadAsync(ct);
                bool tempOff = (newTMin ?? newTMax) is not null && modes.Temperature == AlarmMode.Off;
                bool humOff = (newHMin ?? newHMax) is not null && modes.Humidity == AlarmMode.Off;
                if (tempOff || humOff)
                    Ui.Warn($"The {(tempOff && humOff ? "alarms are" : tempOff ? "temperature alarm is" : "humidity alarm is")} off, so these thresholds do nothing until you set `alarms mode`.");
            }
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }

    private static void Print(Thresholds t)
    {
        var rows = new List<(string, string)> { ("Temperature", $"{t.TempMin:0.0#} .. {t.TempMax:0.0#} °C") };
        if (t.HumMin is { } lo && t.HumMax is { } hi)
            rows.Add(("Humidity", $"{lo:0.0#} .. {hi:0.0#} %RH"));
        Ui.KeyValues([.. rows]);
    }
}
