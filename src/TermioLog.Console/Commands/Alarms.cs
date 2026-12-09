using TermioLog.Hal.Model;

namespace TermioLog.Console.Commands;

/// <summary>
/// Text for the latched ↑/↓ alarm arrows (reg 0 high byte). The device sets them whenever a
/// reading is outside a threshold (recording or not) and clears them only when a new recording
/// starts or on <c>alarms reset</c>. Humidity models have a second pair for humidity; the text
/// names the quantity only when a humidity arrow is latched.
/// </summary>
internal static class Alarms
{
    public static string Describe(LiveReading r)
    {
        string temp = Arrows(r.WentAboveMax, r.WentBelowMin);
        string hum = Arrows(r.HumWentAboveMax, r.HumWentBelowMin);
        if (hum == "") return temp == "" ? "none" : $"{temp} (latched)";
        return temp == "" ? $"humidity {hum} (latched)" : $"temperature {temp}, humidity {hum} (latched)";
    }

    private static string Arrows(bool up, bool down) => (up, down) switch
    {
        (true, true) => "↑ above max and ↓ below min",
        (true, false) => "↑ above max",
        (false, true) => "↓ below min",
        _ => "",
    };

    /// <summary><see cref="Describe"/> in red when an arrow is latched, green when none.</summary>
    public static string Markup(LiveReading r) => r.AnyAlarm
        ? $"[red]{Spectre.Console.Markup.Escape(Describe(r))}[/]"
        : "[green]none[/]";
}
