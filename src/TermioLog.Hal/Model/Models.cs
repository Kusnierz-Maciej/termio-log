namespace TermioLog.Hal.Model;

/// <summary>
/// How a logging run begins: the 2-bit field in reg 0's low byte (written via regs 80/81).
/// Values match the vendor app (<c>FormStartRegistration</c> radio buttons and the MainForm
/// status text) and were confirmed on hardware: in Button mode the device ignores reg 82.
/// </summary>
public enum StartMode
{
    /// <summary>Starts when the physical button on the logger is pressed ("Przyciskiem na loggerze").</summary>
    Button = 0,
    /// <summary>Started from the computer, via reg 82 ("Bezpośrednio z komputera").</summary>
    FromComputer = 1,
    /// <summary>Starts at a scheduled date/time, regs 5–8 ("O ustalonym czasie").</summary>
    Scheduled = 2,
}

/// <summary>What happens when memory fills.</summary>
public enum MemoryFullPolicy
{
    /// <summary>Stop logging when full.</summary>
    Stop = 0,
    /// <summary>Keep logging: drop the oldest records, or start over from empty (<see cref="DeviceProfile.OverwriteStartsOver"/>).</summary>
    Overwrite = 1,
}

/// <summary>
/// A single logged measurement. <paramref name="Recording"/> is the 1-based number of the
/// <see cref="Model.Recording"/> it belongs to (always 1 on Modbus loggers, which hold one);
/// <paramref name="Index"/> is its 1-based position within that recording. Humidity is null on
/// temperature-only models.
/// </summary>
public readonly record struct Sample(int Recording, int Index, DateTime Timestamp, float Temperature, float? Humidity);

/// <summary>The measured channels.</summary>
[Flags]
public enum Channels
{
    Temperature = 1,
    Humidity = 2,
}

/// <summary>What started or stopped a recording, where the logger says so.</summary>
public enum RecordingEvent
{
    /// <summary>The logger does not say.</summary>
    Unknown = 0,
    /// <summary>The button on the logger.</summary>
    Button,
    /// <summary>A set time on the logger's clock.</summary>
    Clock,
    /// <summary>Power-on (XML loggers' start trigger).</summary>
    PowerOn,
    /// <summary>A command from the computer.</summary>
    Computer,
    /// <summary>Memory full (stop only).</summary>
    MemoryFull,
    /// <summary>Power loss (stop only).</summary>
    PowerLoss,
    /// <summary>Not stopped: the logger is still recording (stop only).</summary>
    StillRecording,
}

/// <summary>
/// One recording in the logger's memory: a run of samples taken with one start and interval.
/// Modbus loggers hold exactly one, and keep no copy of the start and interval it was made with:
/// both come from the current settings, which <paramref name="TimesReconstructed"/> says, so the
/// UI and the CSV can tell the user instead of hiding it (docs/hal-split.md).
/// </summary>
/// <param name="Number">1-based, oldest first.</param>
/// <param name="Start">Time of the first sample, device clock.</param>
public sealed record Recording(
    int Number,
    DateTime Start,
    TimeSpan Interval,
    Channels Channels,
    RecordingEvent StartedBy,
    RecordingEvent StoppedBy,
    int SampleCount,
    bool TimesReconstructed);

/// <summary>
/// The latched alarm arrows the logger's display shows: set when a reading leaves a threshold,
/// kept until cleared (a new recording or an alarm reset on Modbus). Temperature and humidity
/// each have a pair; the humidity pair is always false on temperature-only loggers.
/// </summary>
/// <param name="TempAboveMax">↑: the temperature went above the upper threshold.</param>
/// <param name="TempBelowMin">↓: the temperature went below the lower threshold.</param>
/// <param name="HumAboveMax">Humidity's ↑: went above the upper humidity threshold.</param>
/// <param name="HumBelowMin">Humidity's ↓: went below the lower humidity threshold.</param>
public readonly record struct AlarmState(bool TempAboveMax, bool TempBelowMin, bool HumAboveMax, bool HumBelowMin)
{
    public static AlarmState None => default;

    /// <summary>Any arrow is latched, temperature or humidity.</summary>
    public bool Any => TempAboveMax || TempBelowMin || HumAboveMax || HumBelowMin;
}

/// <summary>
/// The battery as the logger reports it, by its profile's <see cref="BatteryKind"/>: a level
/// (Modbus) or only a "low" flag (XML). Exactly one of the two values is set.
/// </summary>
public readonly record struct Battery(int? Percent, bool? Low)
{
    /// <summary>A level, 0–100 %.</summary>
    public static Battery FromPercent(int percent) => new(percent, null);

    /// <summary>Only a low-battery flag.</summary>
    public static Battery FromLowFlag(bool low) => new(null, low);

    public BatteryKind Kind => Percent is null ? BatteryKind.LowFlag : BatteryKind.Percent;
}

/// <summary>
/// Live instantaneous reading plus device state, in protocol-neutral terms. The Modbus logger's
/// raw state word (reg 0) is on <see cref="Devices.LoggerDevice.ReadStateWordAsync"/>, for
/// diagnostics.
/// </summary>
/// <param name="IsLogging">A recording is running.</param>
public readonly record struct LiveReading(
    float Temperature, float? Humidity, AlarmState Alarms, bool IsLogging, Battery Battery);

/// <summary>When a channel's thresholds raise an alarm (XML <c>config/sensorN/alarm/mode</c>); the values are the logger's.</summary>
public enum AlarmMode
{
    /// <summary>Never: the thresholds do nothing.</summary>
    Off = 0,
    Always = 1,
    /// <summary>Only while recording.</summary>
    Recording = 2,
}

/// <summary>Each channel's <see cref="AlarmMode"/>. Humidity is null on temperature-only loggers.</summary>
public readonly record struct AlarmModes(AlarmMode Temperature, AlarmMode? Humidity);

/// <summary>Alarm thresholds. Humidity values are null on temperature-only models.</summary>
public readonly record struct Thresholds(
    float TempMin, float TempMax, float? HumMin, float? HumMax);

/// <summary>
/// The Modbus line's alarm threshold limits, used for its <see cref="DeviceProfile"/> (read the
/// limits from the profile, not from here): the widest measuring range of any model (TERMIO 1 / 2: −100 … 300 °C,
/// docs/devices.md). Wider than the vendor app's edit dialogs (−99 … 200 °C), which clamp a
/// stored value outside them when opened; the encoding carries ±399.9.
/// </summary>
public static class ThresholdLimits
{
    public const float TempMin = -100f, TempMax = 300f;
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
    bool HasHumidity)
{
    /// <summary>The model's name where the logger gives one (XML: <c>TPlogA1</c>); null on Modbus.</summary>
    public string? ModelName { get; init; }

    /// <summary>The firmware version as the logger writes it (XML: <c>1.4.2</c>); null on Modbus.</summary>
    public string? FirmwareText { get; init; }

    /// <summary>The model's name, or as the vendor app shows it: device type 0x0310 → "0310".</summary>
    public string Model => ModelName ?? DeviceType.ToString("X4", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>
    /// The hardware revision as the vendor app shows it: high byte, colon, low byte of reg 22
    /// (286 = 0x011E → "1:30"); on XML the firmware version as the logger writes it.
    /// </summary>
    public string HardwareRevision => FirmwareText ?? global::TermioLog.Hal.Model.HardwareRevision.Format(FirmwareVersion);
}

/// <summary>Reg 22 as the vendor app writes it: high byte, colon, low byte (286 → "1:30").</summary>
public static class HardwareRevision
{
    public static string Format(ushort value) => $"{value >> 8}:{value & 0xFF}";

    /// <summary>"1:30" → 286; false when the text is not two bytes separated by a colon.</summary>
    public static bool TryParse(string text, out ushort value)
    {
        value = 0;
        var parts = text.Split(':');
        if (parts.Length != 2
            || !byte.TryParse(parts[0].Trim(), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var hi)
            || !byte.TryParse(parts[1].Trim(), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var lo))
            return false;
        value = (ushort)(hi << 8 | lo);
        return true;
    }
}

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
    /// <summary>True when the run never ends because it overwrites.</summary>
    public bool IsContinuous => MemoryFull == MemoryFullPolicy.Overwrite;

    /// <summary>
    /// The estimate for a memory of <paramref name="maxSamples"/>: full after interval × size,
    /// ending at that from the scheduled start unless the run overwrites or has no start.
    /// </summary>
    public static CaptureEstimate For(int maxSamples, LoggingConfig config, int storedSamples)
    {
        TimeSpan full = config.Interval * maxSamples;
        DateTime? start = config.ScheduledStart;
        DateTime? end = config.MemoryFull == MemoryFullPolicy.Overwrite || start is null ? null : start + full;
        return new CaptureEstimate(
            MaxSamples: maxSamples,
            StoredSamples: storedSamples,
            RemainingSamples: Math.Max(0, maxSamples - storedSamples),
            Interval: config.Interval,
            FullDuration: full,
            EstimatedEnd: end,
            MemoryFull: config.MemoryFull);
    }
}

/// <summary>Progress during a data download.</summary>
public readonly record struct DownloadProgress(int Read, int Total);

/// <summary>How a recording starts: the mode and, in <see cref="StartMode.Scheduled"/> mode, the time.</summary>
public readonly record struct StartSetting(StartMode Mode, DateTime? ScheduledStart);

/// <summary>Stored samples by position, 1-based and inclusive (the logger's read index).</summary>
public readonly record struct SampleRange(int First, int Last);

/// <summary>
/// What a download would give, from the logger's current settings: the stored count, and the time
/// of sample 1 and the spacing. These need not be the recording's (the logger keeps no copy).
/// </summary>
public readonly record struct DownloadPlan(int Total, DateTime Start, TimeSpan Interval);

/// <summary>What starts a recording (XML start triggers); several can be on.</summary>
[Flags]
public enum StartTriggers
{
    None = 0,
    /// <summary>The button on the logger (<c>btn</c>).</summary>
    Button = 1,
    /// <summary>The logger's clock reaching the start time (<c>rtc</c>).</summary>
    Clock = 2,
    /// <summary>Power-on (<c>devon</c>).</summary>
    PowerOn = 4,
}

/// <summary>What stops a recording (XML stop triggers); several can be on.</summary>
[Flags]
public enum StopTriggers
{
    None = 0,
    /// <summary>The button on the logger (<c>btn</c>).</summary>
    Button = 1,
    /// <summary>The logger's clock reaching the stop time (<c>rtc</c>).</summary>
    Clock = 2,
}

/// <summary>
/// The XML logger's start and stop triggers and their times (device clock). A time is needed
/// only with its <see cref="StartTriggers.Clock"/> / <see cref="StopTriggers.Clock"/> trigger.
/// </summary>
public readonly record struct TriggerSetting(
    StartTriggers Start, StopTriggers Stop, DateTime? StartTime, DateTime? StopTime);

/// <summary>
/// The lowest and highest values the logger's display shows (MIN / MAX). Humidity values are
/// null on temperature-only loggers.
/// </summary>
public readonly record struct MinMaxValues(float TempMin, float TempMax, float? HumMin, float? HumMax);
