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
        await device.SetClockAsync(Start);
        await device.SetStartAsync(StartMode.Scheduled, Start);
        await device.SetIntervalAsync(Interval);
        Store(mock, count);
        return (device, mock);
    }

    /// <summary>The logger records <paramref name="count"/> samples: temperature i/10 °C.</summary>
    private static void Store(MockTransport mock, int count)
    {
        for (int i = 0; i < count; i++)
            mock.LogRecords.Add(((ushort)(Codec.EncodeTempHum(i / 10m) << 1), 0));
        mock.SyncWriteIndexToRecords();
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
    public async Task Every_sample_belongs_to_recording_1()
    {
        var (device, _) = await NewDevice(70);
        Assert.All(await DownloadAll(device), s => Assert.Equal(1, s.Recording));
    }

    [Fact]
    public async Task Lists_one_recording_timed_from_the_current_settings()
    {
        var (device, _) = await NewDevice(150);   // scheduled start
        var r = Assert.Single(await device.ListRecordingsAsync());
        Assert.Equal(new Recording(1, Start, Interval, Channels.Temperature,
            RecordingEvent.Clock, RecordingEvent.Unknown, 150, TimesReconstructed: true), r);
    }

    [Fact]
    public async Task A_running_recording_is_still_recording_and_started_by_its_mode()
    {
        var (device, mock) = await NewDevice(0);
        await device.StartLoggingNowAsync();   // from the computer
        mock.AdvanceTo(Start + Interval * 9);  // the logger records 10 samples
        var r = Assert.Single(await device.ListRecordingsAsync());
        Assert.Equal((RecordingEvent.Computer, RecordingEvent.StillRecording), (r.StartedBy, r.StoppedBy));
    }

    [Fact]
    public async Task Lists_no_recording_when_nothing_is_stored()
    {
        var (device, _) = await NewDevice(0);
        Assert.Empty(await device.ListRecordingsAsync());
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
