using TermioLog.Hal.Modbus;

namespace TermioLog.Hal.Transport;

/// <summary>
/// In-memory fake device for offline Console use and tests. It holds a register bank and
/// answers Modbus function 3/6/16 requests with correctly framed, CRC-valid responses, so the
/// layers above behave exactly as against real hardware.
/// </summary>
public sealed class MockTransport : IHidTransport
{
    private readonly ushort[] _registers;
    private readonly List<byte> _rxFromHost = [];   // bytes the host wrote, assembled into a request
    private readonly Queue<byte> _txToHost = new();  // bytes queued for the host to read back

    public bool IsOpen { get; private set; }

    /// <summary>
    /// Largest function-16 write the device accepts. The real Logger silently ignores longer
    /// frames (no reply), so the mock does the same — see protocol.md.
    /// </summary>
    public int MaxRegistersPerWrite { get; init; } = 4;

    public MockTransport(int registerCount = 1024) => _registers = new ushort[registerCount];

    /// <summary>Preload a block of registers (e.g. from a captured dump).</summary>
    public void Load(ushort startAddress, params ushort[] values)
        => Array.Copy(values, 0, _registers, startAddress, values.Length);

    public ushort this[int address]
    {
        get => _registers[address];
        set => _registers[address] = value;
    }

    public void Open(string productName = "Logger") => IsOpen = true;
    public void Close() => IsOpen = false;
    public void Purge() { _rxFromHost.Clear(); _txToHost.Clear(); }
    public void Dispose() => Close();

    /// <summary>Simulate the device losing the next N request frames (no reply), as seen on macOS.</summary>
    public int DropNextFrames { get; set; }

    public void Write(ReadOnlySpan<byte> frame)
    {
        if (DropNextFrames > 0) { DropNextFrames--; return; }
        foreach (byte b in frame) _rxFromHost.Add(b);
        TryHandleRequest();
    }

    public int ReadByte(TimeSpan timeout) => _txToHost.Count > 0 ? _txToHost.Dequeue() : -1;

    private void TryHandleRequest()
    {
        // Minimal Modbus RTU request lengths: read = 8, write single = 8, write multiple = 9 + 2*n
        if (_rxFromHost.Count < 8) return;

        byte slave = _rxFromHost[0];
        byte function = _rxFromHost[1];
        ushort addr = (ushort)((_rxFromHost[2] << 8) | _rxFromHost[3]);

        switch (function)
        {
            case 3: // read holding registers
            {
                ushort count = (ushort)((_rxFromHost[4] << 8) | _rxFromHost[5]);
                if (_rxFromHost.Count < 8) return;
                Respond(BuildReadResponse(slave, addr, count));
                break;
            }
            case 6: // write single register
            {
                ushort value = (ushort)((_rxFromHost[4] << 8) | _rxFromHost[5]);
                if (addr < _registers.Length) _registers[addr] = value;
                Respond([.. _rxFromHost.Take(6)]); // echo request body, CRC re-appended
                break;
            }
            case 16: // write multiple registers
            {
                ushort count = (ushort)((_rxFromHost[4] << 8) | _rxFromHost[5]);
                int needed = 9 + count * 2;
                if (_rxFromHost.Count < needed) return;
                if (count > MaxRegistersPerWrite) break;   // like the device: no reply
                for (int i = 0; i < count; i++)
                {
                    int p = 7 + i * 2;
                    _registers[addr + i] = (ushort)((_rxFromHost[p] << 8) | _rxFromHost[p + 1]);
                }
                Respond([slave, 16, _rxFromHost[2], _rxFromHost[3], _rxFromHost[4], _rxFromHost[5]]);
                break;
            }
            default:
                _rxFromHost.Clear();
                return;
        }
        _rxFromHost.Clear();
    }

    private byte[] BuildReadResponse(byte slave, ushort addr, ushort count)
    {
        var body = new List<byte>(3 + count * 2) { slave, 3, (byte)(count * 2) };
        for (int i = 0; i < count; i++)
        {
            ushort w = addr + i < _registers.Length ? _registers[addr + i] : (ushort)0;
            body.Add(w.HiByte());
            body.Add(w.LoByte());
        }
        return [.. body];
    }

    private void Respond(byte[] body)
    {
        ushort crc = ModbusCrc16.Calc(body);
        foreach (byte b in body) _txToHost.Enqueue(b);
        _txToHost.Enqueue((byte)(crc & 0xFF));
        _txToHost.Enqueue((byte)(crc >> 8));
    }
}

file static class ByteExtensions
{
    public static byte HiByte(this ushort v) => (byte)(v >> 8);
    public static byte LoByte(this ushort v) => (byte)(v & 0xFF);
}
