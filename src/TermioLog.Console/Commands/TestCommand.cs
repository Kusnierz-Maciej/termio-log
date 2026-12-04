using System.CommandLine;
using TermioLog.Hal.Diagnostics;

namespace TermioLog.Console.Commands;

/// <summary>
/// Read-only check of the USB link: finds the logger, then sends short and long register reads
/// without retries and reports how many replies arrived complete. Does not use
/// <see cref="DeviceCommand.Run"/>, because that connects through the factory, which fails on
/// exactly the links this command is meant to diagnose.
/// </summary>
internal static class TestCommand
{
    public static Command Create()
    {
        var roundsOption = new Option<int>("--rounds")
        {
            Description = "Reads per reply size.",
            DefaultValueFactory = _ => 10,
        };
        var cmd = new Command("test", "Test communication with the logger (read-only).") { roundsOption };
        cmd.SetAction((parse, ct) => Task.Run(() => Execute(parse, parse.GetValue(roundsOption), ct), ct));
        return cmd;
    }

    private static int Execute(ParseResult parse, int rounds, CancellationToken ct)
    {
        if (rounds < 1)
        {
            System.Console.Error.WriteLine("Error: --rounds must be at least 1.");
            return 1;
        }

        bool mock = parse.GetValue(DeviceCommand.MockOption);
        string product = parse.GetValue(DeviceCommand.DeviceOption)!;
        using var transport = DeviceConnection.CreateTransport(mock);

        try
        {
            transport.Open(product);
        }
        catch (Exception ex)
        {
            System.Console.WriteLine($"Device:  not found ({ex.Message})");
            System.Console.WriteLine();
            System.Console.WriteLine("Check the cable and that the logger is plugged in. If it is connected through a");
            System.Console.WriteLine("dock or hub, unplug and replug the dock: it can stop passing the logger through.");
            return 1;
        }
        System.Console.WriteLine($"Device:  found \"{product}\"{(mock ? " (mock)" : "")}");

        LinkTestResult result;
        try
        {
            result = LinkTest.Run(transport, rounds, ct: ct);
        }
        catch (OperationCanceledException)
        {
            System.Console.Error.WriteLine("Cancelled.");
            return 130;
        }

        foreach (var step in result.Steps)
        {
            string label = $"{step.Registers} register{(step.Registers == 1 ? "" : "s")} ({step.ExpectedBytes} bytes)";
            string line = $"Read {label,-24} {step.Ok}/{step.Attempts.Count} ok";
            if (step.Ok < step.Attempts.Count)
            {
                var partial = step.Attempts.Where(a => a.Outcome == ExchangeOutcome.Incomplete).ToList();
                if (step.NoReply > 0) line += $", {step.NoReply} no reply";
                if (partial.Count > 0)
                    line += $", {partial.Count} incomplete (got {partial.Min(a => a.BytesReceived)}–{partial.Max(a => a.BytesReceived)} of {step.ExpectedBytes} bytes)";
            }
            else
            {
                line += $", avg {step.Attempts.Average(a => a.Elapsed.TotalMilliseconds):0} ms";
            }
            System.Console.WriteLine(line);
        }

        System.Console.WriteLine();
        switch (result.Verdict)
        {
            case LinkVerdict.Ok:
                System.Console.WriteLine("Result:  OK — communication works.");
                return 0;
            case LinkVerdict.NoReply:
                System.Console.WriteLine("Result:  FAIL — the logger does not answer.");
                System.Console.WriteLine("Unplug and replug the logger (and the dock or hub, if any). If another program");
                System.Console.WriteLine("(e.g. the vendor app or a browser using WebHID) has it open, close it.");
                return 1;
            case LinkVerdict.LosesBytes:
                System.Console.WriteLine("Result:  FAIL — longer replies lose bytes.");
                System.Console.WriteLine("On Apple Silicon Macs this happens when the logger is plugged in directly or");
                System.Console.WriteLine("through a plain USB-C adapter. Connect it through a USB hub or dock instead.");
                return 1;
            default:
                System.Console.WriteLine("Result:  FAIL — some reads failed.");
                System.Console.WriteLine("Try another port or cable, or connect through a USB hub, then run the test again.");
                return 1;
        }
    }
}
