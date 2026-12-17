using System.Diagnostics;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Diagnostics;

/// <summary>Outcome of one request/reply round trip.</summary>
public enum ExchangeOutcome
{
    /// <summary>Complete reply with a valid CRC.</summary>
    Ok,
    /// <summary>Not a single byte came back.</summary>
    NoReply,
    /// <summary>Some bytes came back, but the reply was short, garbled or failed its CRC.</summary>
    Incomplete,
}

/// <summary>Results for one reply size (e.g. 1 register = 7 bytes, 29 registers = 63 bytes).</summary>
public sealed record LinkTestStep(int Registers, int ExpectedBytes, IReadOnlyList<LinkTestAttempt> Attempts)
{
    public int Ok => Attempts.Count(a => a.Outcome == ExchangeOutcome.Ok);
    public int NoReply => Attempts.Count(a => a.Outcome == ExchangeOutcome.NoReply);
    public int Incomplete => Attempts.Count(a => a.Outcome == ExchangeOutcome.Incomplete);
}

public readonly record struct LinkTestAttempt(ExchangeOutcome Outcome, int BytesReceived, TimeSpan Elapsed);

public enum LinkVerdict
{
    /// <summary>Every exchange succeeded.</summary>
    Ok,
    /// <summary>The device never answered.</summary>
    NoReply,
    /// <summary>
    /// Short replies work but long ones lose bytes — seen on Apple Silicon Macs with the logger
    /// plugged in directly or through a plain adapter (see docs/protocol.md, pitfalls).
    /// </summary>
    LosesBytes,
    /// <summary>Some exchanges failed without the byte-loss pattern.</summary>
    Unreliable,
}

public sealed record LinkTestResult(IReadOnlyList<LinkTestStep> Steps)
{
    public LinkVerdict Verdict
    {
        get
        {
            var all = Steps.SelectMany(s => s.Attempts).ToList();
            if (all.All(a => a.Outcome == ExchangeOutcome.Ok)) return LinkVerdict.Ok;
            if (all.All(a => a.Outcome == ExchangeOutcome.NoReply)) return LinkVerdict.NoReply;
            var longest = Steps.MaxBy(s => s.ExpectedBytes)!;
            bool longLosesBytes = longest.Attempts.Any(a => a.Outcome == ExchangeOutcome.Incomplete && a.BytesReceived > 0);
            return longLosesBytes ? LinkVerdict.LosesBytes : LinkVerdict.Unreliable;
        }
    }
}

/// <summary>
/// Read-only communication check. Sends register reads of different reply sizes with a single
/// attempt each (no retries, so problems are not hidden) and counts the bytes that come back.
/// Works below <see cref="Devices.LoggerDeviceFactory"/>, so it also runs when connecting fails.
/// </summary>
public static class LinkTest
{
    /// <summary>Reply sizes probed: 1 register (7 bytes) and the 29-register connect block (63 bytes).</summary>
    public static readonly int[] RegisterCounts = [1, 29];

    /// <summary>
    /// Run <paramref name="rounds"/> reads per reply size over an already open transport.
    /// The transport is not disposed.
    /// </summary>
    public static LinkTestResult Run(IByteTransport transport, int rounds = 10, ModbusOptions? options = null,
        CancellationToken ct = default)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(rounds, 1);
        var counting = new CountingTransport(transport);
        var modbus = new ModbusClient(counting, options ?? DefaultOptions);

        var steps = new List<LinkTestStep>();
        foreach (int registers in RegisterCounts)
        {
            var attempts = new List<LinkTestAttempt>(rounds);
            for (int i = 0; i < rounds; i++)
            {
                ct.ThrowIfCancellationRequested();
                var sw = Stopwatch.StartNew();
                ExchangeOutcome outcome;
                try
                {
                    modbus.ReadHoldingRegisters(0, (ushort)registers);
                    outcome = ExchangeOutcome.Ok;
                }
                catch (ModbusException)
                {
                    outcome = counting.BytesRead == 0 ? ExchangeOutcome.NoReply : ExchangeOutcome.Incomplete;
                }
                attempts.Add(new LinkTestAttempt(outcome, counting.BytesRead, sw.Elapsed));
            }
            steps.Add(new LinkTestStep(registers, 5 + 2 * registers, attempts));
        }
        return new LinkTestResult(steps);
    }

    /// <summary>
    /// No retries; a shorter end-of-reply gap than normal operation (bytes arrive ~1 ms apart),
    /// so a failing link is reported in seconds rather than tens of seconds.
    /// </summary>
    public static ModbusOptions DefaultOptions { get; } = new()
    {
        MaxRetries = 0,
        InterByteTimeout = TimeSpan.FromMilliseconds(300),
    };

    /// <summary>Counts bytes read since the last purge (the client purges before each request).</summary>
    private sealed class CountingTransport(IByteTransport inner) : IByteTransport
    {
        public int BytesRead { get; private set; }
        public bool IsOpen => inner.IsOpen;
        public void Open(string productName = "Logger") => inner.Open(productName);
        public void Close() => inner.Close();
        public void Write(ReadOnlySpan<byte> frame) => inner.Write(frame);
        public void Purge() { BytesRead = 0; inner.Purge(); }
        public void Dispose() { } // the caller owns the inner transport

        public int ReadByte(TimeSpan timeout)
        {
            int b = inner.ReadByte(timeout);
            if (b >= 0) BytesRead++;
            return b;
        }
    }
}
