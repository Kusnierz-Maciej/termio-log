using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

/// <summary>
/// Text for the latched ↑/↓ alarm arrows (reg 0 high byte). The device sets them whenever the
/// temperature is outside a threshold (recording or not) and clears them only when a new
/// recording starts or on <c>alarms reset</c>.
/// </summary>
internal static class Alarms
{
    public static string Describe(LiveReading r) => (r.WentAboveMax, r.WentBelowMin) switch
    {
        (true, true) => "↑ above max and ↓ below min (latched)",
        (true, false) => "↑ above max (latched)",
        (false, true) => "↓ below min (latched)",
        _ => "none",
    };

    /// <summary><see cref="Describe"/> in red when an arrow is latched, green when none.</summary>
    public static string Markup(LiveReading r) => r.WentAboveMax || r.WentBelowMin
        ? $"[red]{Spectre.Console.Markup.Escape(Describe(r))}[/]"
        : "[green]none[/]";
}
