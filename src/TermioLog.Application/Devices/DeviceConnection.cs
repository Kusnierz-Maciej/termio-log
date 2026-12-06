using TermioLog.Hal.Devices;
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
}

/// <summary>
/// Opens an <see cref="ILoggerDevice"/> for the CLI. With a mock source it runs offline
/// against a seeded <see cref="MockTransport"/>; otherwise it uses the real HID device.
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
        IHidTransport transport = CreateTransport(source);
        return await LoggerDeviceFactory.CreateAsync(transport, productName, ct).ConfigureAwait(false);
    }

    /// <summary>The raw transport, unopened: a seeded mock or the real HID device.</summary>
    public static IHidTransport CreateTransport(DeviceSource source) => source switch
    {
        DeviceSource.Mock => CreateSeededMock(humidity: false),
        DeviceSource.MockHumidity => CreateSeededMock(humidity: true),
        _ => new HidSharpTransport(),
    };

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
