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

    /// <summary>
    /// The line of the one logger attached; null when none is (the caller's open then says so).
    /// Both at once is refused: which to use cannot be guessed, and the Modbus reader enumerates
    /// even without a logger in it.
    /// </summary>
    public static LoggerLine? Detect(string productName = "Logger")
    {
        var devices = DeviceList.Local.GetHidDevices().ToList();
        bool xml = devices.Any(d => d.VendorID == Ft260.VendorId && d.ProductID == Ft260.ProductId && Ft260Transport.HasUartReports(d));
        bool modbus = devices.Any(d => !(d.VendorID == Ft260.VendorId && d.ProductID == Ft260.ProductId)
            && ((d.VendorID == ModbusVendorId && d.ProductID == ModbusProductId) || string.Equals(Name(d), productName, StringComparison.Ordinal)));
        return (modbus, xml) switch
        {
            (true, true) => throw new InvalidOperationException(
                "Both a Modbus logger or reader (7878:7000) and an XML logger (FT260, 0403:6030) are connected. Unplug one."),
            (true, false) => LoggerLine.Modbus,
            (false, true) => LoggerLine.Xml,
            _ => null,
        };
    }

    private static string? Name(HidDevice d)
    {
        try { return d.GetProductName(); } catch { return null; }
    }
}
