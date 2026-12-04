using TermioLog.Hal.Modbus;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Devices;

/// <summary>
/// Creates the right <see cref="ILoggerDevice"/> for the attached hardware by reading the
/// device-type register before committing to a concrete implementation. Callers only ever see
/// <see cref="ILoggerDevice"/>.
/// </summary>
public static class LoggerDeviceFactory
{
    /// <summary>
    /// Open the transport, probe the device type, and return the matching device (already connected).
    /// Ownership of <paramref name="transport"/> passes to the returned device.
    /// </summary>
    public static async Task<ILoggerDevice> CreateAsync(
        IHidTransport transport, string productName = "Logger", CancellationToken ct = default)
    {
        if (!transport.IsOpen) transport.Open(productName);
        var modbus = new ModbusClient(transport);

        ushort deviceType = await Task.Run(
            () => modbus.ReadHoldingRegisters(Reg.DeviceType, 1)[0], ct).ConfigureAwait(false);

        ILoggerDevice device = Select(deviceType, modbus);
        await device.ConnectAsync(ct).ConfigureAwait(false);
        return device;
    }

    /// <summary>Pick the concrete implementation for a device-type value. Extend as models are added.</summary>
    public static ILoggerDevice Select(ushort deviceType, IModbusClient modbus) => deviceType switch
    {
        // Map specific humidity-capable types here, e.g.:
        // 0x0002 => new Variants.LoggerDeviceTempHum(modbus),
        _ => new LoggerDevice(modbus),
    };
}
