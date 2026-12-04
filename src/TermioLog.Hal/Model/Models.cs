namespace TermioLog.Hal.Model;

/// <summary>How a logging run begins.</summary>
public enum StartMode
{
    /// <summary>Started immediately from the computer.</summary>
    FromComputer = 0,
    /// <summary>Starts at a scheduled date/time (regs 5-8).</summary>
    Scheduled = 1,
    /// <summary>Starts when the physical button on the logger is pressed.</summary>
    Button = 2,
}

/// <summary>What happens when memory fills.</summary>
public enum MemoryFullPolicy
{
    /// <summary>Stop logging when full.</summary>
    Stop = 0,
    /// <summary>Overwrite the oldest samples and keep logging.</summary>
    Overwrite = 1,
}

/// <summary>A single logged measurement. Humidity is null on temperature-only models.</summary>
public readonly record struct Sample(int Index, DateTime Timestamp, float Temperature, float? Humidity);

/// <summary>Live instantaneous reading plus device state.</summary>
/// <param name="BatteryPercent">Battery level, 0–100 %.</param>
public readonly record struct LiveReading(float Temperature, float? Humidity, ushort StateWord, int BatteryPercent);

/// <summary>Alarm thresholds. Humidity values are null on temperature-only models.</summary>
public readonly record struct Thresholds(
    float TempMin, float TempMax, float? HumMin, float? HumMax);

/// <summary>Alarm threshold limits, as enforced by the vendor app's edit dialogs.</summary>
public static class ThresholdLimits
{
    public const float TempMin = -99f, TempMax = 200f;
    public const float HumMin = 0f, HumMax = 100f;
}

/// <summary>
/// Calibration offsets applied by the device (°C / %RH). On read, null = not set (erased
/// register, low byte 0xFF) or, for humidity, a temperature-only model. On write, null = keep
/// what the device holds. <paramref name="TempRaw"/> / <paramref name="HumRaw"/> carry the raw
/// register words when read (ignored on write) so callers can show exactly what is stored.
/// </summary>
public readonly record struct Calibration(
    float? TempOffset, float? HumOffset, ushort? TempRaw = null, ushort? HumRaw = null);

/// <summary>The logging configuration read from / written to the device.</summary>
public readonly record struct LoggingConfig(
    StartMode StartMode,
    DateTime? ScheduledStart,
    TimeSpan Interval,
    MemoryFullPolicy MemoryFull,
    bool IsLogging);

/// <summary>Static device identity / provenance.</summary>
public readonly record struct DeviceInfo(
    string Name,
    ushort DeviceType,
    ushort FirmwareVersion,
    string SerialNumber,
    DateTime? ProductionDate,
    DateTime? ActivationDate,
    bool IsActivated,
    bool HasHumidity);

/// <summary>
/// Estimated capture window. The device reports neither memory size nor an end time, so this
/// is computed from a per-model capacity constant × interval. All times use the device's own
/// clock (no host-clock dependency).
/// </summary>
public readonly record struct CaptureEstimate(
    int MaxSamples,
    int StoredSamples,
    int RemainingSamples,
    TimeSpan Interval,
    TimeSpan FullDuration,
    DateTime? EstimatedEnd,
    MemoryFullPolicy MemoryFull)
{
    /// <summary>True when the run never ends because it overwrites the oldest samples.</summary>
    public bool IsContinuous => MemoryFull == MemoryFullPolicy.Overwrite;
}

/// <summary>Progress during a data download.</summary>
public readonly record struct DownloadProgress(int Read, int Total);
