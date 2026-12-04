namespace TermioLog.Hal.Modbus;

/// <summary>A decoded Modbus response carrying the register words read from the device.</summary>
public readonly record struct ModbusResponse(byte Slave, byte Function, ushort[] Registers);

public interface IModbusClient
{
    /// <summary>Read <paramref name="count"/> holding registers (function 3).</summary>
    ushort[] ReadHoldingRegisters(ushort address, ushort count);

    /// <summary>
    /// Read a device-sized batch from a stream register (function 3 with count 0; the device
    /// picks the length). Single attempt: the device advances its stream pointer when it
    /// answers, so a blind resend could skip data — the caller must re-seek on failure.
    /// </summary>
    ushort[] ReadStream(ushort address);

    /// <summary>Write one holding register (function 6).</summary>
    void WriteSingleRegister(ushort address, ushort value);

    /// <summary>Write multiple holding registers (function 16).</summary>
    void WriteMultipleRegisters(ushort address, ReadOnlySpan<ushort> values);
}
