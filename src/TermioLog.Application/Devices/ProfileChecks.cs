using System.Text;
using TermioLog.Hal.Model;

namespace TermioLog.Application.Devices;

/// <summary>
/// The CLI's checks against the logger's <see cref="DeviceProfile"/>, made before anything is
/// written, as the web pages make them: the Modbus device would truncate a long name and does
/// not check the interval, the fake refuses both, so the user gets the same answer from either.
/// </summary>
public static class ProfileChecks
{
    /// <summary>Refuses (<see cref="ArgumentException"/>) a name longer than the profile's bytes (UTF-8).</summary>
    public static void CheckName(DeviceProfile profile, string name)
    {
        int bytes = Encoding.UTF8.GetByteCount(name);
        if (bytes > profile.NameMaxBytes)
            throw new ArgumentException(
                $"The name is {bytes} bytes; this logger keeps {profile.NameMaxBytes} (letters like ą or ł take two).");
    }

    /// <summary>Refuses (<see cref="ArgumentException"/>) an interval outside the profile, off its step, or not in whole seconds.</summary>
    public static void CheckInterval(DeviceProfile profile, TimeSpan interval)
    {
        if (interval.Ticks % TimeSpan.TicksPerSecond != 0)
            throw new ArgumentException($"The interval {interval} is not in whole seconds.");
        if (interval < profile.MinInterval || interval > profile.MaxInterval)
            throw new ArgumentException(
                $"The interval must be between {profile.MinInterval} and {profile.MaxInterval} on this logger, not {interval}.");
        if (interval.Ticks % profile.IntervalStep.Ticks != 0)
            throw new ArgumentException($"This logger takes intervals in steps of {profile.IntervalStep}, not {interval}.");
    }
}

/// <summary>
/// Start and stop triggers (XML line) for the CLI: parsing the trigger lists, the checks before a
/// write, and the start / stop lines, as the web app's <c>app/triggers.ts</c>.
/// </summary>
public static class TriggerRules
{
    /// <summary>"button,clock,power-on" (any order and case; "none" for none) → start triggers.</summary>
    public static StartTriggers ParseStart(string text) => Parse<StartTriggers>(text, "button, clock, power-on");

    /// <summary>"button,clock" (any order and case; "none" for none) → stop triggers.</summary>
    public static StopTriggers ParseStop(string text) => Parse<StopTriggers>(text, "button, clock");

    private static T Parse<T>(string text, string allowed) where T : struct, Enum
    {
        int flags = 0;
        foreach (string part in text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            string name = part.Replace("-", "", StringComparison.Ordinal);
            if (!Enum.TryParse<T>(name, ignoreCase: true, out var value) || int.TryParse(name, out _))
                throw new ArgumentException($"Unknown trigger \"{part}\": use {allowed}, or none.");
            flags |= Convert.ToInt32(value, System.Globalization.CultureInfo.InvariantCulture);
        }
        return (T)Enum.ToObject(typeof(T), flags);
    }

    /// <summary>
    /// Refuses (<see cref="ArgumentException"/>) what the logger would not act on: a clock trigger
    /// without its time, a changed clock time not after <paramref name="now"/>, a clock stop not
    /// after the clock start. A clock time left as the logger has it is not checked again.
    /// </summary>
    public static void Check(TriggerSetting s, TriggerSetting loaded, DateTime now)
    {
        bool startClock = s.Start.HasFlag(StartTriggers.Clock), stopClock = s.Stop.HasFlag(StopTriggers.Clock);
        if (startClock && s.StartTime is null) throw new ArgumentException("The clock start trigger needs a start time (--start-at).");
        if (stopClock && s.StopTime is null) throw new ArgumentException("The clock stop trigger needs a stop time (--stop-at).");
        bool startChanged = startClock && (!loaded.Start.HasFlag(StartTriggers.Clock) || s.StartTime != loaded.StartTime);
        bool stopChanged = stopClock && (!loaded.Stop.HasFlag(StopTriggers.Clock) || s.StopTime != loaded.StopTime);
        if (startChanged && s.StartTime <= now) throw new ArgumentException("Choose a start time in the future.");
        if (stopChanged && s.StopTime <= now) throw new ArgumentException("Choose a stop time in the future.");
        if (startClock && stopClock && s.StopTime <= s.StartTime) throw new ArgumentException("Choose a stop time after the start time.");
    }

    /// <summary>How a recording starts: the triggers that are on, besides the computer.</summary>
    public static string StartText(TriggerSetting s, DateTime now)
    {
        var parts = new List<string>();
        if (s.Start.HasFlag(StartTriggers.Button)) parts.Add("button");
        if (s.Start.HasFlag(StartTriggers.Clock)) parts.Add(ClockText(s.StartTime, now));
        if (s.Start.HasFlag(StartTriggers.PowerOn)) parts.Add("power-on");
        return Sentence(parts);
    }

    /// <summary>How a recording stops: the triggers that are on, besides the computer and a full memory.</summary>
    public static string StopText(TriggerSetting s, DateTime now)
    {
        var parts = new List<string>();
        if (s.Stop.HasFlag(StopTriggers.Button)) parts.Add("button");
        if (s.Stop.HasFlag(StopTriggers.Clock)) parts.Add(ClockText(s.StopTime, now));
        return Sentence(parts);
    }

    private static string ClockText(DateTime? t, DateTime now) =>
        t is { } x ? $"clock at {x:yyyy-MM-dd HH:mm:ss}{(x <= now ? " (in the past)" : "")}" : "clock (no time set)";

    private static string Sentence(List<string> parts)
    {
        if (parts.Count == 0) return "From computer only";
        string s = string.Join(", ", parts);
        return char.ToUpperInvariant(s[0]) + s[1..];
    }
}
