using HidSharp;
using TermioLog.Hal.Model;

namespace TermioLog.Hal.Transport;

/// <summary>
/// Which line the attached logger speaks, told by its USB ID and never by its model name
/// (docs/hal-split.md): <c>7878:7000</c> (or the product name the CLI is given) Modbus,
/// <c>0403:6030</c> with a UART interface XML.
/// </summary>
public static class LoggerUsb
{
    public const int ModbusVendorId = 0x7878, ModbusProductId = 0x7000;

    /// <summary>The product names the two lines give over USB; also what <c>--device</c> takes.</summary>
    public const string ModbusProductName = "Logger", XmlProductName = "FT260";

    /// <summary>
    /// The line of the logger attached; null when none is (the caller's open then says so).
    /// <paramref name="asked"/>: the product name the user gave, null when they gave none.
    /// </summary>
    public static LoggerLine? Detect(string? asked = null)
    {
        var devices = DeviceList.Local.GetHidDevices().ToList();
        bool xml = devices.Any(d => d.VendorID == Ft260.VendorId && d.ProductID == Ft260.ProductId && Ft260Transport.HasUartReports(d));
        bool modbus = devices.Any(d => !(d.VendorID == Ft260.VendorId && d.ProductID == Ft260.ProductId)
            && ((d.VendorID == ModbusVendorId && d.ProductID == ModbusProductId) || string.Equals(Name(d), asked ?? ModbusProductName, StringComparison.Ordinal)));
        return Choose(modbus, xml, asked);
    }

    /// <summary>
    /// A name asked for decides, so the other kind is never opened in its place. Without one, both
    /// at once is refused: which to use cannot be guessed, and the docking station enumerates even
    /// without a logger in it.
    /// </summary>
    public static LoggerLine? Choose(bool modbus, bool xml, string? asked) => (modbus, xml, asked) switch
    {
        (_, _, XmlProductName) => LoggerLine.Xml,
        (_, _, not null) => modbus ? LoggerLine.Modbus : null,
        (true, true, _) => throw new InvalidOperationException(
            "A docking station and a logger with USB port are both connected. Choose one: --device Logger (docking station) or --device FT260 (USB port)."),
        (true, false, _) => LoggerLine.Modbus,
        (false, true, _) => LoggerLine.Xml,
        _ => null,
    };

    private static string? Name(HidDevice d)
    {
        try { return d.GetProductName(); } catch { return null; }
    }
}
