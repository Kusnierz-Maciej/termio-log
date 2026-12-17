using TermioLog.Hal.Modbus;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Devices;

/// <summary>
/// Creates the right <see cref="ILoggerDevice"/> for the attached hardware: the line by USB ID
/// (<see cref="LoggerUsb"/>, the caller's choice of transport), then on Modbus the variant by the
/// device-type register. Callers only ever see <see cref="ILoggerDevice"/>.
/// </summary>
public static class LoggerDeviceFactory
{
    /// <summary>
    /// Open the transport, probe the device type, and return the matching device (already connected).
    /// Ownership of <paramref name="transport"/> passes to the returned device.
    /// </summary>
    public static async Task<ILoggerDevice> CreateAsync(
        IByteTransport transport, string productName = "Logger", CancellationToken ct = default)
    {
        if (!transport.IsOpen) transport.Open(productName);
        var modbus = new ModbusClient(transport);

        ushort deviceType = await Task.Run(
            () => modbus.ReadHoldingRegisters(Reg.DeviceType, 1)[0], ct).ConfigureAwait(false);

        ILoggerDevice device = Select(deviceType, modbus);
        await device.ConnectAsync(ct).ConfigureAwait(false);
        return device;
    }

    /// <summary>
    /// The XML-line device (<see cref="XmlLoggerDevice"/>) over an FT260 transport or the XML mock,
    /// already connected. Ownership of <paramref name="transport"/> passes to the returned device,
    /// as with <see cref="CreateAsync"/>.
    /// </summary>
    public static async Task<ILoggerDevice> CreateXmlAsync(
        IByteTransport transport, XmodemOptions? options = null, CancellationToken ct = default)
    {
        if (!transport.IsOpen) await Task.Run(() => transport.Open(), ct).ConfigureAwait(false);
        var device = new XmlLoggerDevice(new XmodemCommandClient(transport, options));
        await device.ConnectAsync(ct).ConfigureAwait(false);
        return device;
    }

    /// <summary>
    /// Pick the concrete implementation for a device-type value. Mirrors the vendor app
    /// (<c>GM.ReadConfig_1_Ok</c>): it formats reg 17 as <c>"X4"</c> and treats a leading
    /// <c>"02"</c> — i.e. high byte <c>0x02</c> (<c>0x02xx</c>) — as a temperature + humidity model.
    /// Everything else is temperature-only.
    /// </summary>
    public static ILoggerDevice Select(ushort deviceType, IModbusClient modbus) => (deviceType >> 8) switch
    {
        0x02 => new Variants.LoggerDeviceTempHum(modbus),
        _ => new LoggerDevice(modbus),
    };
}
