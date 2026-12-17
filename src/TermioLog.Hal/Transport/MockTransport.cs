using TermioLog.Hal.Devices;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Registers;

namespace TermioLog.Hal.Transport;

/// <summary>
/// In-memory fake device for offline Console use and tests. It holds a register bank and
/// answers Modbus function 3/6/16 requests with correctly framed, CRC-valid responses, so the
/// layers above behave exactly as against real hardware. Like the firmware, single writes to the
/// control registers 80–83 act on reg 0's low byte (start mode, recording, wrap-around); see
/// <see cref="ApplyControlWrite"/>. Reg 0 can still be set directly to fake any state.
/// Time moves only when a test says so (<see cref="AdvanceTo"/>): then the mock starts a
/// scheduled recording and records samples, as the logger does.
/// </summary>
public sealed class MockTransport : IByteTransport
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

    /// <summary>Stored log records (two words each) served by the reg-144 stream.</summary>
    public List<(ushort W0, ushort W1)> LogRecords { get; } = [];

    /// <summary>Records per stream batch; the tested Logger returns 62.</summary>
    public int StreamBatchSize { get; init; } = 62;

    /// <summary>
    /// Simulate the device serving the next N stream batches (its pointer advances) but the
    /// reply getting lost on the way back — the case where a blind resend would skip data.
    /// </summary>
    public int DropNextStreamReplies { get; set; }

    /// <summary>Set the write index (regs 11–12) to the number of stored records.</summary>
    public void SyncWriteIndexToRecords() => SetPackedIndex(Reg.WriteIndex, (uint)LogRecords.Count);

    /// <summary>Most samples the memory holds; null = the model's (<see cref="DeviceCapacity"/>, reg 17).</summary>
    public int? Capacity { get; set; }

    /// <summary>
    /// What the logger measures at a time, as the two words of a stored record. Default: the live
    /// reading (regs 15–16; temperature-only models store the second word as 0).
    /// </summary>
    public Func<DateTime, (ushort W0, ushort W1)>? Measure { get; set; }

    private long _overwritten;   // samples of this recording dropped by wrap-around

    /// <summary>
    /// Let the logger's time run to <paramref name="time"/> (regs 1–4). In start mode 2 a recording
    /// starts when the clock passes the set start time (regs 5–8). While recording, sample n is
    /// measured at start time + interval × (n − 1), as the download reconstructs it; when the
    /// memory is full, the oldest is overwritten (wrap bit set) or the recording stops.
    /// </summary>
    public void AdvanceTo(DateTime time)
    {
        DateTime? before = TryDate(Reg.Clock);
        Load(Reg.Clock, Codec.EncodeDateTime(time));
        ushort state = _registers[Reg.State];
        if ((state & 0x3) == 2 && (state & Reg.StateLogging) == 0
            && TryDate(Reg.StartTime) is { } at && before is { } b && b < at && at <= time)
            BeginRecording(fromClock: false);
        RecordDueSamples(time);
    }

    /// <summary>The button on the logger: starts a recording in start mode 0, when none is running.</summary>
    public void PressButton()
    {
        ushort state = _registers[Reg.State];
        if ((state & 0x3) == 0 && (state & Reg.StateLogging) == 0) BeginRecording(fromClock: true);
    }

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
                if (addr == Reg.LogStream && count == 0)
                {
                    var batch = BuildStreamResponse(slave); // pointer advances regardless
                    if (DropNextStreamReplies > 0) DropNextStreamReplies--;
                    else Respond(batch);
                }
                else Respond(BuildReadResponse(slave, addr, count));
                break;
            }
            case 6: // write single register
            {
                ushort value = (ushort)((_rxFromHost[4] << 8) | _rxFromHost[5]);
                if (addr < _registers.Length) _registers[addr] = value;
                ApplyControlWrite(addr, value);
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

    /// <summary>
    /// Firmware behaviour of the control registers (register-map.md, "Control registers"): regs
    /// 80 and 81 set start-mode bits 0 and 1, reg 83 the wrap-around bit 3. A write to reg 80 or 81
    /// also ends a running recording, whatever started it and even when it writes the mode already
    /// set (tested on a TERMIO 15, 2026-12-17). Reg 82 = 1 starts a recording only in start mode 1
    /// (From computer) and only when none is running: it sets bit 2, clears the alarm arrows (high
    /// byte) and resets the write index (no samples stored). Reg 82 = 0 stops a recording only in
    /// start mode 1: one started by the button runs on. The stored samples stay.
    /// </summary>
    private void ApplyControlWrite(ushort addr, ushort value)
    {
        ushort state = _registers[Reg.State];
        bool on = value != 0;
        switch (addr)
        {
            case Reg.StartModeBit0: state = SetBit(SetBit(state, 0x0001, on), Reg.StateLogging, false); break;
            case Reg.StartModeBit1: state = SetBit(SetBit(state, 0x0002, on), Reg.StateLogging, false); break;
            case Reg.WrapAround: state = SetBit(state, 0x0008, on); break;
            case Reg.Logging when !on && (state & 0x3) == 1: state = SetBit(state, Reg.StateLogging, false); break;
            case Reg.Logging when (state & 0x3) == 1 && (state & Reg.StateLogging) == 0:
                BeginRecording(fromClock: true);
                return;
            default: return;
        }
        _registers[Reg.State] = state;
    }

    /// <summary>
    /// A new recording: bit 2 set, arrows cleared, memory emptied. Started now (from the computer
    /// or the button) it takes the clock as its start time; a scheduled one keeps its set time.
    /// </summary>
    private void BeginRecording(bool fromClock)
    {
        _registers[Reg.State] = (ushort)((_registers[Reg.State] & 0x00FF) | Reg.StateLogging);
        LogRecords.Clear();
        _overwritten = 0;
        SyncWriteIndexToRecords();
        if (fromClock) Array.Copy(_registers, Reg.Clock, _registers, Reg.StartTime, 4);
    }

    private void RecordDueSamples(DateTime time)
    {
        ushort state = _registers[Reg.State];
        if ((state & Reg.StateLogging) == 0 || TryDate(Reg.StartTime) is not { } start || time < start) return;
        var interval = Codec.DecodeInterval([_registers[Reg.Interval], _registers[Reg.Interval + 1]]);
        if (interval <= TimeSpan.Zero) return;
        int capacity = Capacity ?? DeviceCapacity.MaxSamplesFor(_registers[Reg.DeviceType]);
        bool wrap = (state & 0x0008) != 0;

        long recorded = LogRecords.Count + _overwritten;
        long due = (time - start).Ticks / interval.Ticks + 1;
        if (!wrap) due = Math.Min(due, capacity);
        else if (due - recorded > capacity)
        {
            // More than a memory's worth: only the last `capacity` samples survive.
            _overwritten += LogRecords.Count + (due - recorded - capacity);
            LogRecords.Clear();
            recorded = due - capacity;
        }
        for (long n = recorded; n < due; n++) LogRecords.Add(MeasureAt(start + interval * n));
        if (LogRecords.Count > capacity)
        {
            int excess = LogRecords.Count - capacity;
            LogRecords.RemoveRange(0, excess);
            _overwritten += excess;
        }
        if (!wrap && LogRecords.Count >= capacity)
            _registers[Reg.State] = (ushort)(state & ~Reg.StateLogging);
        SyncWriteIndexToRecords();
    }

    private (ushort W0, ushort W1) MeasureAt(DateTime time)
        => Measure?.Invoke(time) ?? (_registers[Reg.LiveTempHum],
            _registers[Reg.DeviceType].HiByte() == 0x02 ? _registers[Reg.LiveTempHum + 1] : (ushort)0);

    private DateTime? TryDate(ushort address)
    {
        try { return Codec.DecodeDateTime(_registers[address..(address + 4)]); }
        catch (ArgumentOutOfRangeException) { return null; }
    }

    private static ushort SetBit(ushort word, ushort bit, bool on) => (ushort)(on ? word | bit : word & ~bit);

    /// <summary>Like the device: serve a batch from readIndex (1-based) and advance it.</summary>
    private byte[] BuildStreamResponse(byte slave)
    {
        uint readIndex = GetPackedIndex(Reg.ReadIndex);
        int from = (int)Math.Max(readIndex, 1) - 1;
        int n = Math.Clamp(LogRecords.Count - from, 0, StreamBatchSize);
        var body = new List<byte>(3 + n * 4) { slave, 3, (byte)(n * 4) };
        foreach (var (w0, w1) in LogRecords.Skip(from).Take(n))
        {
            body.Add(w0.HiByte()); body.Add(w0.LoByte());
            body.Add(w1.HiByte()); body.Add(w1.LoByte());
        }
        SetPackedIndex(Reg.ReadIndex, (uint)(from + n + 1));
        return [.. body];
    }

    // Index packing: hi = [0, w0.Hi], lo = [w0.Lo, w1.Hi]; w1.Lo is left untouched.
    private uint GetPackedIndex(ushort address)
    {
        ushort w0 = _registers[address], w1 = _registers[address + 1];
        return ((uint)w0.HiByte() << 16) | ((uint)w0.LoByte() << 8) | w1.HiByte();
    }

    private void SetPackedIndex(ushort address, uint index)
    {
        _registers[address] = (ushort)(((index >> 16) & 0xFF) << 8 | ((index >> 8) & 0xFF));
        _registers[address + 1] = (ushort)((index & 0xFF) << 8 | _registers[address + 1].LoByte());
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
