using TermioLog.Hal.Devices;
using TermioLog.Hal.Devices.Variants;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>
/// Calibration (regs 300/301) and threshold (regs 18–21) behaviour, pinned to the vendor app:
/// CParCorrectionTemp/Hum and CParTempHumBase / CParMin*/CParMax*.
/// </summary>
public class CalibrationThresholdTests
{
    // ---- calibration codec: (Lo − 128) / 10, high byte not part of the value ----

    [Theory]
    [InlineData((ushort)0x0080, 0.0f)]
    [InlineData((ushort)0x008F, 1.5f)]
    [InlineData((ushort)0x007F, -0.1f)]
    [InlineData((ushort)0x0000, -12.8f)]
    [InlineData((ushort)0xAB80, 0.0f)]    // high byte ignored
    public void Correction_decodes_low_byte_with_128_bias(ushort raw, float expected)
        => Assert.Equal(expected, Codec.DecodeCorrection(raw)!.Value, 3);

    [Theory]
    [InlineData((ushort)0xFFFF)]   // erased register, as read from the real unit (regs 300/301)
    [InlineData((ushort)0x12FF)]   // only the low byte decides
    public void Correction_low_byte_FF_means_not_set(ushort raw)
        => Assert.Null(Codec.DecodeCorrection(raw));

    [Fact]
    public void Correction_encode_keeps_high_byte()
        => Assert.Equal(0xAB8F, Codec.EncodeCorrection(0xAB00, 1.5f));

    [Theory]
    [InlineData(-0.7f, 0x79)]   // vendor's float truncation would give 0x78 (−0.8)
    [InlineData(0.3f, 0x83)]
    [InlineData(-10f, 0x1C)]
    [InlineData(10f, 0xE4)]
    public void Correction_encode_rounds_to_nearest_tenth(float value, int expectedLo)
        => Assert.Equal(expectedLo, Codec.EncodeCorrection(0, value) & 0xFF);

    [Theory]
    [InlineData(10.1f)]
    [InlineData(-10.1f)]
    [InlineData(float.NaN)]
    public void Correction_outside_vendor_range_is_rejected(float value)
        => Assert.Throws<ArgumentOutOfRangeException>(() => Codec.EncodeCorrection(0, value));

    // ---- calibration through the device ----

    [Fact]
    public async Task Calibration_save_changes_only_the_low_byte_of_reg_300()
    {
        var mock = new MockTransport();
        mock[Reg.TempCorrection] = 0xFFFF;
        var device = new LoggerDevice(new ModbusClient(mock));

        await device.SetCalibrationAsync(new Calibration(-0.5f, null));

        Assert.Equal(0xFF7B, mock[Reg.TempCorrection]);
        var read = await device.ReadCalibrationAsync();
        Assert.Equal(-0.5f, read.TempOffset!.Value, 3);
        Assert.Equal((ushort)0xFF7B, read.TempRaw);
    }

    [Fact]
    public async Task Null_offset_leaves_that_register_untouched()
    {
        var mock = new MockTransport();
        mock.Load(Reg.TempCorrection, 0xFFFF, 0xFFFF);
        var device = new LoggerDeviceTempHum(new ModbusClient(mock));

        await device.SetCalibrationAsync(new Calibration(null, 2f));

        Assert.Equal(0xFFFF, mock[Reg.TempCorrection]);
        Assert.Null((await device.ReadCalibrationAsync()).TempOffset);   // still "not set"
        Assert.Equal(0xFF94, mock[Reg.HumCorrection]);
    }

    [Fact]
    public async Task Unset_restores_low_byte_FF_and_keeps_high_byte()
    {
        var mock = new MockTransport();
        mock.Load(Reg.TempCorrection, 0xAB7B, 0xCD90);
        var device = new LoggerDeviceTempHum(new ModbusClient(mock));

        await device.UnsetCalibrationAsync();

        Assert.Equal(0xABFF, mock[Reg.TempCorrection]);
        Assert.Equal(0xCDFF, mock[Reg.HumCorrection]);
        var read = await device.ReadCalibrationAsync();
        Assert.Null(read.TempOffset);
        Assert.Null(read.HumOffset);
    }

    [Fact]
    public async Task Save_then_unset_returns_the_real_units_registers_to_0xFFFF()
    {
        var mock = new MockTransport();
        mock.Load(Reg.TempCorrection, 0xFFFF, 0xFFFF);   // as read from the real unit
        var device = new LoggerDevice(new ModbusClient(mock));

        await device.SetCalibrationAsync(new Calibration(-0.5f, null));
        await device.UnsetCalibrationAsync();

        Assert.Equal(0xFFFF, mock[Reg.TempCorrection]);
        Assert.Equal(0xFFFF, mock[Reg.HumCorrection]);   // temp-only: never touched
    }

    [Fact]
    public async Task Temp_only_unit_never_writes_humidity_correction()
    {
        var mock = new MockTransport();
        mock[Reg.HumCorrection] = 0xFFFF;
        var device = new LoggerDevice(new ModbusClient(mock));

        await device.SetCalibrationAsync(new Calibration(1f, 2f));

        Assert.Equal(0xFFFF, mock[Reg.HumCorrection]);
        Assert.Null((await device.ReadCalibrationAsync()).HumOffset);
    }

    [Fact]
    public async Task Humidity_unit_saves_both_corrections()
    {
        var mock = new MockTransport();
        var device = new LoggerDeviceTempHum(new ModbusClient(mock));

        await device.SetCalibrationAsync(new Calibration(1f, -2f));

        var read = await device.ReadCalibrationAsync();
        Assert.Equal(1f, read.TempOffset!.Value, 3);
        Assert.Equal(-2f, read.HumOffset!.Value, 3);
    }

    // ---- thresholds ----

    [Fact]
    public async Task Thresholds_roundtrip_on_humidity_unit()
    {
        var device = new LoggerDeviceTempHum(new ModbusClient(new MockTransport()));
        var t = new Thresholds(-5.5f, 30f, 20f, 80.5f);

        await device.SetThresholdsAsync(t);

        Assert.Equal(t, await device.ReadThresholdsAsync());
    }

    [Fact]
    public async Task Temp_only_unit_keeps_the_stored_humidity_bits()
    {
        var mock = new MockTransport();
        // Pre-existing words with humidity 45.0 packed in (as the vendor app would have written).
        var (lo0, hi0) = (Pack(2f, 45f), Pack(8f, 45f));
        mock.Load(Reg.LowerThreshold, lo0[0], lo0[1]);
        mock.Load(Reg.UpperThreshold, hi0[0], hi0[1]);
        var device = new LoggerDevice(new ModbusClient(mock));

        await device.SetThresholdsAsync(new Thresholds(-1f, 6f, null, null));

        var expectedLower = Pack(-1f, 45f);
        var expectedUpper = Pack(6f, 45f);
        Assert.Equal(expectedLower[1], mock[Reg.LowerThreshold + 1]);
        Assert.Equal(expectedUpper[1], mock[Reg.UpperThreshold + 1]);
        Assert.Equal(new Thresholds(-1f, 6f, null, null), await device.ReadThresholdsAsync());
    }

    [Fact]
    public async Task Thresholds_cannot_be_changed_while_logging()
    {
        var mock = new MockTransport();
        mock[Reg.State] = 0x0004;   // logging bit set
        var device = new LoggerDevice(new ModbusClient(mock));

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => device.SetThresholdsAsync(new Thresholds(0f, 10f, null, null)));
        Assert.Equal(0, mock[Reg.LowerThreshold]);
    }

    [Theory]
    [InlineData(10f, 5f)]       // min above max
    [InlineData(-100.1f, 5f)]   // below the widest model range
    [InlineData(0f, 300.1f)]    // above the widest model range
    public async Task Invalid_temperature_thresholds_are_rejected(float min, float max)
    {
        var device = new LoggerDevice(new ModbusClient(new MockTransport()));
        await Assert.ThrowsAnyAsync<ArgumentException>(
            () => device.SetThresholdsAsync(new Thresholds(min, max, null, null)));
    }

    [Fact]
    public async Task Thresholds_at_the_widest_model_range_round_trip()
    {
        // TERMIO 1 / 2 measure −100 … 300 °C (docs/devices.md), beyond the vendor app's −99 … 200.
        var device = new LoggerDevice(new ModbusClient(new MockTransport()));
        await device.SetThresholdsAsync(new Thresholds(ThresholdLimits.TempMin, ThresholdLimits.TempMax, null, null));
        Assert.Equal(new Thresholds(-100f, 300f, null, null), await device.ReadThresholdsAsync());
    }

    // ---- latched alarm flags (reg 0 high byte), mapping verified on hardware ----

    [Theory]
    [InlineData((ushort)0x0602, true, true)]    // as found: display showed ↑ and ↓
    [InlineData((ushort)0x0405, true, false)]   // recording, max 20 °C at 24 °C room: ↑ only
    [InlineData((ushort)0x0205, false, true)]   // recording, min 30 °C at 24 °C room: ↓ only
    [InlineData((ushort)0x0005, false, false)]  // fresh recording inside thresholds
    public async Task Alarm_arrows_decode_from_reg0_high_byte(ushort reg0, bool above, bool below)
    {
        var mock = new MockTransport();
        mock[Reg.State] = reg0;
        var live = await new LoggerDevice(new ModbusClient(mock)).ReadLiveAsync();
        Assert.Equal(above, live.Alarms.TempAboveMax);
        Assert.Equal(below, live.Alarms.TempBelowMin);
    }

    [Theory]
    [InlineData((ushort)0x1000, true, false, false)]   // TERMIOPLUS, humidity max 40 % at 52 %: humidity ↑ (bit 12), 2026-12-09
    [InlineData((ushort)0x0805, false, true, false)]   // humidity min 70 % at 50 %, recording: humidity ↓ (bit 11)
    [InlineData((ushort)0x0600, false, false, true)]   // temperature arrows only
    [InlineData((ushort)0x0000, false, false, false)]
    public async Task Humidity_has_its_own_alarm_arrows(ushort reg0, bool humAbove, bool humBelow, bool tempOnly)
    {
        var mock = new MockTransport();
        mock[Reg.State] = reg0;
        var live = await new LoggerDevice(new ModbusClient(mock)).ReadLiveAsync();
        Assert.Equal(humAbove, live.Alarms.HumAboveMax);
        Assert.Equal(humBelow, live.Alarms.HumBelowMin);
        Assert.Equal(tempOnly, live.Alarms.TempAboveMax && live.Alarms.TempBelowMin);
        Assert.Equal(reg0 != 0, live.Alarms.Any);
    }

    [Theory]
    [InlineData((ushort)0x0600, false)]   // button mode, alarm arrows latched, not recording
    [InlineData((ushort)0x0405, true)]    // recording (bit 2), alarm arrows don't matter
    [InlineData((ushort)0x0005, true)]
    public async Task Live_reading_tells_whether_recording(ushort reg0, bool logging)
    {
        var mock = new MockTransport();
        mock[Reg.State] = reg0;
        var device = new LoggerDevice(new ModbusClient(mock));
        Assert.Equal(logging, (await device.ReadLiveAsync()).IsLogging);
        Assert.Equal(logging, (await device.ReadLoggingConfigAsync()).IsLogging);
    }

    [Fact]
    public async Task Modbus_keeps_the_raw_state_word_for_diagnostics()
    {
        var mock = new MockTransport();
        mock[Reg.State] = 0x1A0D;
        var device = new LoggerDevice(new ModbusClient(mock));
        Assert.Equal((ushort)0x1A0D, await device.ReadStateWordAsync());
        Assert.Equal(new AlarmState(TempAboveMax: false, TempBelowMin: true, HumAboveMax: true, HumBelowMin: true),
            (await device.ReadLiveAsync()).Alarms);
    }

    [Fact]
    public async Task Modbus_battery_is_a_percentage()
    {
        var mock = new MockTransport();
        mock[Reg.BatteryStatus] = 0x4B00;
        var battery = (await new LoggerDevice(new ModbusClient(mock)).ReadLiveAsync()).Battery;
        Assert.Equal(BatteryKind.Percent, battery.Kind);
        Assert.Equal(75, battery.Percent);
        Assert.Null(battery.Low);
    }

    [Fact]
    public async Task Alarm_reset_clears_only_the_high_byte_of_reg0()
    {
        var mock = new MockTransport();
        mock[Reg.State] = 0x0602;   // as on the real unit: scheduled mode, ↑ and ↓ latched
        var device = new LoggerDevice(new ModbusClient(mock));

        await device.ResetAlarmsAsync();

        Assert.Equal(0x0002, mock[Reg.State]);   // matches the hardware result
    }

    [Fact]
    public async Task Alarm_reset_is_refused_while_recording()
    {
        var mock = new MockTransport();
        mock[Reg.State] = 0x0605;
        var device = new LoggerDevice(new ModbusClient(mock));

        await Assert.ThrowsAsync<InvalidOperationException>(() => device.ResetAlarmsAsync());
        Assert.Equal(0x0605, mock[Reg.State]);
    }

    private static ushort[] Pack(float temp, float hum)
    {
        uint packed = (uint)(Codec.EncodeTempHum((decimal)temp) << 17) | ((Codec.EncodeTempHum((decimal)hum) & 0x1FFFu) << 4);
        return [packed.HiWord(), packed.LoWord()];
    }
}
