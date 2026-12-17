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

    [Fact]
    public void Read_reply_of_the_wrong_size_is_rejected_and_retried()
    {
        // Another program polling the logger (here: a one-register reply) gets its replies to us
        // too; seen on hardware with the web page open (2026-12-09). The read must not take it.
        var mock = new MockTransport();
        mock.Load(0, 0x1111, 0x2222);
        var transport = new StrayReplyTransport(mock, [0xFF, 3, 2, 0x06, 0x00]);
        var client = new ModbusClient(transport);

        Assert.Equal([0x1111, 0x2222], client.ReadHoldingRegisters(0, 2));
        Assert.True(transport.StraySent);
    }

    /// <summary>Puts one foreign (CRC-valid) reply in front of the first real one.</summary>
    private sealed class StrayReplyTransport(MockTransport inner, byte[] body) : IByteTransport
    {
        private readonly Queue<byte> _stray = new(WithCrc(body));
        public bool StraySent => _stray.Count == 0;
        public bool IsOpen => inner.IsOpen;
        public void Open(string productName = "Logger") => inner.Open(productName);
        public void Close() => inner.Close();
        public void Purge() => inner.Purge();
        public void Write(ReadOnlySpan<byte> frame) => inner.Write(frame);
        public int ReadByte(TimeSpan timeout) => _stray.Count > 0 ? _stray.Dequeue() : inner.ReadByte(timeout);
        public void Dispose() => inner.Dispose();

        private static byte[] WithCrc(byte[] b)
        {
            ushort crc = ModbusCrc16.Calc(b);
            return [.. b, (byte)(crc & 0xFF), (byte)(crc >> 8)];
        }
    }
}
