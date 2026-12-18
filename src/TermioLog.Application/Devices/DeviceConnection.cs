using TermioLog.Hal.Devices;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;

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
    /// Simulated XML logger: the real <see cref="XmlLoggerDevice"/> over the XML mock
    /// (<see cref="XmlMockTransport"/>, live, on the synthetic files), like the web app's <c>?demo=xml</c>.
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

    public static async Task<ILoggerDevice> OpenAsync(DeviceSource source, string? productName, CancellationToken ct)
    {
        if (source == DeviceSource.MockXml)
            return await LoggerDeviceFactory.CreateXmlAsync(CreateXmlMock(DateTime.Now), ct: ct).ConfigureAwait(false);
        if (source == DeviceSource.Hardware && LoggerUsb.Detect(productName) == LoggerLine.Xml)
            return await LoggerDeviceFactory.CreateXmlAsync(new Ft260Transport(), ct: ct).ConfigureAwait(false);
        IByteTransport transport = CreateTransport(source);
        return await LoggerDeviceFactory.CreateAsync(transport, productName ?? LoggerUsb.ModbusProductName, ct).ConfigureAwait(false);
    }

    /// <summary>The raw transport, unopened: a seeded mock (Modbus or, for MockXml, XML) or the real Modbus HID device (never an FT260).</summary>
    public static IByteTransport CreateTransport(DeviceSource source) => source switch
    {
        DeviceSource.Mock => CreateSeededMock(humidity: false),
        DeviceSource.MockHumidity => CreateSeededMock(humidity: true),
        DeviceSource.MockXml => CreateXmlMock(DateTime.Now),
        _ => new HidSharpTransport(),
    };

    /// <summary>
    /// The XML mock as the web demo seeds it (live, on the synthetic files): temperature only, two
    /// finished recordings (a day at 1 min two days before <paramref name="now"/>, an afternoon at
    /// 5 min the day after), the low-battery flag set; its clock at <paramref name="now"/>, not
    /// running on (each CLI call starts afresh). The real <see cref="XmlLoggerDevice"/> runs over it.
    /// </summary>
    public static XmlMockTransport CreateXmlMock(DateTime now)
    {
        var mock = XmlMockTransport.WithSamples(live: true);
        static (double, double?) Fridge(DateTime t)
        {
            double s = (t - DateTime.UnixEpoch).TotalSeconds;
            return (Math.Round(4.5 + 1.2 * Math.Sin(s / 300) + 0.2 * Math.Sin(s / 40), 2), null);
        }
        static XmlRecording Recording(int number, DateTime start, TimeSpan interval, int count, string startEvent, string stopEvent)
            => new(number, Channels.Temperature, start, interval, startEvent, stopEvent,
                Enumerable.Range(0, count).Select(i => (int)Math.Round(Fridge(start + interval * i).Item1 * 1000)).ToList());
        var start1 = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0).AddDays(-2);
        var start2 = start1.AddDays(1).AddHours(6);
        mock.Recordings = [Recording(1, start1, TimeSpan.FromMinutes(1), 1440, "BTN", "BTN"), Recording(2, start2, TimeSpan.FromMinutes(5), 48, "PC", "PC")];
        mock.Files['f'] = DataFile.Xml(mock.Recordings);
        mock.Capacity = 32000;
        mock.Measure = Fridge;
        mock.SetValues([("config/device/name", "MOCK XML"), ("status/device/alarm/lobatt_detected", true)]);
        mock.AdvanceTo(now);
        return mock;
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
