using System.CommandLine;
using System.Reflection;
using Spectre.Console;
using TermioLog.Application.Devices;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Console.Commands;

/// <summary>
/// Read-only dump of an XML-line logger (FT260 bridge, <c>0403:6030</c>): sends only the reading
/// commands (<see cref="XmlDump.Allowed"/>) and writes every reply, as bytes and text, to one JSON
/// file for testdata/. Like <see cref="TestCommand"/>, it does not go through the device factory:
/// it is meant for loggers the app does not know yet.
/// </summary>
internal static class DumpCommand
{
    public static Command Create()
    {
        var outOption = new Option<string?>("--out") { Description = "The JSON file to write (default: termiolog-dump-<date>-<time>.json)." };
        var onlyOption = new Option<string?>("--only") { Description = $"Only these commands, e.g. \"c,a\" (allowed: {string.Join(' ', XmlDump.Allowed)})." };
        var cmd = new Command("dump", "Read everything from a logger with USB port into a file, changing nothing (read-only).") { outOption, onlyOption };
        cmd.SetAction((parse, ct) => Task.Run(() => Execute(parse, parse.GetValue(outOption), parse.GetValue(onlyOption), ct), ct));
        return cmd;
    }

    private static int Execute(ParseResult parse, string? outPath, string? only, CancellationToken ct)
    {
        IReadOnlyList<char> commands;
        try
        {
            commands = XmlDump.Commands(only);
        }
        catch (ArgumentException e)
        {
            Ui.Error(e.Message);
            return 1;
        }

        var source = DeviceCommand.Source(parse);
        if (source is DeviceSource.Mock or DeviceSource.MockHumidity)
        {
            Ui.Error("dump reads loggers with USB port; the simulated one has a docking station. Use --mock-xml.");
            return 1;
        }
        bool mock = source == DeviceSource.MockXml;
        IByteTransport transport = mock ? DeviceConnection.CreateXmlMock(DateTime.Now) : new Ft260Transport();
        using var _ = transport;
        try
        {
            transport.Open();
        }
        catch (Exception ex)
        {
            Ui.Out.MarkupLine($"[grey]Device[/]  [red]not found[/] ({Markup.Escape(ex.Message)})");
            Ui.Out.WriteLine();
            Ui.Out.WriteLine("dump is for loggers with USB port (0403:6030). For one with a docking station");
            Ui.Out.WriteLine("(7878:7000) use `termiolog test` and, in the web app, Service → Diagnostics.");
            return 1;
        }

        var ft260 = transport as Ft260Transport;
        var device = new XmlDumpDevice(mock ? "mock (synthetic files)" : "FT260 0403:6030", ft260?.UartSettings, ft260?.UartSetupConfirmed);
        Ui.Out.MarkupLine($"[grey]Device[/]  {Markup.Escape(device.Transport)}");
        if (ft260 is not null)
            Ui.Out.MarkupLine(ft260.UartSettings is { } u
                ? $"[grey]UART[/]    {Markup.Escape(u.ToString())} {(ft260.UartSetupConfirmed ? "[green](as set)[/]" : "[yellow](not as set: 57600 8N1, flow control 4)[/]")}"
                : "[grey]UART[/]    [yellow]the bridge did not report its settings[/]");

        var client = new XmodemCommandClient(transport);
        var replies = new List<XmlDumpReply>();
        try
        {
            Ui.Out.Status().Start("Reading...", status =>
            {
                foreach (char c in commands)
                {
                    status.Status($"Reading {c}...");
                    var blocks = new Progress<int>(n => status.Status($"Reading {c}: {n} blocks"));
                    replies.Add(XmlDump.Read(client, c, blocks, ct));
                }
            });
        }
        catch (OperationCanceledException)
        {
            Ui.Err.MarkupLine("[yellow]Cancelled: nothing written.[/]");
            return 130;
        }

        var table = new Table().Border(TableBorder.Rounded)
            .AddColumn("Command").AddColumn("Reply").AddColumn(new TableColumn("Bytes").RightAligned())
            .AddColumn(new TableColumn("Time").RightAligned()).AddColumn("Our parsers");
        foreach (var r in replies)
            table.AddRow(
                new Markup(r.Command.ToString()),
                new Markup(r.Ok ? "[green]OK[/]" : $"[red]{Markup.Escape(r.Error ?? "failed")}[/]"),
                new Markup(r.Ok ? r.Raw.Length.ToString() : ""),
                new Markup($"{r.Elapsed.TotalMilliseconds:0} ms"),
                new Markup(Markup.Escape(r.Check ?? (r.Ok ? "—" : ""))));
        Ui.Out.Write(table);

        var taken = DateTime.Now;
        outPath ??= $"termiolog-dump-{taken:yyyyMMdd-HHmmss}.json";
        var report = new XmlDumpReport($"termiolog {Version()} (CLI)", taken, device, replies);
        try
        {
            File.WriteAllText(outPath, XmlDump.ToJson(report));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Ui.Error($"Could not write {outPath}: {e.Message}");
            return 1;
        }
        Ui.Out.MarkupLine($"Written to [bold]{Markup.Escape(Path.GetFullPath(outPath))}[/].");
        return replies.All(r => r.Ok) ? 0 : 1;
    }

    private static string Version() =>
        (Assembly.GetEntryAssembly()?.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "?").Split('+')[0];
}
