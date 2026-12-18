using System.CommandLine;
using Spectre.Console;
using TermioLog.Application.Devices;
using TermioLog.Hal.Diagnostics;
using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;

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
            Ui.Error("--rounds must be at least 1.");
            return 1;
        }

        string? asked = parse.GetValue(DeviceCommand.DeviceOption);
        string product = asked ?? LoggerUsb.ModbusProductName;
        var source = DeviceCommand.Source(parse);
        bool mock = source != DeviceSource.Hardware;
        LoggerLine? line;
        try
        {
            line = source switch
            {
                DeviceSource.Hardware => LoggerUsb.Detect(asked),
                DeviceSource.MockXml => LoggerLine.Xml,
                _ => LoggerLine.Modbus,
            };
        }
        catch (InvalidOperationException ex)
        {
            Ui.Error(ex.Message);
            return 1;
        }
        if (line == LoggerLine.Xml)
        {
            Ui.Error("This is a logger with USB port (FT260, 0403:6030): test is for loggers with a docking station. Use 'termiolog dump' (read-only) for it.");
            return 1;
        }
        using var transport = DeviceConnection.CreateTransport(source);

        try
        {
            transport.Open(product);
        }
        catch (Exception ex)
        {
            Ui.Out.MarkupLine($"[grey]Device[/]  [red]not found[/] ({Markup.Escape(ex.Message)})");
            Ui.Out.WriteLine();
            Ui.Out.WriteLine("Check the cable and that the logger is plugged in. If it is connected through a");
            Ui.Out.WriteLine("dock or hub, unplug and replug the dock: it can stop passing the logger through.");
            return 1;
        }
        Ui.Out.MarkupLine($"[grey]Device[/]  found [bold]{Markup.Escape(product)}[/]{(mock ? " (mock)" : "")}");

        LinkTestResult result;
        try
        {
            result = Ui.Out.Status().Start($"Reading {rounds}× per reply size...", _ => LinkTest.Run(transport, rounds, ct: ct));
        }
        catch (OperationCanceledException)
        {
            Ui.Err.MarkupLine("[yellow]Cancelled.[/]");
            return 130;
        }

        var table = new Table().Border(TableBorder.Rounded)
            .AddColumn("Read").AddColumn(new TableColumn("OK").RightAligned()).AddColumn("Details");
        foreach (var step in result.Steps)
        {
            string label = $"{step.Registers} register{(step.Registers == 1 ? "" : "s")} ({step.ExpectedBytes} bytes)";
            bool allOk = step.Ok == step.Attempts.Count;
            string details;
            if (allOk)
            {
                details = $"avg {step.Attempts.Average(a => a.Elapsed.TotalMilliseconds):0} ms";
            }
            else
            {
                var parts = new List<string>();
                var partial = step.Attempts.Where(a => a.Outcome == ExchangeOutcome.Incomplete).ToList();
                if (step.NoReply > 0) parts.Add($"{step.NoReply} no reply");
                if (partial.Count > 0)
                    parts.Add($"{partial.Count} incomplete (got {partial.Min(a => a.BytesReceived)}–{partial.Max(a => a.BytesReceived)} of {step.ExpectedBytes} bytes)");
                details = string.Join(", ", parts);
            }
            table.AddRow(
                new Markup(Markup.Escape(label)),
                new Markup($"[{(allOk ? "green" : "red")}]{step.Ok}/{step.Attempts.Count}[/]"),
                new Markup(Markup.Escape(details)));
        }
        Ui.Out.Write(table);

        switch (result.Verdict)
        {
            case LinkVerdict.Ok:
                Ui.Out.MarkupLine("[green bold]OK[/] — communication works.");
                return 0;
            case LinkVerdict.NoReply:
                Ui.Out.MarkupLine("[red bold]FAIL[/] — the logger does not answer.");
                Ui.Out.WriteLine("Unplug and replug the logger (and the dock or hub, if any). If another program");
                Ui.Out.WriteLine("(e.g. the vendor app or a browser using WebHID) has it open, close it.");
                return 1;
            case LinkVerdict.LosesBytes:
                Ui.Out.MarkupLine("[red bold]FAIL[/] — longer replies lose bytes.");
                Ui.Out.WriteLine("On Apple Silicon Macs this happens when the logger is plugged in directly or");
                Ui.Out.WriteLine("through a plain USB-C adapter. Connect it through a USB hub or dock instead.");
                return 1;
            default:
                Ui.Out.MarkupLine("[red bold]FAIL[/] — some reads failed.");
                Ui.Out.WriteLine("Try another port or cable, or connect through a USB hub, then run the test again.");
                return 1;
        }
    }
}
