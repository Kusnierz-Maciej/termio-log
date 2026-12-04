namespace TermioLog.Hal.Devices;

/// <summary>
/// Per-model memory capacity (max stored samples). The device does not report its memory size,
/// so capacity is a constant keyed on the device-type register (reg 17). Extend as new models
/// are characterised. The current unit (user's) holds 32000 records.
/// </summary>
public static class DeviceCapacity
{
    public const int DefaultMaxSamples = 32000;

    private static readonly Dictionary<ushort, int> ByType = new()
    {
        // deviceType -> maxSamples. Add confirmed models here.
    };

    public static int MaxSamplesFor(ushort deviceType)
        => ByType.TryGetValue(deviceType, out int max) ? max : DefaultMaxSamples;
}
