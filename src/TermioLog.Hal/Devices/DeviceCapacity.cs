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

    /// <summary>
    /// Temperature + humidity models (<c>0x02xx</c>): each stored sample is one temperature +
    /// humidity pair, and the TERMIOPLUS datasheet gives "32,000 readings (16,000 temp + 16,000
    /// humidity)". From the datasheet only; not yet checked on such a logger.
    /// </summary>
    public const int TempHumMaxSamples = 16000;

    public static int MaxSamplesFor(ushort deviceType)
        => ByType.TryGetValue(deviceType, out int max) ? max
            : (deviceType >> 8) == 0x02 ? TempHumMaxSamples
            : DefaultMaxSamples;
}
