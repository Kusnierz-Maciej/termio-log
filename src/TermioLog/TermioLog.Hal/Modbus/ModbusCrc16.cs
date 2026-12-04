namespace TermioLog.Hal.Modbus;

/// <summary>Standard Modbus RTU CRC-16 (init 0xFFFF, reflected, polynomial 0xA001).</summary>
public static class ModbusCrc16
{
    public static ushort Calc(ReadOnlySpan<byte> data)
    {
        ushort crc = 0xFFFF;
        foreach (byte b in data)
        {
            crc ^= b;
            for (int i = 0; i < 8; i++)
                crc = (crc & 1) != 0 ? (ushort)((crc >> 1) ^ 0xA001) : (ushort)(crc >> 1);
        }
        return crc;
    }
}
