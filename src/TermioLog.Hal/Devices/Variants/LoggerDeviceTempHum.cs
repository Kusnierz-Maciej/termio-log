using TermioLog.Hal.Modbus;

namespace TermioLog.Hal.Devices.Variants;

/// <summary>
/// Per-production variant for models that include a humidity sensor. Only difference from the
/// base is that humidity channels are reported/written; everything else is inherited.
/// </summary>
public sealed class LoggerDeviceTempHum(IModbusClient modbus) : LoggerDevice(modbus)
{
    protected override bool HasHumidity => true;
}
