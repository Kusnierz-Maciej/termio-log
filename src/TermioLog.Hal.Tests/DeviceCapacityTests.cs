using TermioLog.Hal.Devices;

namespace TermioLog.Hal.Tests;

public class DeviceCapacityTests
{
    [Fact]
    public void Confirmed_0x0310_unit_holds_32000_samples()
        => Assert.Equal(32000, DeviceCapacity.MaxSamplesFor(0x0310));

    [Fact]
    public void Unknown_type_falls_back_to_default()
        => Assert.Equal(DeviceCapacity.DefaultMaxSamples, DeviceCapacity.MaxSamplesFor(0xBEEF));
}
