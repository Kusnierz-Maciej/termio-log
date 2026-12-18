using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>Which logger the CLI opens, by what is connected and the --device given.</summary>
public class LoggerUsbTests
{
    [Theory]
    [InlineData(true, false, null, LoggerLine.Modbus)]
    [InlineData(false, true, null, LoggerLine.Xml)]
    [InlineData(false, false, null, null)]
    [InlineData(true, true, "Logger", LoggerLine.Modbus)]
    [InlineData(true, true, "FT260", LoggerLine.Xml)]
    // The one asked for is missing: its own open reports that; the other is not used instead.
    [InlineData(false, true, "Logger", null)]
    [InlineData(true, false, "FT260", LoggerLine.Xml)]
    public void The_logger_is_chosen_by_what_is_connected_and_asked_for(bool modbus, bool xml, string? asked, LoggerLine? expected) =>
        Assert.Equal(expected, LoggerUsb.Choose(modbus, xml, asked));

    [Fact]
    public void Both_connected_without_a_choice_is_refused_with_the_way_to_choose()
    {
        var e = Assert.Throws<InvalidOperationException>(() => LoggerUsb.Choose(true, true, null));
        Assert.Contains("--device FT260", e.Message);
    }
}
