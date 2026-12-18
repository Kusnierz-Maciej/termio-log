using TermioLog.Application.Devices;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;

namespace TermioLog.Hal.Tests;

/// <summary>The CLI's checks by profile and its trigger rules (<see cref="ProfileChecks"/>, <see cref="TriggerRules"/>).</summary>
public class ProfileChecksTests
{
    private static readonly DeviceProfile Modbus = ModbusProfile.For(0x0310, hasHumidity: false);
    private static readonly DeviceProfile Xml = FakeLoggerDevice.XmlLikeProfile(hasHumidity: false);

    [Fact]
    public void Name_is_checked_in_UTF8_bytes_against_the_profile()
    {
        ProfileChecks.CheckName(Modbus, new string('A', Modbus.NameMaxBytes));
        var e = Assert.Throws<ArgumentException>(() => ProfileChecks.CheckName(Modbus, new string('A', Modbus.NameMaxBytes + 1)));
        Assert.StartsWith($"The name is {Modbus.NameMaxBytes + 1} bytes; this logger keeps {Modbus.NameMaxBytes}", e.Message);
        // ł takes two bytes.
        Assert.Throws<ArgumentException>(() => ProfileChecks.CheckName(Xml, new string('ł', Xml.NameMaxBytes / 2 + 1)));
        ProfileChecks.CheckName(Xml, new string('ł', Xml.NameMaxBytes / 2));
    }

    [Fact]
    public void Interval_keeps_to_the_profile_in_whole_seconds()
    {
        ProfileChecks.CheckInterval(Xml, TimeSpan.FromDays(30));
        Assert.Throws<ArgumentException>(() => ProfileChecks.CheckInterval(Xml, TimeSpan.FromDays(31)));
        ProfileChecks.CheckInterval(Modbus, TimeSpan.FromDays(31));
        var step = Xml with { IntervalStep = TimeSpan.FromSeconds(15) };
        ProfileChecks.CheckInterval(step, TimeSpan.FromSeconds(45));
        Assert.Throws<ArgumentException>(() => ProfileChecks.CheckInterval(step, TimeSpan.FromSeconds(20)));
        Assert.Throws<ArgumentException>(() => ProfileChecks.CheckInterval(Modbus, TimeSpan.Zero));
        Assert.Throws<ArgumentException>(() => ProfileChecks.CheckInterval(Modbus, TimeSpan.FromSeconds(1.5)));
    }

    [Fact]
    public void Trigger_lists_parse_in_any_case_and_order()
    {
        Assert.Equal(StartTriggers.Button | StartTriggers.Clock | StartTriggers.PowerOn, TriggerRules.ParseStart("power-on, CLOCK,button"));
        Assert.Equal(StartTriggers.None, TriggerRules.ParseStart("none"));
        Assert.Equal(StopTriggers.Clock, TriggerRules.ParseStop("clock"));
        Assert.Throws<ArgumentException>(() => TriggerRules.ParseStop("power-on"));
        Assert.Throws<ArgumentException>(() => TriggerRules.ParseStart("2"));
    }

    private static readonly DateTime Now = new(2026, 12, 16, 15, 0, 0);
    private static readonly TriggerSetting ButtonOnly = new(StartTriggers.Button, StopTriggers.None, null, null);

    [Fact]
    public void A_clock_trigger_needs_a_future_time_and_a_stop_after_the_start()
    {
        var clock = ButtonOnly with { Start = StartTriggers.Clock };
        Assert.Throws<ArgumentException>(() => TriggerRules.Check(clock, ButtonOnly, Now));
        var past = clock with { StartTime = Now.AddHours(-1) };
        Assert.Equal("Choose a start time in the future.", Assert.Throws<ArgumentException>(() => TriggerRules.Check(past, ButtonOnly, Now)).Message);
        TriggerRules.Check(past, past, Now); // left as the logger has it: not checked again
        var both = clock with { Stop = StopTriggers.Clock, StartTime = Now.AddHours(3), StopTime = Now.AddHours(2) };
        Assert.Equal("Choose a stop time after the start time.", Assert.Throws<ArgumentException>(() => TriggerRules.Check(both, ButtonOnly, Now)).Message);
        TriggerRules.Check(both with { StopTime = Now.AddHours(4) }, ButtonOnly, Now);
    }

    [Fact]
    public void Start_and_stop_lines_name_the_triggers_as_the_web_app()
    {
        var s = new TriggerSetting(StartTriggers.Button | StartTriggers.Clock | StartTriggers.PowerOn, StopTriggers.Button | StopTriggers.Clock,
            new DateTime(2026, 12, 17, 8, 0, 0), new DateTime(2026, 12, 16, 12, 0, 0));
        Assert.Equal("Button, clock at 2026-12-17 08:00:00, power-on", TriggerRules.StartText(s, Now));
        Assert.Equal("Button, clock at 2026-12-16 12:00:00 (in the past)", TriggerRules.StopText(s, Now));
        var none = new TriggerSetting(StartTriggers.None, StopTriggers.None, null, null);
        Assert.Equal("From computer only", TriggerRules.StartText(none, Now));
        Assert.Equal("From computer only", TriggerRules.StopText(none, Now));
    }
}
