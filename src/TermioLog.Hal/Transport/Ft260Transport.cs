using HidSharp;

namespace TermioLog.Hal.Transport;

/// <summary>
/// The XML line's transport over HidSharp: the FT260 bridge (<c>0403:6030</c>), its UART set up
/// for the logger, bytes in and out through the bridge's data reports (<see cref="Ft260"/>).
/// <para>The chip can show two HID interfaces (I²C and UART, by its DCNF pins); this opens the
/// one whose report descriptor has the <c>0xFE</c> output report. Not run on hardware yet: the
/// setup values, the interface choice and the timing are in docs/hardware-checks.md § 3.</para>
/// </summary>
public sealed class Ft260Transport(int baudRate = Ft260.LoggerBaudRate) : IByteTransport
{
    private HidDevice? _device;
    private HidStream? _stream;
    private readonly Queue<byte> _received = new();
    private byte[] _input = [];

    public bool IsOpen => _stream is not null;

    /// <summary>The UART settings the chip reported after the setup (null before Open, or when it would not say).</summary>
    public Ft260UartSettings? UartSettings { get; private set; }

    /// <summary>Whether the chip took the setup: its reported settings are the ones asked for.</summary>
    public bool UartSetupConfirmed => UartSettings == Ft260.Expected(baudRate);

    /// <summary>Opens the first FT260 with a UART interface; the product name is not used (the bridge is found by its USB ID).</summary>
    public void Open(string productName = "Logger")
    {
        if (IsOpen) return;
        var candidates = DeviceList.Local.GetHidDevices(Ft260.VendorId, Ft260.ProductId).ToList();
        if (candidates.Count == 0)
            throw new InvalidOperationException("No FT260 bridge (0403:6030) found.");
        _device = candidates.FirstOrDefault(HasUartReports)
            ?? throw new InvalidOperationException("The FT260 bridge shows no UART interface (only I²C?).");
        if (!_device.TryOpen(out _stream))
            throw new InvalidOperationException("Failed to open the FT260 bridge.");
        _input = new byte[Math.Max(64, _device.GetMaxInputReportLength())];
        foreach (var report in Ft260.UartSetup(baudRate))
            _stream.SetFeature(Pad(report, _device.GetMaxFeatureReportLength()));
        UartSettings = ReadUartSettings();
        Thread.Sleep(40); // as LogSoft after opening
    }

    /// <summary>Read back, not enforced: a mismatch is for the caller to show (docs/hardware-checks.md § 3).</summary>
    private Ft260UartSettings? ReadUartSettings()
    {
        try
        {
            var report = new byte[Math.Max(10, _device!.GetMaxFeatureReportLength())];
            report[0] = Ft260.UartSettingsReport;
            _stream!.GetFeature(report);
            return Ft260.ParseUartSettings(report);
        }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    internal static bool HasUartReports(HidDevice d)
    {
        try
        {
            return d.GetReportDescriptor().OutputReports.Any(r => r.ReportID == Ft260.UartReportMax);
        }
        catch
        {
            return false;
        }
    }

    private static byte[] Pad(byte[] report, int length) =>
        report.Length >= length ? report : [.. report, .. new byte[length - report.Length]];

    public void Close()
    {
        _stream?.Close();
        _stream = null;
        _device = null;
        UartSettings = null;
        _received.Clear();
    }

    public void Dispose() => Close();

    /// <summary>All reports of a write go out back to back: an XMODEM block must not pause (20 ms between bytes).</summary>
    public void Write(ReadOnlySpan<byte> frame)
    {
        var stream = Stream;
        foreach (var report in Ft260.DataReports(frame, _device!.GetMaxOutputReportLength()))
            stream.Write(report);
    }

    public int ReadByte(TimeSpan timeout)
    {
        if (_received.Count > 0) return _received.Dequeue();
        var stream = Stream;
        var until = DateTime.UtcNow + timeout;
        while (_received.Count == 0)
        {
            var left = until - DateTime.UtcNow;
            if (left <= TimeSpan.Zero) return -1;
            stream.ReadTimeout = (int)Math.Clamp(left.TotalMilliseconds, 1, int.MaxValue);
            int read;
            try
            {
                read = stream.Read(_input, 0, _input.Length);
            }
            catch (TimeoutException)
            {
                return -1;
            }
            // Status and interrupt reports carry no UART bytes: read on.
            foreach (byte b in Ft260.UartData(_input.AsSpan(0, read))) _received.Enqueue(b);
        }
        return _received.Dequeue();
    }

    public void Purge()
    {
        _received.Clear();
        Stream.Flush();
    }

    private HidStream Stream => _stream ?? throw new InvalidOperationException("Transport is not open.");
}
