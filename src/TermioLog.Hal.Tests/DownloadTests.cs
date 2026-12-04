using TermioLog.Hal.Devices;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

public class DownloadTests
{
    private static readonly DateTime Start = new(2026, 11, 20, 8, 0, 0);
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    /// <summary>A mock with <paramref name="count"/> records whose temperature is i/10 °C.</summary>
    private static async Task<(LoggerDevice device, MockTransport mock)> NewDevice(int count)
    {
        var mock = new MockTransport();
        var device = new LoggerDevice(new ModbusClient(mock));
        await device.SetStartAsync(StartMode.Scheduled, Start);
        await device.SetIntervalAsync(Interval);
        for (int i = 0; i < count; i++)
            mock.LogRecords.Add(((ushort)(Codec.EncodeTempHum(i / 10m) << 1), 0));
        mock.SyncWriteIndexToRecords();
        return (device, mock);
    }

    private static async Task<List<Sample>> DownloadAll(LoggerDevice device)
    {
        var samples = new List<Sample>();
        await foreach (var s in device.DownloadAsync()) samples.Add(s);
        return samples;
    }

    private static void AssertContiguous(List<Sample> samples, int count)
    {
        Assert.Equal(count, samples.Count);
        for (int i = 0; i < count; i++)
        {
            Assert.Equal(i + 1, samples[i].Index);
            Assert.Equal(Start + Interval * i, samples[i].Timestamp);
            Assert.Equal(i / 10f, samples[i].Temperature, 3);
        }
    }

    [Fact]
    public async Task Downloads_every_sample_across_batches_in_order()
    {
        var (device, _) = await NewDevice(150); // 62 + 62 + 26
        AssertContiguous(await DownloadAll(device), 150);
    }

    [Fact]
    public async Task Lost_batch_reply_is_recovered_by_reseek_without_skipping()
    {
        // The device served batch 1 and advanced its pointer, but the reply never arrived.
        // A blind resend would continue at record 63; the download must re-seek to 1.
        var (device, mock) = await NewDevice(150);
        mock.DropNextStreamReplies = 1;
        AssertContiguous(await DownloadAll(device), 150);
    }

    [Fact]
    public async Task Gives_up_after_repeated_batch_failures()
    {
        var (device, mock) = await NewDevice(150);
        mock.DropNextStreamReplies = 100;
        await Assert.ThrowsAsync<ModbusException>(() => DownloadAll(device));
    }
}
