using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Application.Devices;

/// <summary>Which device the CLI talks to: the real logger, or a simulated one.</summary>
public enum DeviceSource
{
    Hardware,
    /// <summary>Simulated temperature-only logger (the tested unit's registers).</summary>
    Mock,
    /// <summary>Simulated temperature + humidity logger (TERMIOPLUS), like the web app's demo.</summary>
    MockHumidity,
    /// <summary>
    /// Simulated XML-like logger: the device-level fake (<see cref="FakeLoggerDevice"/>), with its
    /// triggers, erase, low-battery flag and display MIN / MAX, like the web app's <c>?demo=xml</c>.
    /// </summary>
    MockXml,
}

/// <summary>
/// Opens an <see cref="ILoggerDevice"/> for the CLI. With a mock source it runs offline
/// against a seeded <see cref="MockTransport"/>; otherwise it uses the real HID device, of the
/// line its USB ID tells (<see cref="LoggerUsb"/>): the Modbus reader or the XML logger's FT260.
/// </summary>
public static class DeviceConnection
{
    /// <summary>
    /// Device type (reg 17) of the simulated humidity logger: any <c>0x02xx</c> means humidity, as
    /// in the vendor app. A stand-in, as in the web demo: the real TERMIOPLUS value is not known yet.
    /// </summary>
    public const ushort MockHumidityDeviceType = 0x0210;

    public static async Task<ILoggerDevice> OpenAsync(DeviceSource source, string productName, CancellationToken ct)
    {
        if (source == DeviceSource.MockXml)
        {
            var fake = CreateXmlMock(DateTime.Now);
            await fake.ConnectAsync(ct).ConfigureAwait(false);
            return fake;
        }
        if (source == DeviceSource.Hardware && LoggerUsb.Detect(productName) == LoggerLine.Xml)
            return await LoggerDeviceFactory.CreateXmlAsync(new Ft260Transport(), ct: ct).ConfigureAwait(false);
        IByteTransport transport = CreateTransport(source);
        return await LoggerDeviceFactory.CreateAsync(transport, productName, ct).ConfigureAwait(false);
    }

    /// <summary>The raw Modbus transport, unopened: a seeded mock or the real HID device (never an FT260).</summary>
    public static IByteTransport CreateTransport(DeviceSource source) => source switch
    {
        DeviceSource.Mock => CreateSeededMock(humidity: false),
        DeviceSource.MockHumidity => CreateSeededMock(humidity: true),
        DeviceSource.MockXml => throw new NotSupportedException(
            "The simulated XML-like logger has no link underneath: there is nothing to test or dump."),
        _ => new HidSharpTransport(),
    };

    /// <summary>
    /// The XML-like fake as the web demo seeds it: temperature only, two finished recordings (a day
    /// at 1 min two days before <paramref name="now"/>, an afternoon at 5 min the day after), the
    /// low-battery flag set, an upper-alarm arrow and display MIN / MAX; its clock at
    /// <paramref name="now"/>, not running on (each CLI call starts afresh).
    /// </summary>
    public static FakeLoggerDevice CreateXmlMock(DateTime now)
    {
        var fake = new FakeLoggerDevice(FakeShape.XmlLike);
        static (float, float?) Fridge(DateTime t)
        {
            double s = (t - DateTime.UnixEpoch).TotalSeconds;
            return ((float)Math.Round(4.5 + 1.2 * Math.Sin(s / 300) + 0.2 * Math.Sin(s / 40), 2), null);
        }
        var start1 = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0).AddDays(-2);
        fake.AddRecording(start1, TimeSpan.FromMinutes(1),
            Enumerable.Range(0, 1440).Select(i => Fridge(start1.AddMinutes(i))), RecordingEvent.Button, RecordingEvent.Button);
        var start2 = start1.AddDays(1).AddHours(6);
        fake.AddRecording(start2, TimeSpan.FromMinutes(5),
            Enumerable.Range(0, 48).Select(i => Fridge(start2.AddMinutes(5 * i))), RecordingEvent.Computer, RecordingEvent.Computer);
        fake.Measure = Fridge;
        fake.Alarms = new AlarmState(TempAboveMax: true, TempBelowMin: false, HumAboveMax: false, HumBelowMin: false);
        fake.BatteryLow = true;
        fake.DisplayValues = new MinMaxValues(2.31f, 11.08f, null, null);
        fake.SetNameAsync("MOCK XML").GetAwaiter().GetResult();
        fake.SetClockAsync(now).GetAwaiter().GetResult();
        return fake;
    }

    /// <summary>
    /// A mock preloaded from the real 29-register capture (see docs/protocol.md) plus a plausible
    /// config block 2, so offline commands return sensible values.
    /// </summary>
    public static MockTransport CreateSeededMock(bool humidity)
    {
        var mock = new MockTransport();
        // Config block 1 (regs 0..28) from the verified live dump.
        mock.Load(0,
            0x0602, 0x07EA, 0x0C04, 0x1008, 0x2400, 0x07E9, 0x081F, 0x0900,
            0x0000, 0x0000, 0x3C00, 0x0000, 0x28CB, 0x0000, 0x00BB, 0x0004,
            0x8A00, 0x0003, 0x1000, 0x0000, 0x0000, 0x0200, 0x0000, 0x0001,
            0x1E64, 0x0000, 0x3303, 0x2019, 0x0313);
        // Interval regs 9–10 hold seconds << 8: 60 s.
        // A readable name ("MOCK") in the name block.
        mock.Load(256, 0x4D4F, 0x434B);
        if (humidity)
        {
            // Humidity model: type 0x02xx, a live reading of 4.5 °C / 55.0 %RH, and thresholds
            // 0..10 °C and 30..70 %RH, as in the web demo.
            mock.Load(Reg.DeviceType, MockHumidityDeviceType);
            mock.Load(Reg.LiveTempHum, Codec.EncodeTempHumPair(4.5f, 55f));
            mock.Load(Reg.LowerThreshold, Codec.EncodeTempHumPair(0f, 30f));
            mock.Load(Reg.UpperThreshold, Codec.EncodeTempHumPair(10f, 70f));
        }
        // 40 stored samples drifting around 4 °C (and around 55 %RH), served by the reg-144 stream.
        for (int i = 0; i < 40; i++)
        {
            float temp = 4f + (i % 10 - 5) / 10f;
            if (humidity)
            {
                ushort[] w = Codec.EncodeTempHumPair(temp, 55f + (i % 8 - 4) / 2f);
                mock.LogRecords.Add((w[0], w[1]));
            }
            else
                mock.LogRecords.Add(((ushort)(Codec.EncodeTempHum((decimal)temp) << 1), 0));
        }
        mock.SyncWriteIndexToRecords();
        return mock;
    }
}
