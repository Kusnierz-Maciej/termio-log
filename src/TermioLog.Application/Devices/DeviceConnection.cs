using TermioLog.Hal.Devices;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Application.Devices;

/// <summary>
/// Opens an <see cref="ILoggerDevice"/> for the CLI and the TUI. With <c>mock</c> they run offline
/// against a seeded <see cref="MockTransport"/>; otherwise they use the real HID device.
/// </summary>
public static class DeviceConnection
{
    public static async Task<ILoggerDevice> OpenAsync(bool mock, string productName, CancellationToken ct)
    {
        IHidTransport transport = CreateTransport(mock);
        return await LoggerDeviceFactory.CreateAsync(transport, productName, ct).ConfigureAwait(false);
    }

    /// <summary>The raw transport, unopened: the seeded mock or the real HID device.</summary>
    public static IHidTransport CreateTransport(bool mock) => mock ? CreateSeededMock() : new HidSharpTransport();

    /// <summary>
    /// A mock preloaded from the real 29-register capture (see docs/protocol.md) plus a plausible
    /// config block 2, so offline commands return sensible values.
    /// </summary>
    private static MockTransport CreateSeededMock()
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
        // 40 stored samples drifting around 4 °C, served by the reg-144 stream.
        for (int i = 0; i < 40; i++)
            mock.LogRecords.Add(((ushort)(Codec.EncodeTempHum(4m + (i % 10 - 5) / 10m) << 1), 0));
        mock.SyncWriteIndexToRecords();
        return mock;
    }
}
