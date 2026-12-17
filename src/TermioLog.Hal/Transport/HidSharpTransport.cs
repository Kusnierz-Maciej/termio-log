using HidSharp;

namespace TermioLog.Hal.Transport;

/// <summary>
/// Real-device transport over HidSharp. The logger exchanges one UART byte per 2-byte HID
/// report <c>[0x00, dataByte]</c>: writes send one report per frame byte; reads take byte[1]
/// of each input report. Mirrors the reference app's KomunikacjaModbus.PortWrite/PortReadByte.
/// </summary>
public sealed class HidSharpTransport(TimeSpan? writePacing = null) : IByteTransport
{
    /// <summary>
    /// Delay after each 1-byte report. On Windows (vendor app) every HID write blocks until the
    /// device takes the report, which paces bytes implicitly; macOS does not, and unpaced frames
    /// were dropped ~50% of the time. 1–3 ms measured 0 drops in 108 frames; 2 ms is the default.
    /// </summary>
    public static readonly TimeSpan DefaultWritePacing = TimeSpan.FromMilliseconds(2);

    private readonly TimeSpan _writePacing = writePacing ?? DefaultWritePacing;
    private HidDevice? _device;
    private HidStream? _stream;

    public bool IsOpen => _stream is not null;

    public void Open(string productName = "Logger")
    {
        if (IsOpen) return;

        // Never the FT260 of an XML logger, whatever its name: Modbus bytes could reach it as commands.
        _device = DeviceList.Local.GetHidDevices()
            .Where(d => !(d.VendorID == Ft260.VendorId && d.ProductID == Ft260.ProductId))
            .FirstOrDefault(d => string.Equals(SafeName(d), productName, StringComparison.Ordinal))
            ?? throw new InvalidOperationException($"No HID device with product name '{productName}' found.");

        if (!_device.TryOpen(out _stream))
            throw new InvalidOperationException($"Failed to open HID device '{productName}'.");

        Thread.Sleep(40); // reference app settles 40ms after open

        static string? SafeName(HidDevice d)
        {
            try { return d.GetProductName(); } catch { return null; }
        }
    }

    public void Close()
    {
        _stream?.Close();
        _stream = null;
        _device = null;
    }

    public void Write(ReadOnlySpan<byte> frame)
    {
        var stream = Stream;
        var report = new byte[2]; // [0] = report id 0x00
        foreach (byte b in frame)
        {
            report[1] = b;
            stream.Write(report, 0, 2);
            if (_writePacing > TimeSpan.Zero) Thread.Sleep(_writePacing);
        }
    }

    public int ReadByte(TimeSpan timeout)
    {
        var stream = Stream;
        stream.ReadTimeout = (int)Math.Clamp(timeout.TotalMilliseconds, 1, int.MaxValue);
        var buf = new byte[2];
        try
        {
            int read = stream.Read(buf, 0, 2);
            return read >= 2 ? buf[1] : -1; // data byte is at index 1
        }
        catch (TimeoutException)
        {
            return -1;
        }
    }

    public void Purge() => Stream.Flush();

    public void Dispose() => Close();

    private HidStream Stream =>
        _stream ?? throw new InvalidOperationException("Transport is not open.");
}
