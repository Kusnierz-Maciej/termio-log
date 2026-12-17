using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The FT260 bridge's report framing (codes from the Linux driver and LogSoft; not run on an
/// FT260 yet). Mirrored in web/test/ft260.test.ts.
/// </summary>
public class Ft260Tests
{
    [Fact]
    public void Uart_setup_is_57600_8N1_without_flow_control()
    {
        var setup = Ft260.UartSetup();
        Assert.All(setup, r => Assert.Equal(0xA1, r[0]));
        Assert.Equal([0xA1, 0x03, 0x04], setup[0]);
        // 57600 = 0x0000E100, little-endian (LogSoft wrote 9600 as 0x80 0x25).
        Assert.Equal([0xA1, 0x42, 0x00, 0xE1, 0x00, 0x00], setup[1]);
        Assert.Equal([0xA1, 0x43, 0x08], setup[2]);
        Assert.Equal([[0xA1, 0x44, 0x00], [0xA1, 0x45, 0x00], [0xA1, 0x46, 0x00]], setup.Skip(3));
        Assert.Equal([0xA1, 0x42, 0x80, 0x25, 0x00, 0x00], Ft260.UartSetup(9600)[1]);
    }

    [Fact]
    public void Data_goes_out_in_reports_of_at_most_60_bytes()
    {
        var block = XmodemCommandClient.Block(1, "data"u8);
        var reports = Ft260.DataReports(block);
        Assert.Equal([62, 62, 15], reports.Select(r => r.Length));
        Assert.All(reports, r => Assert.Equal(0xFE, r[0]));
        Assert.Equal([60, 60, 13], reports.Select(r => (int)r[1]));
        Assert.Equal(block, reports.SelectMany(r => r[2..(2 + r[1])]));
        Assert.Equal([0xFE, 1, (byte)'c'], Ft260.DataReports("c"u8).Single());
        Assert.Empty(Ft260.DataReports([]));
        // Padded to the device's report length, the length byte unchanged.
        var padded = Ft260.DataReports("c"u8, reportLength: 64).Single();
        Assert.Equal(64, padded.Length);
        Assert.Equal(1, padded[1]);
    }

    [Fact]
    public void Input_reports_give_their_uart_bytes_and_nothing_else()
    {
        Assert.Equal("OK"u8.ToArray(), Ft260.UartData([0xF0, 2, (byte)'O', (byte)'K', 0, 0]).ToArray());
        Assert.Equal([0x43], Ft260.UartData([0xFE, 1, 0x43]).ToArray());
        Assert.True(Ft260.UartData([0xB1, 1, 0x43]).IsEmpty);   // UART interrupt status
        Assert.True(Ft260.UartData([0xE0, 1, 0x43]).IsEmpty);   // UART status
        Assert.True(Ft260.UartData([0xF3, 9, 1, 2]).IsEmpty);   // length past the report
        Assert.True(Ft260.UartData([0xF0]).IsEmpty);
    }
}
