using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Modbus;

/// <summary>
/// Modbus RTU client over an <see cref="IHidTransport"/>. Requests use slave address 0xFF
/// (the device answers as 0x01); responses are validated by function + CRC. Mirrors the
/// reference app's frame builders and read loop. Not thread-safe; serialize access.
/// </summary>
public sealed class ModbusClient(IHidTransport transport, ModbusOptions? options = null) : IModbusClient
{
    private const byte RequestSlave = 0xFF;
    private readonly ModbusOptions _opt = options ?? new ModbusOptions();

    public ushort[] ReadHoldingRegisters(ushort address, ushort count)
    {
        var request = BuildRequest(stackalloc byte[6]
        {
            RequestSlave, 3,
            (byte)(address >> 8), (byte)(address & 0xFF),
            (byte)(count >> 8), (byte)(count & 0xFF),
        });
        var response = Exchange(request, expectedFunction: 3, expectedDataBytes: count * 2 + 1);
        int byteCount = response[2];
        var regs = new ushort[byteCount / 2];
        for (int i = 0; i < regs.Length; i++)
            regs[i] = (ushort)((response[3 + i * 2] << 8) | response[3 + i * 2 + 1]);
        return regs;
    }

    public void WriteSingleRegister(ushort address, ushort value)
    {
        var request = BuildRequest(stackalloc byte[6]
        {
            RequestSlave, 6,
            (byte)(address >> 8), (byte)(address & 0xFF),
            (byte)(value >> 8), (byte)(value & 0xFF),
        });
        Exchange(request, expectedFunction: 6, expectedDataBytes: 4);
    }

    public void WriteMultipleRegisters(ushort address, ReadOnlySpan<ushort> values)
    {
        int n = values.Length;
        Span<byte> body = stackalloc byte[7 + n * 2];
        body[0] = RequestSlave;
        body[1] = 16;
        body[2] = (byte)(address >> 8);
        body[3] = (byte)(address & 0xFF);
        body[4] = (byte)(n >> 8);
        body[5] = (byte)(n & 0xFF);
        body[6] = (byte)(n * 2);
        for (int i = 0; i < n; i++)
        {
            body[7 + i * 2] = (byte)(values[i] >> 8);
            body[7 + i * 2 + 1] = (byte)(values[i] & 0xFF);
        }
        Exchange(BuildRequest(body), expectedFunction: 16, expectedDataBytes: 4);
    }

    private static byte[] BuildRequest(ReadOnlySpan<byte> body)
    {
        ushort crc = ModbusCrc16.Calc(body);
        var frame = new byte[body.Length + 2];
        body.CopyTo(frame);
        frame[^2] = (byte)(crc & 0xFF);
        frame[^1] = (byte)(crc >> 8);
        return frame;
    }

    private byte[] Exchange(byte[] request, byte expectedFunction, int expectedDataBytes)
    {
        Exception? last = null;
        for (int attempt = 0; attempt <= _opt.MaxRetries; attempt++)
        {
            try
            {
                transport.Purge();
                transport.Write(request);
                return ReadResponse(expectedFunction);
            }
            catch (ModbusException ex)
            {
                last = ex;
            }
        }
        throw new ModbusException($"No valid response after {_opt.MaxRetries + 1} attempts.", last);
    }

    private byte[] ReadResponse(byte expectedFunction)
    {
        var buffer = new List<byte>(64);

        int first = transport.ReadByte(_opt.FirstByteTimeout);
        if (first < 0) throw new ModbusException("Timed out waiting for response.");
        buffer.Add((byte)first);

        // Read until an inter-byte gap signals end of frame.
        while (true)
        {
            int b = transport.ReadByte(_opt.InterByteTimeout);
            if (b < 0) break;
            buffer.Add((byte)b);
        }

        var frame = buffer.ToArray();
        if (frame.Length < 5)
            throw new ModbusException($"Response too short ({frame.Length} bytes).");
        if (frame[1] != expectedFunction)
            throw new ModbusException($"Unexpected function 0x{frame[1]:X2} (wanted 0x{expectedFunction:X2}).");

        ushort wantCrc = (ushort)(frame[^2] | (frame[^1] << 8));
        ushort gotCrc = ModbusCrc16.Calc(frame.AsSpan(0, frame.Length - 2));
        if (wantCrc != gotCrc)
            throw new ModbusException($"CRC mismatch (calc 0x{gotCrc:X4}, got 0x{wantCrc:X4}).");

        return frame;
    }
}

public sealed class ModbusOptions
{
    public int MaxRetries { get; init; } = 2;
    public TimeSpan FirstByteTimeout { get; init; } = TimeSpan.FromMilliseconds(900);
    public TimeSpan InterByteTimeout { get; init; } = TimeSpan.FromMilliseconds(50);
}

public sealed class ModbusException(string message, Exception? inner = null) : Exception(message, inner);
