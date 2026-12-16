using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

/// <summary>
/// The <see cref="DeviceProfile"/> of a Modbus logger, from what it reports (reg 17: humidity and,
/// through <see cref="DeviceCapacity"/>, the memory size) and the line's limits (docs/devices.md).
/// </summary>
public static class ModbusProfile
{
    /// <summary>The name block: 22 registers, 44 bytes of UTF-8.</summary>
    public const int NameMaxBytes = 44;

    /// <summary>Temperature and humidity travel with one decimal (<see cref="Registers.Codec"/>).</summary>
    public const float Resolution = 0.1f;

    /// <summary>The interval is stored as seconds × 256 in 32 bits: 1 s … 2^24 − 1 s (about 194 days).</summary>
    public static readonly TimeSpan MinInterval = TimeSpan.FromSeconds(1);
    public static readonly TimeSpan MaxInterval = TimeSpan.FromSeconds(0xFFFFFF);

    /// <summary>The live value changes every 30 s when not recording (docs/protocol.md).</summary>
    public static readonly TimeSpan LiveRefresh = TimeSpan.FromSeconds(30);

    public static DeviceProfile For(ushort deviceType, bool hasHumidity) => new(
        Line: LoggerLine.Modbus,
        Channels: hasHumidity ? Channels.Temperature | Channels.Humidity : Channels.Temperature,
        TemperatureResolution: Resolution,
        HumidityResolution: hasHumidity ? Resolution : null,
        MinInterval: MinInterval,
        MaxInterval: MaxInterval,
        TemperatureThresholds: new ValueRange(ThresholdLimits.TempMin, ThresholdLimits.TempMax),
        HumidityThresholds: hasHumidity ? new ValueRange(ThresholdLimits.HumMin, ThresholdLimits.HumMax) : null,
        NameMaxBytes: NameMaxBytes,
        Battery: BatteryKind.Percent,
        LiveRefresh: LiveRefresh,
        MaxSamples: DeviceCapacity.MaxSamplesFor(deviceType),
        MultipleRecordings: false);
}
