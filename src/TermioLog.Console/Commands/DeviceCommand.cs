using System.CommandLine;
using Spectre.Console;
using TermioLog.Application.Devices;
using TermioLog.Hal.Devices;

namespace TermioLog.Console.Commands;

/// <summary>Global options shared by every command, and the open-run-dispose helper.</summary>
internal static class DeviceCommand
{
    // Recursive = applies to all subcommands. Hidden from --help (documented in the README instead);
    // the release smoke test uses it.
    public static readonly Option<bool> MockOption =
        new("--mock") { Description = "Use an in-memory simulated device instead of real hardware.", Recursive = true, Hidden = true };

    /// <summary>Like <c>--mock</c>, with a simulated temperature + humidity logger (TERMIOPLUS).</summary>
    public static readonly Option<bool> MockHumidityOption =
        new("--mock-humidity") { Description = "Use an in-memory simulated temperature + humidity device.", Recursive = true, Hidden = true };

    /// <summary>
    /// Like <c>--mock</c>, with a simulated XML logger: the real XML device over the XML mock
    /// (synthetic files, a clock and values that move, recording): triggers instead of a start
    /// mode, a low-battery flag, display MIN / MAX, several recordings.
    /// </summary>
    public static readonly Option<bool> MockXmlOption =
        new("--mock-xml") { Description = "Use an in-memory simulated XML logger.", Recursive = true, Hidden = true };

    /// <summary>The device the options choose: <c>--mock-xml</c>, <c>--mock-humidity</c>, <c>--mock</c>, or the real logger.</summary>
    public static DeviceSource Source(ParseResult parse) =>
        parse.GetValue(MockXmlOption) ? DeviceSource.MockXml
        : parse.GetValue(MockHumidityOption) ? DeviceSource.MockHumidity
        : parse.GetValue(MockOption) ? DeviceSource.Mock
        : DeviceSource.Hardware;

    public static readonly Option<string?> DeviceOption =
        new("--device") { Description = "Which logger, when both kinds are connected: Logger (docking station) or FT260 (USB port).", Recursive = true };

    /// <summary>
    /// An optional feature the command needs (docs/hal-split.md): refused with
    /// <paramref name="missing"/> when this logger does not have it, whatever its model or line.
    /// </summary>
    public static T Require<T>(T? feature, string missing) where T : class =>
        feature ?? throw new NotSupportedException(missing);

    /// <summary>Open the device, run <paramref name="body"/>, dispose; maps errors to exit codes.</summary>
    public static async Task<int> Run(ParseResult parse, CancellationToken ct, Func<ILoggerDevice, Task> body)
    {
        string? product = parse.GetValue(DeviceOption);
        try
        {
            await using var device = await DeviceConnection.OpenAsync(Source(parse), product, ct);
            await body(device);
            return 0;
        }
        catch (OperationCanceledException)
        {
            Ui.Err.MarkupLine("[yellow]Cancelled.[/]");
            return 130;
        }
        catch (Exception ex)
        {
            Ui.Error(ex.Message);
            return 1;
        }
    }
}
