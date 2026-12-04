using TermioLog.Hal.Modbus;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

public class ModbusClientTests
{
    [Fact]
    public void Long_write_is_split_into_chunks_the_device_accepts()
    {
        // The mock, like the real Logger, ignores function-16 frames over 4 registers.
        var mock = new MockTransport();
        var client = new ModbusClient(mock);
        ushort[] values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

        client.WriteMultipleRegisters(256, values);

        Assert.Equal(values, client.ReadHoldingRegisters(256, 10));
    }

    [Fact]
    public void Dropped_frame_is_resent_and_succeeds()
    {
        var mock = new MockTransport { DropNextFrames = 2 };
        var client = new ModbusClient(mock, new ModbusOptions { MaxRetries = 2 });

        client.WriteSingleRegister(10, 0x1234);

        Assert.Equal(0x1234, mock[10]);
    }

    [Fact]
    public void Gives_up_after_retries_are_exhausted()
    {
        var mock = new MockTransport { DropNextFrames = 3 };
        var client = new ModbusClient(mock, new ModbusOptions { MaxRetries = 2 });

        Assert.Throws<ModbusException>(() => client.WriteSingleRegister(10, 0x1234));
    }
}
