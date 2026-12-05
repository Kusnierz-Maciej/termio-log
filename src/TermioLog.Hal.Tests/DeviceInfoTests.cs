using TermioLog.Hal.Model;

namespace TermioLog.Hal.Tests;

/// <summary>Model and hardware revision read as in the vendor app (and the web app).</summary>
public class DeviceInfoTests
{
    private static DeviceInfo With(ushort type, ushort revision)
        => new("Logger", type, revision, "000033651903", null, null, false, false);

    [Fact]
    public void Model_is_the_device_type_as_four_hex_digits()
    {
        Assert.Equal("0310", With(0x0310, 0).Model);
        Assert.Equal("020A", With(0x020A, 0).Model);
    }

    [Fact]
    public void Hardware_revision_is_high_byte_colon_low_byte()
    {
        Assert.Equal("1:30", With(0x0310, 286).HardwareRevision); // the tested unit: 0x011E
        Assert.Equal("0:0", With(0x0310, 0).HardwareRevision);
    }
}
