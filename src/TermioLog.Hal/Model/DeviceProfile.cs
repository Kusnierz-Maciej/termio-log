namespace TermioLog.Hal.Model;

/// <summary>Which of Termoprodukt's two protocols a logger speaks (docs/hal-split.md).</summary>
public enum LoggerLine
{
    /// <summary>Modbus RTU over the <c>7878:7000</c> HID reader (TERMIO 15, TERMIOPLUS, docs/protocol.md).</summary>
    Modbus,
    /// <summary>One-letter commands and XML over XMODEM, FT260 <c>0403:6030</c> (docs/xml-protocol.md).</summary>
    Xml,
}

/// <summary>How a logger reports its battery.</summary>
public enum BatteryKind
{
    /// <summary>A level, 0–100 % (Modbus).</summary>
    Percent,
    /// <summary>Only a "low battery" flag (XML).</summary>
    LowFlag,
}

/// <summary>An inclusive range of allowed values.</summary>
public readonly record struct ValueRange(float Min, float Max)
{
    public bool Contains(float value) => !float.IsNaN(value) && value >= Min && value <= Max;
}

/// <summary>
/// What a connected logger allows and how its values look: data only, for every feature, so
/// limits and formats come from one place and the UI follows the device instead of its model
/// or protocol. Built per device at connect time (docs/hal-split.md, "Profile and features").
/// Humidity values are null on temperature-only loggers.
/// </summary>
/// <param name="TemperatureResolution">Smallest temperature step the logger sends, °C.</param>
/// <param name="LiveRefresh">How often the live value changes when not recording.</param>
/// <param name="MaxSamples">How many samples the memory holds.</param>
/// <param name="MultipleRecordings">
/// The memory keeps several recordings, each with its own start and interval, and a start adds one
/// (XML). False: it keeps one, a start replaces it, and its times come from the current settings
/// (Modbus), so changing the interval or starting anew affects the stored samples.
/// </param>
public sealed record DeviceProfile(
    LoggerLine Line,
    Channels Channels,
    float TemperatureResolution,
    float? HumidityResolution,
    TimeSpan MinInterval,
    TimeSpan MaxInterval,
    ValueRange TemperatureThresholds,
    ValueRange? HumidityThresholds,
    int NameMaxBytes,
    BatteryKind Battery,
    TimeSpan LiveRefresh,
    int MaxSamples,
    bool MultipleRecordings)
{
    public bool HasHumidity => Channels.HasFlag(Channels.Humidity);
}
