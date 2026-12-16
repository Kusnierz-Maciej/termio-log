using System.Globalization;
using System.Text.Json;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>
/// Shared protocol vectors (repo testdata/protocol-vectors.json), also read by the web app's
/// tests (web/test/vectors.test.ts): the C# and TypeScript implementations must agree on them.
/// </summary>
public class ProtocolVectorTests
{
    private static readonly JsonElement Vectors = JsonDocument.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "protocol-vectors.json"))).RootElement;

    private static IEnumerable<JsonElement> Items(string name) => Vectors.GetProperty(name).EnumerateArray();

    private static byte[] Bytes(string hex) =>
        hex.Split(' ').Select(h => byte.Parse(h, NumberStyles.HexNumber, CultureInfo.InvariantCulture)).ToArray();

    [Fact]
    public void Crc()
    {
        foreach (var v in Items("crc"))
            Assert.Equal(v.GetProperty("crc").GetInt32(), ModbusCrc16.Calc(Bytes(v.GetProperty("bytes").GetString()!)));
    }

    [Fact]
    public void Temperature_humidity_encoding()
    {
        foreach (var v in Items("tempHum"))
        {
            decimal value = v.GetProperty("value").GetDecimal();
            ushort raw = (ushort)v.GetProperty("raw").GetInt32();
            Assert.Equal(raw, Codec.EncodeTempHum(value));
            Assert.Equal((float)value, Codec.DecodeTempHum(raw), 0.001f);
        }
    }

    [Fact]
    public void Bcd_and_battery()
    {
        foreach (var v in Items("bcd"))
            Assert.Equal(v.GetProperty("value").GetInt32(), Codec.BcdToInt((ushort)v.GetProperty("bcd").GetInt32()));
        foreach (var v in Items("battery"))
            Assert.Equal(v.GetProperty("percent").GetInt32(), Codec.DecodeBatteryPercent((ushort)v.GetProperty("raw").GetInt32()));
    }

    [Fact]
    public void Calibration_correction()
    {
        foreach (var v in Items("correction"))
        {
            ushort raw = (ushort)v.GetProperty("raw").GetInt32();
            var value = v.GetProperty("value");
            if (value.ValueKind == JsonValueKind.Null)
            {
                Assert.Null(Codec.DecodeCorrection(raw));
                continue;
            }
            Assert.Equal(value.GetSingle(), Codec.DecodeCorrection(raw)!.Value, 0.001f);
            Assert.Equal(raw, Codec.EncodeCorrection(raw, value.GetSingle()));
        }
    }

    [Fact]
    public async Task Captured_poll_reply_decodes_to_the_expected_device_state()
    {
        var p = Vectors.GetProperty("pollExchange");
        byte[] request = Bytes(p.GetProperty("request").GetString()!);
        Assert.Equal(ModbusCrc16.Calc(request.AsSpan(0, 6)), (ushort)(request[6] | (request[7] << 8)));

        byte[] reply = Bytes(p.GetProperty("response").GetString()!);
        var mock = new MockTransport();
        for (int i = 0; i < 29; i++)
            mock[i] = (ushort)((reply[3 + i * 2] << 8) | reply[4 + i * 2]);

        await using var device = await LoggerDeviceFactory.CreateAsync(mock);
        var d = p.GetProperty("decoded");
        var live = await device.ReadLiveAsync();
        var config = await device.ReadLoggingConfigAsync();
        var thresholds = await device.ReadThresholdsAsync();
        DateTime Time(string name) => DateTime.Parse(d.GetProperty(name).GetString()!, CultureInfo.InvariantCulture);

        Assert.Equal(d.GetProperty("stateWord").GetInt32(), await ((LoggerDevice)device).ReadStateWordAsync());
        Assert.Equal(d.GetProperty("startMode").GetInt32(), (int)config.StartMode);
        Assert.Equal(d.GetProperty("memoryFullOverwrite").GetBoolean(), config.MemoryFull == MemoryFullPolicy.Overwrite);
        Assert.Equal(d.GetProperty("isLogging").GetBoolean(), config.IsLogging);
        Assert.Equal(d.GetProperty("wentAboveMax").GetBoolean(), live.Alarms.TempAboveMax);
        Assert.Equal(d.GetProperty("wentBelowMin").GetBoolean(), live.Alarms.TempBelowMin);
        Assert.Equal(Time("clock"), await device.ReadClockAsync());
        Assert.Equal(Time("scheduledStart"), config.ScheduledStart);
        Assert.Equal(d.GetProperty("intervalSeconds").GetInt32(), (int)config.Interval.TotalSeconds);
        Assert.Equal(d.GetProperty("storedSamples").GetInt32(), await device.ReadStoredSampleCountAsync());
        Assert.Equal(d.GetProperty("temperature").GetSingle(), live.Temperature, 0.001f);
        Assert.Equal(d.GetProperty("deviceType").GetInt32(), device.Info.DeviceType);
        Assert.Equal(d.GetProperty("tempMin").GetSingle(), thresholds.TempMin, 0.001f);
        Assert.Equal(d.GetProperty("tempMax").GetSingle(), thresholds.TempMax, 0.001f);
        Assert.Equal(d.GetProperty("firmwareVersion").GetInt32(), device.Info.FirmwareVersion);
        Assert.Equal(Battery.FromPercent(d.GetProperty("batteryPercent").GetInt32()), live.Battery);
        Assert.Equal(Time("productionDate"), device.Info.ProductionDate);
        Assert.Equal(d.GetProperty("isActivated").GetBoolean(), device.Info.IsActivated);
    }
}
