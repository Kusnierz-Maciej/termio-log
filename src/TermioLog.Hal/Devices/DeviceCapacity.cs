namespace TermioLog.Hal.Devices;

/// <summary>
/// Per-model memory capacity (max stored samples). The device does not report its memory size,
/// so capacity is a constant keyed on the device-type register (reg 17). Extend as new models
/// are characterised. Unknown types fall back to <see cref="DefaultMaxSamples"/>.
/// </summary>
public static class DeviceCapacity
{
    public const int DefaultMaxSamples = 32000;

    private static readonly Dictionary<ushort, int> ByType = new()
    {
        // deviceType -> maxSamples. Add confirmed models here.
        [0x0310] = 32000, // temp-only unit, confirmed by the owner (2026-12-04)
    };

    public static int MaxSamplesFor(ushort deviceType)
        => ByType.TryGetValue(deviceType, out int max) ? max : DefaultMaxSamples;
}
