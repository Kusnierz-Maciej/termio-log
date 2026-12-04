namespace TermioLog.Hal.Transport;

/// <summary>
/// Low-level byte transport to the logger. The device is a vendor HID device whose reports
/// carry one UART byte each (<c>[0x00, dataByte]</c>). Implementations hide that framing and
/// expose a simple byte stream; the Modbus layer above deals only in frame bytes.
/// </summary>
public interface IHidTransport : IDisposable
{
    bool IsOpen { get; }

    /// <summary>Open the first device matching <paramref name="productName"/> (default "Logger").</summary>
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
