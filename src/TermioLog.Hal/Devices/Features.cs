using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

// Optional features (docs/hal-split.md, "Optional features"): what only some loggers can do. A
// device's feature property is null when the logger cannot do it, so the UI and the CLI show or
// refuse by that, never by model or protocol. How a feature behaves (limits, formats) comes
// from the device's DeviceProfile, not from here.

/// <summary>Start mode: by the button, from the computer, or at a set time (Modbus).</summary>
public interface IStartModeFeature
{
    Task<StartSetting> ReadAsync(CancellationToken ct = default);

    /// <summary>The start time is written only for <see cref="StartMode.Scheduled"/> and when given.</summary>
    Task SetAsync(StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default);
}

/// <summary>What happens when the memory is full: stop or overwrite the oldest (Modbus; XML <c>logmode</c>).</summary>
public interface IMemoryFullFeature
{
    Task<MemoryFullPolicy> ReadAsync(CancellationToken ct = default);
    Task SetAsync(MemoryFullPolicy policy, CancellationToken ct = default);
}

/// <summary>
/// Download part of the memory (Modbus: the stream is seekable). Loggers without it download
/// everything with <see cref="ILoggerDevice.DownloadAsync"/>; trimming afterwards covers the rest.
/// </summary>
public interface IPartialDownloadFeature
{
    /// <summary>The stored count and the start and interval that time the samples.</summary>
    Task<DownloadPlan> ReadPlanAsync(CancellationToken ct = default);

    /// <summary>
    /// Only the samples in <paramref name="range"/> (clamped to what is stored). Indexes and
    /// times are those of the full download; progress counts the range.
    /// </summary>
    IAsyncEnumerable<Sample> DownloadAsync(
        SampleRange range, IProgress<DownloadProgress>? progress = null, CancellationToken ct = default);
}

/// <summary>How far the memory is filled and when it will be full. Pure calculation, no device I/O.</summary>
public interface ICaptureEstimateFeature
{
    CaptureEstimate Estimate(LoggingConfig config, int storedSamples);
}

/// <summary>An offset per channel (Modbus regs 300/301; whether the firmware applies it is unknown).</summary>
public interface IOffsetCalibrationFeature
{
    Task<Calibration> ReadAsync(CancellationToken ct = default);

    /// <summary>A null offset keeps what the device holds.</summary>
    Task SetAsync(Calibration calibration, CancellationToken ct = default);

    /// <summary>Back to "not set", as on an uncalibrated unit.</summary>
    Task UnsetAsync(CancellationToken ct = default);
}

/// <summary>
/// Low-level access for the Service page tools. One kind per line: <see cref="IRegisterAccess"/>
/// (Modbus), <see cref="ITreeAccess"/> (XML).
/// </summary>
public interface IRawAccessFeature;

/// <summary>Modbus holding registers, read-only: writes go through the features above.</summary>
public interface IRegisterAccess : IRawAccessFeature
{
    Task<ushort[]> ReadRegistersAsync(ushort address, ushort count, CancellationToken ct = default);
}

/// <summary>The XML logger's info tree (<c>a</c>), read-only: writes go through the features above.</summary>
public interface ITreeAccess : IRawAccessFeature
{
    Task<Xml.InfoTree> ReadTreeAsync(CancellationToken ct = default);
}

// XML-line features (null on Modbus). Their members follow docs/xml-protocol.md (the info tree
// and the one-letter commands), checked on a TERMIOPLUS (2026-12-18).

/// <summary>
/// Start and stop triggers and the start / stop time (XML: <c>config/logger/start_triggers</c>,
/// <c>stop_triggers</c>, <c>start_time</c>, <c>stop_time</c>). Several triggers can be on at once.
/// </summary>
public interface ITriggerFeature
{
    Task<TriggerSetting> ReadAsync(CancellationToken ct = default);

    /// <summary>
    /// Writes all of it. A clock trigger needs its time (<see cref="ArgumentException"/> without);
    /// a time without its trigger is kept but does nothing.
    /// </summary>
    Task SetAsync(TriggerSetting setting, CancellationToken ct = default);
}

/// <summary>
/// When the thresholds raise an alarm, per channel (XML: <c>config/sensorN/alarm/mode</c>). A new
/// logger has them off. Without the feature (Modbus) they always do.
/// </summary>
public interface IAlarmModeFeature
{
    Task<AlarmModes> ReadAsync(CancellationToken ct = default);

    /// <summary>Refused while recording (<see cref="InvalidOperationException"/>). A null humidity mode keeps it.</summary>
    Task SetAsync(AlarmModes modes, CancellationToken ct = default);
}

/// <summary>
/// Whether the logger flashes on an alarm (XML: <c>config/device/led_mode</c>): its LED (TERMIOPLUS) or
/// its whole screen (Termio-2). A new logger has
/// it off. It needs an <see cref="IAlarmModeFeature"/> mode that raises alarms to show anything.
/// </summary>
public interface IAlarmFlashFeature
{
    Task<bool> ReadAsync(CancellationToken ct = default);
    Task SetAsync(bool blink, CancellationToken ct = default);
}

/// <summary>The display's MIN / MAX values (XML: <c>status/sensorN/value/min</c>, <c>max</c>).</summary>
public interface IDisplayMinMaxFeature
{
    Task<MinMaxValues> ReadAsync(CancellationToken ct = default);
}

/// <summary>Erase all recordings (XML: <c>e DELETE</c>, or <c>D</c> before firmware 1.42).</summary>
public interface IEraseFeature
{
    /// <summary>Refused while recording (<see cref="InvalidOperationException"/>).</summary>
    Task EraseAsync(CancellationToken ct = default);
}

/// <summary>
/// The latched low-battery flag (XML: <c>status/device/alarm/lobatt_detected</c>) and clearing it
/// (<c>B</c>). The same flag is in <see cref="LiveReading.Battery"/>; this reads it alone.
/// </summary>
public interface ILowBatteryFeature
{
    Task<bool> ReadAsync(CancellationToken ct = default);
    Task ClearAsync(CancellationToken ct = default);
}
