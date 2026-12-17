namespace TermioLog.Hal.Xml;

/// <summary>
/// CRC-16/XMODEM: polynomial 0x1021, initial value 0, not reflected, no final XOR. The XML line's
/// XMODEM blocks carry it over their 128 data bytes, high byte first (LogSoft <c>cCrc16</c>). Not
/// the Modbus CRC (<see cref="Modbus.ModbusCrc16"/>).
/// </summary>
public static class XmodemCrc16
{
    public static ushort Calc(ReadOnlySpan<byte> data)
    {
        ushort crc = 0;
        foreach (byte b in data)
        {
            crc ^= (ushort)(b << 8);
            for (int i = 0; i < 8; i++)
                crc = (crc & 0x8000) != 0 ? (ushort)((crc << 1) ^ 0x1021) : (ushort)(crc << 1);
        }
        return crc;
    }
}
