namespace TermioLog.Hal.Transport;

/// <summary>
/// Low-level byte transport to the logger: the UART byte stream behind the USB device, for both
/// protocol lines. Implementations hide the USB framing: the Modbus line's vendor HID device
/// carries one byte per report (<c>[0x00, dataByte]</c>, <see cref="HidSharpTransport"/>); the XML
/// line's FTDI FT260 bridge carries up to 60 per report. The protocol layers above (Modbus, XML
/// commands and XMODEM) deal only in bytes, so the link test and the protocol log work for both.
/// </summary>
public interface IByteTransport : IDisposable
{
    bool IsOpen { get; }

    /// <summary>
    /// Open the first device matching <paramref name="productName"/> (default "Logger", the Modbus
    /// line's HID product name). A transport that finds its device another way (by USB ID) may
    /// ignore it.
    /// </summary>
    void Open(string productName = "Logger");

    void Close();

    /// <summary>Write every byte of <paramref name="frame"/> to the device.</summary>
    void Write(ReadOnlySpan<byte> frame);

    /// <summary>
    /// Read a single byte, blocking up to <paramref name="timeout"/>.
    /// Returns -1 on timeout (no byte available).
    /// </summary>
    int ReadByte(TimeSpan timeout);

    /// <summary>Discard any buffered input/output.</summary>
    void Purge();
}
