using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Modbus;

/// <summary>
/// Modbus RTU client over an <see cref="IByteTransport"/>. Requests use slave address 0xFF
/// (the device answers as 0x01); responses are validated by function + CRC. Mirrors the
/// reference app's frame builders and read loop. Not thread-safe; serialize access.
/// </summary>
public sealed class ModbusClient(IByteTransport transport, ModbusOptions? options = null) : IModbusClient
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
        var response = Exchange(request, expectedFunction: 3, expectedByteCount: count * 2);
        int byteCount = response[2];
        var regs = new ushort[byteCount / 2];
        for (int i = 0; i < regs.Length; i++)
            regs[i] = (ushort)((response[3 + i * 2] << 8) | response[3 + i * 2 + 1]);
        return regs;
    }

    public ushort[] ReadStream(ushort address)
    {
        var request = BuildRequest(stackalloc byte[6]
        {
            RequestSlave, 3,
            (byte)(address >> 8), (byte)(address & 0xFF),
            0, 0,
        });
        var response = Exchange(request, expectedFunction: 3, maxRetries: 0,
            firstByteTimeout: _opt.StreamFirstByteTimeout);
        var regs = new ushort[response[2] / 2];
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
        Exchange(request, expectedFunction: 6, expectedLength: 8);
    }

    /// <summary>
    /// Function 16. The device ignores frames with more than
    /// <see cref="ModbusOptions.MaxRegistersPerWrite"/> registers (verified on hardware; the
    /// vendor app also never sends more than 4), so longer writes are split into chunks.
    /// </summary>
    public void WriteMultipleRegisters(ushort address, ReadOnlySpan<ushort> values)
    {
        int max = _opt.MaxRegistersPerWrite;
        for (int offset = 0; offset < values.Length; offset += max)
        {
            var chunk = values.Slice(offset, Math.Min(max, values.Length - offset));
            WriteRegisterChunk((ushort)(address + offset), chunk);
        }
    }

    private void WriteRegisterChunk(ushort address, ReadOnlySpan<ushort> values)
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
        Exchange(BuildRequest(body), expectedFunction: 16, expectedLength: 8);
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

    /// <summary>
    /// Send a request and read its reply, resending on timeout/garbled reply (a dropped frame
    /// gets no reply). Safe for register reads/writes: rewriting the same values is idempotent.
    /// </summary>
    private byte[] Exchange(byte[] request, byte expectedFunction, int? expectedLength = null,
        int? maxRetries = null, TimeSpan? firstByteTimeout = null, int? expectedByteCount = null)
    {
        int retries = maxRetries ?? _opt.MaxRetries;
        Exception? last = null;
        for (int attempt = 0; attempt <= retries; attempt++)
        {
            try
            {
                transport.Purge();
                transport.Write(request);
                return ReadResponse(expectedFunction, expectedLength, firstByteTimeout ?? _opt.FirstByteTimeout, expectedByteCount);
            }
            catch (ModbusException ex)
            {
                last = ex;
            }
        }
        throw new ModbusException($"No valid response after {retries + 1} attempt(s).", last);
    }

    /// <summary>
    /// Read one reply. Completes as soon as the expected length has arrived — fixed for writes,
    /// taken from the byte-count field for reads, 5 bytes for an exception reply — otherwise
    /// falls back to an inter-byte silence gap, like the vendor app. A read reply whose byte count
    /// differs from <paramref name="expectedByteCount"/> answers another request (another program
    /// talking to the logger at the same time gets its replies too) and is rejected.
    /// </summary>
    private byte[] ReadResponse(byte expectedFunction, int? fixedLength, TimeSpan firstByteTimeout, int? expectedByteCount = null)
    {
        var buffer = new List<byte>(fixedLength ?? 256);
        int expectedLength = fixedLength ?? int.MaxValue;

        int first = transport.ReadByte(firstByteTimeout);
        if (first < 0) throw new ModbusException("Timed out waiting for response.");
        buffer.Add((byte)first);

        while (buffer.Count < expectedLength)
        {
            if (buffer.Count == 5 && buffer[1] == (expectedFunction | 0x80)) break; // exception reply
            if (buffer.Count == 3 && fixedLength is null && buffer[1] == expectedFunction)
                expectedLength = 5 + buffer[2]; // slave, fn, byteCount, data..., crc
            int b = transport.ReadByte(_opt.InterByteTimeout);
            if (b < 0) break;
            buffer.Add((byte)b);
        }

        var frame = buffer.ToArray();
        if (frame.Length < 5)
            throw new ModbusException($"Response too short ({frame.Length} bytes).");
        if (frame[1] == (expectedFunction | 0x80))
            throw new ModbusException($"Device returned Modbus exception code {frame[2]}.");
        if (frame[1] != expectedFunction)
            throw new ModbusException($"Unexpected function 0x{frame[1]:X2} (wanted 0x{expectedFunction:X2}).");

        if (fixedLength is null && frame[1] == expectedFunction && frame.Length != 5 + frame[2])
            throw new ModbusException($"Length mismatch ({frame.Length} bytes, byte count {frame[2]}).");

        ushort wantCrc = (ushort)(frame[^2] | (frame[^1] << 8));
        ushort gotCrc = ModbusCrc16.Calc(frame.AsSpan(0, frame.Length - 2));
        if (wantCrc != gotCrc)
            throw new ModbusException($"CRC mismatch (calc 0x{gotCrc:X4}, got 0x{wantCrc:X4}).");

        if (expectedByteCount is { } want && frame[2] != want)
            throw new ModbusException($"Reply for another request ({frame[2]} bytes, wanted {want}): is another program using the logger?");

        return frame;
    }
}

public sealed class ModbusOptions
{
    public int MaxRetries { get; init; } = 2;

    /// <summary>Max registers per function-16 frame; the Logger drops longer frames.</summary>
    public int MaxRegistersPerWrite { get; init; } = 4;
    public TimeSpan FirstByteTimeout { get; init; } = TimeSpan.FromMilliseconds(900);

    /// <summary>First-byte wait for stream batches; the Logger needs ~730 ms before replying.</summary>
    public TimeSpan StreamFirstByteTimeout { get; init; } = TimeSpan.FromSeconds(3);
    /// <summary>
    /// Silence that ends a reply when the expected length was not reached. Vendor app uses 900 ms;
    /// normally unused because replies complete on their expected length.
    /// </summary>
    public TimeSpan InterByteTimeout { get; init; } = TimeSpan.FromMilliseconds(900);
}

public sealed class ModbusException(string message, Exception? inner = null) : Exception(message, inner);
