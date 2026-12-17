namespace TermioLog.Hal.Transport;

/// <summary>
/// The FTDI FT260 USB-HID ↔ UART bridge of the XML loggers (<c>0403:6030</c>), as reports: the
/// UART setup (feature report <c>0xA1</c>), data out (output report <c>0xFE</c>, <c>[len, data…]</c>)
/// and data in (input reports <c>0xF0</c>–<c>0xFE</c>, <c>[len, data…]</c>). Pure framing, shared by
/// <see cref="Ft260Transport"/> (HidSharp) and mirrored in web/src/hal/ft260.ts (WebHID).
/// <para>Sources: the request codes and report IDs from the Linux driver's enums
/// (drivers/hid/hid-ft260.c), the <c>0xFE</c> data report and the little-endian baud rate from
/// LogSoft (<c>HidSharpWrapper</c>). FTDI's AN_394 was not at hand: the payload values of the
/// setup requests (one byte each, 0 = none / one stop bit) are assumptions to check on hardware
/// (docs/hardware-checks.md § 3). Nothing here has run on an FT260 yet.</para>
/// </summary>
public static class Ft260
{
    public const int VendorId = 0x0403, ProductId = 0x6030;

    /// <summary>Feature report: system settings (set requests below; get = the system status).</summary>
    public const byte SystemSettings = 0xA1;

    /// <summary>Requests inside a system-settings report (Linux hid-ft260.c, "Feature Out").</summary>
    public const byte SetUartMode = 0x03, SetUartReset = 0x40, SetUartBaudRate = 0x42, SetUartDataBit = 0x43,
        SetUartParity = 0x44, SetUartStopBit = 0x45, SetUartBreaking = 0x46;

    /// <summary>UART mode (flow control): 0 off, 1 RTS/CTS, 2 DTR/DSR, 3 XON/XOFF, 4 no flow control (Linux driver).</summary>
    public const byte UartNoFlowControl = 4;

    /// <summary>Data reports: <c>0xF0</c> + (len − 1) / 4 by the chip's scheme; LogSoft always sends <c>0xFE</c>.</summary>
    public const byte UartReportMin = 0xF0, UartReportMax = 0xFE;

    /// <summary>Most data bytes in one report (<c>0xFE</c>).</summary>
    public const int MaxPayload = 60;

    /// <summary>The logger's UART: 57600 bps, 8 data bits, no parity, one stop bit, no flow control (xml-protocol.md § 1).</summary>
    public const int LoggerBaudRate = 57600;

    /// <summary>
    /// The feature reports that set the UART up, in order, each starting with its report ID:
    /// no flow control, the baud rate (four bytes, little-endian), 8 data bits, no parity, one
    /// stop bit, no break.
    /// </summary>
    public static IReadOnlyList<byte[]> UartSetup(int baudRate = LoggerBaudRate) =>
    [
        [SystemSettings, SetUartMode, UartNoFlowControl],
        [SystemSettings, SetUartBaudRate, (byte)baudRate, (byte)(baudRate >> 8), (byte)(baudRate >> 16), (byte)(baudRate >> 24)],
        [SystemSettings, SetUartDataBit, 8],
        [SystemSettings, SetUartParity, 0],
        [SystemSettings, SetUartStopBit, 0],
        [SystemSettings, SetUartBreaking, 0],
    ];

    /// <summary>
    /// The output reports for a run of bytes: <c>[0xFE, len, data…]</c>, at most 60 data bytes each
    /// (an XMODEM block of 133 bytes is three). Padded to <paramref name="reportLength"/> when the
    /// device's reports are longer (HID writes are whole reports on some systems).
    /// </summary>
    public static List<byte[]> DataReports(ReadOnlySpan<byte> data, int reportLength = 0)
    {
        var reports = new List<byte[]>();
        for (int at = 0; at < data.Length; at += MaxPayload)
        {
            int n = Math.Min(MaxPayload, data.Length - at);
            var report = new byte[Math.Max(2 + n, reportLength)];
            report[0] = UartReportMax;
            report[1] = (byte)n;
            data.Slice(at, n).CopyTo(report.AsSpan(2));
            reports.Add(report);
        }
        return reports;
    }

    /// <summary>
    /// The UART bytes in an input report (with its report ID first): the <c>len</c> bytes after the
    /// length of a <c>0xF0</c>–<c>0xFE</c> report. Empty for any other report (the UART status and
    /// interrupt reports <c>0xB1</c>, <c>0xE0</c>, <c>0xE1</c> may come unasked) or a bad length.
    /// </summary>
    public static ReadOnlySpan<byte> UartData(ReadOnlySpan<byte> report)
    {
        if (report.Length < 2 || report[0] < UartReportMin || report[0] > UartReportMax) return [];
        int n = report[1];
        return n <= report.Length - 2 ? report.Slice(2, n) : [];
    }
}
