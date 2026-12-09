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
    /// <summary>Overwrite the oldest samples and keep logging.</summary>
    Overwrite = 1,
}

/// <summary>A single logged measurement. Humidity is null on temperature-only models.</summary>
public readonly record struct Sample(int Index, DateTime Timestamp, float Temperature, float? Humidity);

/// <summary>Live instantaneous reading plus device state.</summary>
/// <param name="BatteryPercent">Battery level, 0–100 %.</param>
public readonly record struct LiveReading(float Temperature, float? Humidity, ushort StateWord, int BatteryPercent)
{
    /// <summary>↑ on the display: the temperature went above the upper threshold (latched until a new recording starts or an alarm reset).</summary>
    public bool WentAboveMax => (StateWord & Registers.Reg.StateAboveMax) != 0;

    /// <summary>↓ on the display: the temperature went below the lower threshold (latched until a new recording starts or an alarm reset).</summary>
    public bool WentBelowMin => (StateWord & Registers.Reg.StateBelowMin) != 0;

    /// <summary>Humidity's own ↑ (humidity models): went above the upper humidity threshold, latched like the temperature's.</summary>
    public bool HumWentAboveMax => (StateWord & Registers.Reg.StateHumAboveMax) != 0;

    /// <summary>Humidity's own ↓ (humidity models): went below the lower humidity threshold.</summary>
    public bool HumWentBelowMin => (StateWord & Registers.Reg.StateHumBelowMin) != 0;

    /// <summary>Any alarm arrow is latched, temperature or humidity.</summary>
    public bool AnyAlarm => WentAboveMax || WentBelowMin || HumWentAboveMax || HumWentBelowMin;

    /// <summary>Recording is running (reg 0 bit 2, same bit as <see cref="LoggingConfig.IsLogging"/>).</summary>
    public bool IsLogging => (StateWord & Registers.Reg.StateLogging) != 0;
}

/// <summary>Alarm thresholds. Humidity values are null on temperature-only models.</summary>
public readonly record struct Thresholds(
    float TempMin, float TempMax, float? HumMin, float? HumMax);

/// <summary>
/// Alarm threshold limits: the widest measuring range of any model (TERMIO 1 / 2: −100 … 300 °C,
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
    /// <summary>The model as the vendor app shows it: device type 0x0310 → "0310".</summary>
    public string Model => DeviceType.ToString("X4", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>
    /// The hardware revision as the vendor app shows it: high byte, colon, low byte of reg 22
    /// (286 = 0x011E → "1:30").
    /// </summary>
    public string HardwareRevision => global::TermioLog.Hal.Model.HardwareRevision.Format(FirmwareVersion);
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
    /// <summary>True when the run never ends because it overwrites the oldest samples.</summary>
    public bool IsContinuous => MemoryFull == MemoryFullPolicy.Overwrite;
}

/// <summary>Progress during a data download.</summary>
public readonly record struct DownloadProgress(int Read, int Total);
