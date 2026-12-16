using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

/// <summary>Summaries built from the common interface and the optional features only.</summary>
public static class LoggerDeviceExtensions
{
    /// <summary>
    /// The recording settings as one summary for the UI: the interval, the recording state (the
    /// live reading), and the start mode and memory-full setting where the logger has them. A
    /// logger without a start mode reports From computer and no start time; without a memory-full
    /// setting, Stop. The Modbus device reads all of it in one go (regs 0, 5–10). Mirrors
    /// <c>readLoggingConfig(d)</c> in the web app's <c>hal/settings.ts</c>.
    /// </summary>
    public static async Task<LoggingConfig> ReadLoggingConfigAsync(this ILoggerDevice device, CancellationToken ct = default)
    {
        if (device is LoggerDevice modbus) return await modbus.ReadLoggingConfigAsync(ct).ConfigureAwait(false);
        var interval = await device.ReadIntervalAsync(ct).ConfigureAwait(false);
        bool logging = (await device.ReadLiveAsync(ct).ConfigureAwait(false)).IsLogging;
        StartSetting? start = device.StartMode is { } s ? await s.ReadAsync(ct).ConfigureAwait(false) : null;
        var memoryFull = device.MemoryFull is { } m ? await m.ReadAsync(ct).ConfigureAwait(false) : MemoryFullPolicy.Stop;
        return new LoggingConfig(start?.Mode ?? StartMode.FromComputer, start?.ScheduledStart, interval, memoryFull, logging);
    }
}
