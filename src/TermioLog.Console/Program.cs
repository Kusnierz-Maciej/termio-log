using System.CommandLine;
using System.Globalization;
using TermioLog.Application.Export;
using TermioLog.Hal.Model;

namespace TermioLog.Console;

internal static class Program
{
    // Global options shared by every command (recursive = applies to all subcommands).
    private static readonly Option<bool> MockOption =
        new("--mock") { Description = "Use an in-memory simulated device instead of real hardware.", Recursive = true };

    private static readonly Option<string> DeviceOption =
        new("--device") { Description = "HID product name of the logger.", DefaultValueFactory = _ => "Logger", Recursive = true };

    private static Task<int> Main(string[] args)
    {
        var root = new RootCommand("TermioLog — control a Termoprodukt Logger datalogger.");
        root.Add(MockOption);
        root.Add(DeviceOption);

        root.Add(InfoCommand());
        root.Add(LiveCommand());
        root.Add(ClockCommand());
        root.Add(NameCommand());
        root.Add(IntervalCommand());
        root.Add(StartCommand());
        root.Add(LogCommand());
        root.Add(WrapCommand());
        root.Add(CapacityCommand());
        root.Add(DownloadCommand());

        return root.Parse(args).InvokeAsync();
    }

    // Helper: open device, run the action, dispose.
    private static async Task<int> WithDevice(ParseResult parse, CancellationToken ct, Func<Hal.Devices.ILoggerDevice, Task> body)
    {
        bool mock = parse.GetValue(MockOption);
        string product = parse.GetValue(DeviceOption)!;
        try
        {
            await using var device = await DeviceConnection.OpenAsync(mock, product, ct);
            await body(device);
            return 0;
        }
        catch (OperationCanceledException)
        {
            System.Console.Error.WriteLine("Cancelled.");
            return 130;
        }
        catch (Exception ex)
        {
            System.Console.Error.WriteLine($"Error: {ex.Message}");
            return 1;
        }
    }

    private static Command InfoCommand()
    {
        var cmd = new Command("info", "Show device identity, clock and battery.");
        cmd.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            var info = device.Info;
            var clock = await device.ReadClockAsync(ct);
            var live = await device.ReadLiveAsync(ct);
            System.Console.WriteLine($"Name:        {info.Name}");
            System.Console.WriteLine($"Serial:      {info.SerialNumber}");
            System.Console.WriteLine($"Type:        0x{info.DeviceType:X4}");
            System.Console.WriteLine($"Firmware:    {info.FirmwareVersion}");
            System.Console.WriteLine($"Activated:   {info.IsActivated}");
            System.Console.WriteLine($"Humidity:    {info.HasHumidity}");
            System.Console.WriteLine($"Clock:       {clock:yyyy-MM-dd HH:mm:ss}");
            System.Console.WriteLine($"Battery:     {live.BatteryPercent} %");
        }));
        return cmd;
    }

    private static Command LiveCommand()
    {
        var watch = new Option<bool>("--watch") { Description = "Repeat every second until Ctrl+C." };
        var cmd = new Command("live", "Show the current temperature / humidity.") { watch };
        cmd.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            bool repeat = parse.GetValue(watch);
            do
            {
                var r = await device.ReadLiveAsync(ct);
                string hum = r.Humidity is { } h ? $"  humidity {h:0.0}%" : "";
                System.Console.WriteLine($"{DateTime.Now:HH:mm:ss}  temp {r.Temperature:0.0}°C{hum}");
                if (repeat) await Task.Delay(1000, ct);
            } while (repeat && !ct.IsCancellationRequested);
        }));
        return cmd;
    }

    private static Command ClockCommand()
    {
        var cmd = new Command("clock", "Read or set the device clock.");

        var get = new Command("get", "Read the device clock.");
        get.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
            System.Console.WriteLine((await device.ReadClockAsync(ct)).ToString("yyyy-MM-dd HH:mm:ss"))));

        var toOption = new Option<string?>("--to") { Description = "Date/time to set (yyyy-MM-dd HH:mm:ss)." };
        var nowOption = new Option<bool>("--now") { Description = "Set to the current system time." };
        var set = new Command("set", "Set the device clock.") { toOption, nowOption };
        set.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            DateTime value;
            if (parse.GetValue(nowOption)) value = DateTime.Now;
            else if (parse.GetValue(toOption) is { } s)
                value = DateTime.Parse(s, CultureInfo.InvariantCulture);
            else throw new ArgumentException("Provide --now or --to \"yyyy-MM-dd HH:mm:ss\".");
            await device.SetClockAsync(value, ct);
            System.Console.WriteLine($"Clock set to {value:yyyy-MM-dd HH:mm:ss}.");
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }

    private static Command NameCommand()
    {
        var cmd = new Command("name", "Read or set the device name.");

        var get = new Command("get", "Read the device name.");
        get.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
            System.Console.WriteLine(await device.ReadNameAsync(ct))));

        var value = new Argument<string>("value") { Description = "New name." };
        var set = new Command("set", "Set the device name.") { value };
        set.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            await device.SetNameAsync(parse.GetValue(value)!, ct);
            System.Console.WriteLine("Name set.");
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }

    private static Command IntervalCommand()
    {
        var cmd = new Command("interval", "Read or set the logging interval.");

        var get = new Command("get", "Read the logging interval.");
        get.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
            System.Console.WriteLine((await device.ReadLoggingConfigAsync(ct)).Interval)));

        var value = new Argument<string>("duration") { Description = "Interval, e.g. 00:05:00 or 1.00:00:00." };
        var set = new Command("set", "Set the logging interval.") { value };
        set.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            var ts = TimeSpan.Parse(parse.GetValue(value)!, CultureInfo.InvariantCulture);
            await device.SetIntervalAsync(ts, ct);
            System.Console.WriteLine($"Interval set to {ts}.");
        }));

        cmd.Add(get);
        cmd.Add(set);
        return cmd;
    }

    private static Command StartCommand()
    {
        var mode = new Option<StartMode>("--mode") { Description = "FromComputer | Scheduled | Button.", Required = true };
        var at = new Option<string?>("--at") { Description = "Scheduled start time (yyyy-MM-dd HH:mm:ss), for --mode Scheduled." };
        var cmd = new Command("start", "Configure how recording begins.") { mode, at };
        cmd.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            var m = parse.GetValue(mode);
            DateTime? when = parse.GetValue(at) is { } s ? DateTime.Parse(s, CultureInfo.InvariantCulture) : null;
            await device.SetStartAsync(m, when, ct);
            System.Console.WriteLine($"Start mode set to {m}{(when is { } w ? $" at {w:yyyy-MM-dd HH:mm:ss}" : "")}.");
        }));
        return cmd;
    }

    private static Command LogCommand()
    {
        var cmd = new Command("log", "Start or stop recording now.");

        var start = new Command("start", "Start recording now.");
        start.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            await device.StartLoggingNowAsync(ct);
            System.Console.WriteLine("Recording started.");
        }));

        var stop = new Command("stop", "Stop recording now.");
        stop.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            await device.StopLoggingNowAsync(ct);
            System.Console.WriteLine("Recording stopped.");
        }));

        cmd.Add(start);
        cmd.Add(stop);
        return cmd;
    }

    private static Command WrapCommand()
    {
        var policy = new Argument<MemoryFullPolicy>("policy") { Description = "Overwrite | Stop (when memory is full)." };
        var cmd = new Command("wrap", "Set the memory-full policy.") { policy };
        cmd.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            var p = parse.GetValue(policy);
            await device.SetMemoryFullPolicyAsync(p, ct);
            System.Console.WriteLine($"Memory-full policy set to {p}.");
        }));
        return cmd;
    }

    private static Command CapacityCommand()
    {
        var cmd = new Command("capacity", "Estimate recording capacity / projected end.");
        cmd.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            var config = await device.ReadLoggingConfigAsync(ct);
            int stored = await device.ReadStoredSampleCountAsync(ct);
            var est = device.EstimateCapture(config, stored);
            System.Console.WriteLine($"Interval:        {est.Interval}");
            System.Console.WriteLine($"Max samples:     {est.MaxSamples}");
            System.Console.WriteLine($"Stored:          {est.StoredSamples}");
            System.Console.WriteLine($"Remaining:       {est.RemainingSamples}");
            System.Console.WriteLine($"Full duration:   {est.FullDuration}");
            System.Console.WriteLine(est.IsContinuous
                ? "End:             continuous (overwrites oldest)"
                : $"Estimated end:   {(est.EstimatedEnd is { } e ? e.ToString("yyyy-MM-dd HH:mm:ss") : "unknown (no scheduled start)")}");
        }));
        return cmd;
    }

    private static Command DownloadCommand()
    {
        var output = new Option<FileInfo>("--out", "-o") { Description = "CSV output file.", Required = true };
        var cmd = new Command("download", "Download all stored samples to CSV.") { output };
        cmd.SetAction((parse, ct) => WithDevice(parse, ct, async device =>
        {
            var file = parse.GetValue(output)!;
            var samples = new List<Sample>();
            var progress = new Progress<DownloadProgress>(p =>
                System.Console.Write($"\rDownloading {p.Read}/{p.Total}..."));

            await foreach (var s in device.DownloadAsync(progress, ct))
                samples.Add(s);
            System.Console.WriteLine();

            var info = device.Info;
            var config = await device.ReadLoggingConfigAsync(ct);
            var meta = new ExportMetadata(info.Name, info.SerialNumber, info.FirmwareVersion,
                config.ScheduledStart, config.Interval, info.HasHumidity);

            await using var stream = file.Create();
            await new CsvSampleExporter().ExportAsync(meta, samples, stream, ct);
            System.Console.WriteLine($"Wrote {samples.Count} samples to {file.FullName}.");
        }));
        return cmd;
    }
}
