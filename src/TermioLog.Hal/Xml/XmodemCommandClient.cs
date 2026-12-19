using System.Text;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Xml;

/// <summary>
/// The XML line's protocol over an <see cref="IByteTransport"/> (docs/xml-protocol.md §§ 2–3): the
/// host sends one command letter, the logger answers <c>O</c> (accepted), <c>E</c> (error) or
/// <c>P</c> (still working, repeated until <c>O</c> or <c>E</c>). What follows depends on the
/// command: the logger sends a file with XMODEM-CRC (<c>c a d f</c>), receives one (<c>s</c>), waits
/// for the host's ACK (<c>A B</c>), sends plain text (<c>X x</c>), or nothing more (<c>R S</c>).
/// <para>Commands that erase, enter service mode, write test files or talk to the bootloader
/// (<see cref="Forbidden"/>) are refused here, before anything is sent: no code above this client
/// can send them by mistake. Not thread-safe; serialize access. Checked on a TERMIOPLUS, firmware
/// 1.4.2 (2026-12-18); timeouts and retries follow LogSoft and the vendor's 2012 document.</para>
/// </summary>
public sealed class XmodemCommandClient(IByteTransport transport, XmodemOptions? options = null)
{
    public const byte Soh = 0x01, Eot = 0x04, Ack = 0x06, Nak = 0x15, Can = 0x18, CrcStart = (byte)'C';
    public const int BlockData = 128;
    private const int BlockLength = 3 + BlockData + 2; // SOH, number, 255 − number, data, CRC

    /// <summary>
    /// Never sent by the general commands: <c>D</c> and <c>e</c> erase (only <see cref="Erase"/> sends
    /// them), <c>v</c> enters service mode, <c>F</c> writes a debug test file, <c>U</c> <c>?</c>
    /// <c>r</c> belong to the bootloader (where <c>d</c> loads firmware).
    /// </summary>
    public static readonly IReadOnlySet<char> Forbidden = new HashSet<char> { 'D', 'e', 'v', 'F', 'U', '?', 'r' };

    /// <summary>Commands after which the logger sends a file with XMODEM.</summary>
    public static readonly IReadOnlySet<char> FileCommands = new HashSet<char> { 'c', 'a', 'd', 'f' };

    private readonly XmodemOptions _opt = options ?? new XmodemOptions();

    /// <summary>
    /// <c>c</c> configuration, <c>a</c> the whole info tree, <c>d</c> its changing values,
    /// <c>f</c> the recorded data: the file's data bytes, every block's 128 bytes in order (the
    /// last one padded). <see cref="PayloadText"/> turns them into the XML text.
    /// <paramref name="progress"/> gets the number of blocks received so far.
    /// </summary>
    public byte[] ReadFile(char command, IProgress<int>? progress = null, CancellationToken ct = default)
    {
        if (!FileCommands.Contains(command))
            throw new ArgumentException($"'{command}' does not send a file.", nameof(command));
        for (int attempt = 0; ; attempt++)
        {
            ReadCommand(command, ct);
            try
            {
                return Receive(progress, ct);
            }
            catch (XmlTransferCancelledException) when (attempt < _opt.TransferRetries)
            {
                // Now and then the logger gives a transfer up over its own timing (ERR_TIME): read it again.
            }
        }
    }

    /// <summary>
    /// <c>s</c>: send a change to the info tree (only the changed values with their ancestor nodes,
    /// xml-protocol.md § 4). The payload goes in 128-byte blocks, the last padded with 0x00.
    /// </summary>
    public void SendTreeChange(string xml, CancellationToken ct = default) => SendFile('s', Encoding.UTF8.GetBytes(xml), ct);

    /// <summary>
    /// Send a file after its command. When the logger cancels, <c>X</c> says why: a transfer error
    /// (module <c>xmodem</c>) is sent again, anything else (<c>dt ERR_WRONGVARVALUE</c>,
    /// <c>xml ERR_VARLOCKED</c>…) is the logger refusing the content, and goes into the message.
    /// </summary>
    private void SendFile(char command, byte[] payload, CancellationToken ct, bool erasing = false)
    {
        for (int attempt = 0; ; attempt++)
        {
            Command(command, ct, erasing);
            try
            {
                Send(payload, ct);
                return;
            }
            catch (XmlTransferCancelledException e)
            {
                var errors = ReadErrors(ct);
                bool transfer = errors.Count > 0 && errors.All(x => x.Module == "xmodem");
                if (transfer && attempt < _opt.TransferRetries) continue;
                string reason = errors.Count == 0 ? "" : $" Reason: {string.Join(", ", errors.Select(x => $"{x.Module} {x.Value}"))}.";
                throw new XmlProtocolException(e.Message + reason, e);
            }
        }
    }

    /// <summary>The logger's errors (<c>X</c>); none when it does not answer or its answer cannot be read.</summary>
    private IReadOnlyList<XmlModuleError> ReadErrors(CancellationToken ct)
    {
        try
        {
            return ErrorsFile.Parse(ReadText('X', ct));
        }
        catch (Exception e) when (e is XmlProtocolException or XmlFileException)
        {
            return [];
        }
    }

    /// <summary><c>R</c> start recording, <c>S</c> stop: nothing follows the <c>O</c>.</summary>
    public void Run(char command, CancellationToken ct = default)
    {
        if (command is not ('R' or 'S'))
            throw new ArgumentException($"'{command}' is not a plain command (R or S).", nameof(command));
        Command(command, ct);
    }

    /// <summary><c>A</c> clear alarms, <c>B</c> clear the low-battery flag: the host confirms with ACK.</summary>
    public void RunConfirmed(char command, CancellationToken ct = default)
    {
        if (command is not ('A' or 'B'))
            throw new ArgumentException($"'{command}' is not a confirmed command (A or B).", nameof(command));
        Command(command, ct);
        transport.Write([Ack]);
    }

    /// <summary>
    /// Erase every recording, as LogSoft does (its "Kasuj"): firmware below 1.42 gets <c>D</c>,
    /// confirmed with ACK; 1.42 and up gets <c>e</c> with the payload <c>DELETE</c>, sent like
    /// <c>s</c>. The only way <c>D</c> or <c>e</c> leave this client.
    /// </summary>
    public void Erase(bool beforeFirmware142, CancellationToken ct = default)
    {
        if (beforeFirmware142)
        {
            Command('D', ct, erasing: true);
            transport.Write([Ack]);
        }
        else
        {
            SendFile('e', Encoding.ASCII.GetBytes("DELETE"), ct, erasing: true);
        }
    }

    /// <summary>
    /// <c>X</c> errors, <c>x</c> status report: plain text read until silence. The text comes at once,
    /// without an <c>O</c> (firmware 1.4.2; an <c>O</c> before it is taken too, as the vendor documents).
    /// </summary>
    public string ReadText(char command, CancellationToken ct = default) =>
        Encoding.UTF8.GetString(ReadTextBytes(command, ct));

    /// <summary>As <see cref="ReadText"/>, the bytes as they came (for dumps).</summary>
    public byte[] ReadTextBytes(char command, CancellationToken ct = default)
    {
        if (command is not ('X' or 'x'))
            throw new ArgumentException($"'{command}' does not answer with text (X or x).", nameof(command));
        var bytes = new List<byte>();
        if (Command(command, ct, textReply: true)) bytes.Add((byte)'<');
        int b = transport.ReadByte(bytes.Count > 0 ? _opt.TextSilence : _opt.ReplyTimeout);
        while (b >= 0)
        {
            ct.ThrowIfCancellationRequested();
            bytes.Add((byte)b);
            b = transport.ReadByte(_opt.TextSilence);
        }
        return [.. bytes];
    }

    /// <summary>
    /// The XML text of a file's data bytes, as LogSoft reads it (<c>cBlock.GetData</c>): every byte
    /// below 0x20 dropped (the padding and line breaks), the rest UTF-8.
    /// </summary>
    public static string PayloadText(ReadOnlySpan<byte> data)
    {
        var kept = new List<byte>(data.Length);
        foreach (byte b in data)
            if (b >= 0x20) kept.Add(b);
        return Encoding.UTF8.GetString([.. kept]);
    }

    // ---- command layer ----------------------------------------------------------------------

    /// <summary>
    /// The command of a read. Now and then the logger refuses one (<c>E</c>) and takes it a moment
    /// later: ask again, up to <see cref="XmodemOptions.RefusedRetries"/> times. Only for reads:
    /// a refused write or erase is never repeated.
    /// </summary>
    private void ReadCommand(char command, CancellationToken ct)
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                Command(command, ct);
                return;
            }
            catch (XmlCommandRefusedException) when (attempt < _opt.RefusedRetries)
            {
                if (ct.WaitHandle.WaitOne(_opt.RefusedRetryDelay)) ct.ThrowIfCancellationRequested();
            }
        }
    }

    /// <summary>
    /// Send the letter and wait for <c>O</c>. <c>P</c> keeps waiting (up to
    /// <see cref="XmodemOptions.BusyTimeout"/>); no reply sends the letter again (up to
    /// <see cref="XmodemOptions.CommandRetries"/> times, as LogSoft); <c>E</c> is a refusal.
    /// True when, with <paramref name="textReply"/>, the text itself began (its <c>&lt;</c> is taken).
    /// </summary>
    private bool Command(char command, CancellationToken ct, bool erasing = false, bool textReply = false)
    {
        if (Forbidden.Contains(command) && !(erasing && command is 'D' or 'e'))
            throw new XmlProtocolException($"'{command}' is never sent: it erases, enters service mode or talks to the bootloader.");
        if (command > 0x7F)
            throw new ArgumentException("A command is one ASCII letter.", nameof(command));

        for (int attempt = 0; attempt <= _opt.CommandRetries; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            transport.Purge();
            transport.Write([(byte)command]);
            var busySince = DateTime.UtcNow;
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                int b = transport.ReadByte(_opt.ReplyTimeout);
                if (b < 0) break; // no reply: send the letter again
                if (b == 'O') return false;
                if (b == '<' && textReply) return true;
                if (b == 'E') throw new XmlCommandRefusedException($"The logger refused '{command}' (E).");
                if (b == 'P')
                {
                    if (DateTime.UtcNow - busySince > _opt.BusyTimeout)
                        throw new XmlProtocolException($"The logger stayed busy (P) on '{command}' for over {_opt.BusyTimeout.TotalSeconds:0} s.");
                    continue;
                }
                // Any other byte: noise or the tail of an earlier reply; keep reading.
            }
        }
        throw new XmlProtocolException($"No reply to '{command}' after {_opt.CommandRetries + 1} attempt(s).");
    }

    // ---- XMODEM-CRC receive -----------------------------------------------------------------

    private byte[] Receive(IProgress<int>? progress, CancellationToken ct)
    {
        var data = new List<byte>();
        byte expected = 1;
        int blocks = 0;
        int failures = 0;
        bool started = false;
        byte reply = CrcStart; // the device starts on 'C' (CRC mode only, it does not answer NAK)
        var block = new byte[BlockLength];

        while (true)
        {
            if (ct.IsCancellationRequested)
            {
                transport.Write([Can, Can]);
                ct.ThrowIfCancellationRequested();
            }
            transport.Write([reply]);
            int first = transport.ReadByte(started ? _opt.BlockTimeout : _opt.FirstBlockTimeout);
            if (first == Eot)
            {
                transport.Write([Ack]);
                return [.. data];
            }
            if (first == Can)
                throw new XmlTransferCancelledException("The logger cancelled the transfer (CAN).");

            string? problem = first < 0 ? "no block" : first != Soh ? $"unexpected byte 0x{first:X2}" : ReadBlockRest(block);
            if (problem is null)
            {
                byte number = block[1];
                if (number == expected)
                {
                    data.AddRange(block.AsSpan(3, BlockData).ToArray());
                    expected++;
                    progress?.Report(++blocks);
                    started = true;
                    failures = 0;
                    reply = Ack;
                    continue;
                }
                if (number == (byte)(expected - 1) && started)
                {
                    // Our ACK was lost and the logger sent the last block again: ACK it, keep one copy.
                    failures = 0;
                    reply = Ack;
                    continue;
                }
                problem = $"block {number} where {expected} was due";
            }

            if (++failures > (started ? _opt.BlockRetries : _opt.StartRetries))
            {
                transport.Write([Can, Can]);
                throw new XmlProtocolException($"XMODEM receive failed at block {expected}: {problem}.");
            }
            transport.Purge();
            reply = started ? Nak : CrcStart;
        }
    }

    /// <summary>The 132 bytes after SOH; null when the block is whole and its CRC right, else what is wrong.</summary>
    private string? ReadBlockRest(byte[] block)
    {
        block[0] = Soh;
        for (int i = 1; i < BlockLength; i++)
        {
            int b = transport.ReadByte(_opt.InterByteTimeout);
            if (b < 0) return $"block cut short after {i} bytes";
            block[i] = (byte)b;
        }
        if ((byte)(block[1] + block[2]) != 0xFF) return "block number and its complement differ";
        ushort crc = XmodemCrc16.Calc(block.AsSpan(3, BlockData));
        if (block[BlockLength - 2] != crc >> 8 || block[BlockLength - 1] != (crc & 0xFF)) return "CRC mismatch";
        return null;
    }

    // ---- XMODEM-CRC send --------------------------------------------------------------------

    private void Send(byte[] payload, CancellationToken ct)
    {
        // Wait for the logger's 'C' (it repeats it every 50 ms for about 4 s).
        var until = DateTime.UtcNow + _opt.SendStartTimeout;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            int b = transport.ReadByte(_opt.ReplyTimeout);
            if (b == CrcStart) break;
            if (b == Can) throw new XmlTransferCancelledException("The logger cancelled the transfer (CAN).");
            if (DateTime.UtcNow > until) throw new XmlProtocolException("The logger did not ask for the file ('C').");
        }

        int count = Math.Max(1, (payload.Length + BlockData - 1) / BlockData);
        for (int n = 0; n < count; n++)
        {
            var block = Block((byte)(n + 1), payload.AsSpan(n * BlockData, Math.Min(BlockData, payload.Length - n * BlockData)));
            SendUntilAck(block, $"block {n + 1}", ct);
        }
        SendUntilAck([Eot], "end of file", ct);
    }

    /// <summary>A whole block: SOH, number, its complement, 128 data bytes (padded with 0x00), CRC high, low.</summary>
    public static byte[] Block(byte number, ReadOnlySpan<byte> data)
    {
        if (data.Length > BlockData) throw new ArgumentException("At most 128 data bytes.", nameof(data));
        var block = new byte[BlockLength];
        block[0] = Soh;
        block[1] = number;
        block[2] = (byte)(0xFF - number);
        data.CopyTo(block.AsSpan(3));
        ushort crc = XmodemCrc16.Calc(block.AsSpan(3, BlockData));
        block[BlockLength - 2] = (byte)(crc >> 8);
        block[BlockLength - 1] = (byte)(crc & 0xFF);
        return block;
    }

    private void SendUntilAck(byte[] bytes, string what, CancellationToken ct)
    {
        for (int attempt = 0; attempt <= _opt.BlockRetries; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            // One write for the whole block: the logger allows only 20 ms between bytes.
            transport.Write(bytes);
            while (true)
            {
                int b = transport.ReadByte(_opt.SendAckTimeout);
                if (b == Ack) return;
                if (b == Can) throw new XmlTransferCancelledException($"The logger rejected the file at {what} (CAN).");
                if (b < 0 || b == Nak) break; // send again
                // 'C' repeated from before the first block, or noise: keep waiting for the ACK.
            }
        }
        throw new XmlProtocolException($"XMODEM send failed: no ACK for {what} after {_opt.BlockRetries + 1} attempt(s).");
    }
}

/// <summary>Timeouts and retries of the XML line (LogSoft's values where it has them).</summary>
public sealed class XmodemOptions
{
    /// <summary>Wait for a reply byte (<c>O</c> / <c>E</c> / <c>P</c>); the logger repeats <c>P</c> a few times a second, and no reply for 1 s is an error (vendor).</summary>
    public TimeSpan ReplyTimeout { get; init; } = TimeSpan.FromSeconds(1);

    /// <summary>Times a command is sent again when no reply comes (LogSoft: 10).</summary>
    public int CommandRetries { get; init; } = 10;

    /// <summary>How long the logger may answer <c>P</c> before giving up (a whole-memory <c>f</c> takes up to 1.5 min, vendor).</summary>
    public TimeSpan BusyTimeout { get; init; } = TimeSpan.FromMinutes(3);

    /// <summary>Wait for the first block after <c>C</c>.</summary>
    public TimeSpan FirstBlockTimeout { get; init; } = TimeSpan.FromSeconds(1);

    /// <summary>Wait for the next block after an ACK or NAK (the logger allows 4 s per block).</summary>
    public TimeSpan BlockTimeout { get; init; } = TimeSpan.FromSeconds(4);

    /// <summary>Gap between bytes of one block (the logger's own limit is 20 ms; USB adds its share).</summary>
    public TimeSpan InterByteTimeout { get; init; } = TimeSpan.FromMilliseconds(200);

    /// <summary><c>C</c> sent again before the first block (LogSoft: up to 40).</summary>
    public int StartRetries { get; init; } = 40;

    /// <summary>Times one block is asked for or sent again.</summary>
    public int BlockRetries { get; init; } = 10;

    /// <summary>Times a whole transfer the logger cancelled is done again (seen about once in 100 reads, xml-protocol.md § 3).</summary>
    public int TransferRetries { get; init; } = 3;

    /// <summary>Times a refused read (<c>E</c>) is asked again (seen twice in about half an hour of steady reading on a TERMIOPLUS).</summary>
    public int RefusedRetries { get; init; } = 3;

    /// <summary>Wait before asking again after a refusal.</summary>
    public TimeSpan RefusedRetryDelay { get; init; } = TimeSpan.FromMilliseconds(400);

    /// <summary>Wait for the logger's <c>C</c> before sending a file (it repeats it for about 4 s).</summary>
    public TimeSpan SendStartTimeout { get; init; } = TimeSpan.FromSeconds(5);

    /// <summary>Wait for the ACK of a sent block (LogSoft: 2 s).</summary>
    public TimeSpan SendAckTimeout { get; init; } = TimeSpan.FromSeconds(2);

    /// <summary>Silence that ends a plain-text reply (<c>X</c>, <c>x</c>).</summary>
    public TimeSpan TextSilence { get; init; } = TimeSpan.FromMilliseconds(300);
}

public class XmlProtocolException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>The logger answered a command with <c>E</c>.</summary>
public sealed class XmlCommandRefusedException(string message) : XmlProtocolException(message);

/// <summary>The logger gave a transfer up (<c>CAN</c>): its timing, or a file it does not take.</summary>
public sealed class XmlTransferCancelledException(string message) : XmlProtocolException(message);
