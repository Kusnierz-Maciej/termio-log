using TermioLog.Hal.Diagnostics;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

public class LinkTestTests
{
    [Fact]
    public void Healthy_link_passes_every_read()
    {
        var mock = new MockTransport();
        mock.Open();

        var result = LinkTest.Run(mock, rounds: 3);

        Assert.Equal(LinkVerdict.Ok, result.Verdict);
        Assert.All(result.Steps, s => Assert.Equal(3, s.Ok));
        Assert.Equal([7, 63], result.Steps.Select(s => s.ExpectedBytes));
    }

    [Fact]
    public void Silent_device_is_reported_as_no_reply()
    {
        var mock = new MockTransport { DropNextFrames = int.MaxValue };
        mock.Open();

        var result = LinkTest.Run(mock, rounds: 2);

        Assert.Equal(LinkVerdict.NoReply, result.Verdict);
        Assert.All(result.Steps, s => Assert.Equal(2, s.NoReply));
    }

    [Fact]
    public void Long_replies_losing_bytes_are_reported_as_byte_loss()
    {
        // As on a direct Apple Silicon port: short replies survive, long ones lose every third byte.
        using var lossy = new LossyTransport(new MockTransport(), dropEvery: 3, fromByte: 10);
        lossy.Open();

        var result = LinkTest.Run(lossy, rounds: 2);

        Assert.Equal(LinkVerdict.LosesBytes, result.Verdict);
        var shortStep = result.Steps.Single(s => s.Registers == 1);
        var longStep = result.Steps.Single(s => s.Registers == 29);
        Assert.Equal(2, shortStep.Ok);
        Assert.Equal(2, longStep.Incomplete);
        Assert.All(longStep.Attempts, a => Assert.InRange(a.BytesReceived, 1, 62));
    }

    [Fact]
    public void Retries_are_not_used_so_a_single_drop_is_visible()
    {
        var mock = new MockTransport { DropNextFrames = 1 };
        mock.Open();

        var result = LinkTest.Run(mock, rounds: 2);

        Assert.Equal(LinkVerdict.Unreliable, result.Verdict);
        Assert.Equal(1, result.Steps[0].NoReply);
    }

    /// <summary>Drops every Nth reply byte once a reply is longer than <c>fromByte</c>.</summary>
    private sealed class LossyTransport(IByteTransport inner, int dropEvery, int fromByte) : IByteTransport
    {
        private int _index;
        public bool IsOpen => inner.IsOpen;
        public void Open(string productName = "Logger") => inner.Open(productName);
        public void Close() => inner.Close();
        public void Write(ReadOnlySpan<byte> frame) { _index = 0; inner.Write(frame); }
        public void Purge() => inner.Purge();
        public void Dispose() => inner.Dispose();

        public int ReadByte(TimeSpan timeout)
        {
            while (true)
            {
                int b = inner.ReadByte(timeout);
                if (b < 0) return b;
                _index++;
                if (_index > fromByte && _index % dropEvery == 0) continue; // lost on the wire
                return b;
            }
        }
    }
}
