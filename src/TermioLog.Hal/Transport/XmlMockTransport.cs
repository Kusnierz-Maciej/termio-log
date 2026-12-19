using System.Globalization;
using System.Text;
using System.Xml.Linq;
using TermioLog.Hal.Model;
using TermioLog.Hal.Xml;

namespace TermioLog.Hal.Transport;

/// <summary>
/// In-memory XML-line logger at the byte level, for tests, the CLI's --mock-xml and the web
/// demo: it answers command letters with <c>O</c> / <c>E</c> / <c>P</c>, sends its files with
/// XMODEM-CRC after the host's <c>C</c>, receives <c>s</c> changes, and waits for the host's ACK
/// after <c>A</c> / <c>B</c>, as docs/xml-protocol.md describes the logger. Files are served as
/// given (<see cref="Files"/>); <see cref="WithSamples"/> serves the synthetic ones. Fault switches
/// make it misbehave once, to test the client's retries. Answers at once: a byte the host waits
/// for that is not queued is a timeout.
/// </summary>
public sealed class XmlMockTransport : IByteTransport
{
    private enum State { Idle, WaitStart, Sending, WaitEotAck, Receiving, WaitConfirm }

    private readonly Queue<byte> _toHost = new();
    private State _state = State.Idle;
    private List<byte[]> _blocks = [];
    private int _next;               // block being sent (0-based)
    private readonly List<byte> _block = [];  // block being received
    private readonly List<byte> _received = [];
    private byte _expected = 1;
    private char _confirming;
    private char _receiving;

    /// <summary>Erases done (<c>D</c> confirmed, or <c>e</c> with <c>DELETE</c>): the command letters.</summary>
    public List<char> Erased { get; } = [];

    public bool IsOpen { get; private set; }

    /// <summary>The text sent after <c>c</c> (configuration), <c>a</c> (tree), <c>d</c> (changing values), <c>f</c> (data). A missing one answers <c>E</c>.</summary>
    public Dictionary<char, string> Files { get; } = [];

    /// <summary>Text after <c>X</c> (errors) and <c>x</c> (status report).</summary>
    public string ErrorsText { get; set; } = "<errors></errors>";
    public string StatusText { get; set; } = "";

    /// <summary>Every command letter the logger received, in order (also refused ones).</summary>
    public List<char> Commands { get; } = [];

    /// <summary>The payloads received with <c>s</c>, as text (as <see cref="XmodemCommandClient.PayloadText"/> reads them).</summary>
    public List<string> TreeChanges { get; } = [];

    /// <summary><c>A</c> / <c>B</c> commands the host confirmed with ACK.</summary>
    public List<char> Confirmed { get; } = [];

    /// <summary>Set by <c>R</c>, cleared by <c>S</c>.</summary>
    public bool Recording { get; private set; }

    /// <summary>
    /// A logger whose tree follows what the host does, for device tests: an <c>s</c> change is
    /// applied to the tree (<c>Files['a']</c>), <c>d</c> answers the whole current tree,
    /// <c>R</c> / <c>S</c> set <c>status/logger/state</c> to 2 (Running) / 0 (Stopped) and a
    /// confirmed <c>B</c> clears <c>status/device/alarm/lobatt_detected</c>. Off: files are served as given.
    /// </summary>
    public bool Live { get; set; }

    // ---- simulation (live) ----

    /// <summary>What the logger measures at a time: °C, and %RH (null without humidity). Null: values stay.</summary>
    public Func<DateTime, (double Temperature, double? Humidity)>? Measure { get; set; }

    /// <summary>
    /// The recordings of the data file, which then follows them (<c>f</c>); <c>R</c> starts one at
    /// the logger's time and <see cref="AdvanceTo"/> adds its samples (a recording's values must be
    /// a <see cref="List{T}"/>). Null: <c>f</c> as given.
    /// </summary>
    public List<XmlRecording>? Recordings { get; set; }

    /// <summary>Samples the memory holds (reccnt records); from the tree at the first <see cref="AdvanceTo"/> when null.</summary>
    public int? Capacity { get; set; }

    /// <summary>The logger's time as of the last <see cref="AdvanceTo"/>; null before.</summary>
    public DateTime? Time { get; private set; }

    // ---- faults, each used once ---------------------------------------------------------------

    /// <summary><c>P</c> replies before the <c>O</c> of the next file command.</summary>
    public int BusyReplies { get; set; }

    /// <summary>Command letters to ignore (no reply), as if lost on the way.</summary>
    public int IgnoreCommands { get; set; }

    /// <summary>Command letters to refuse (<c>E</c>), as the real logger now and then does.</summary>
    public int RefuseCommands { get; set; }

    /// <summary>Send this block (1-based) with a wrong CRC the first time.</summary>
    public int CorruptBlock { get; set; }

    /// <summary>Send this block (1-based) only up to its middle the first time (bytes lost).</summary>
    public int CutBlock { get; set; }

    /// <summary>After the ACK of this block (1-based), send it once more, as if the ACK had been lost.</summary>
    public int RepeatBlock { get; set; }

    /// <summary>When receiving, answer NAK to this block (1-based) the first time.</summary>
    public int NakBlock { get; set; }

    /// <summary>Cancel this many file transfers at their first block (CAN), as the logger does over its timing.</summary>
    public int CancelTransfers { get; set; }

    /// <summary>When receiving, cancel (CAN) instead of taking the first block: the logger rejects the change.</summary>
    public bool RejectChange { get; set; }

    /// <summary>
    /// A mock serving the synthetic files of testdata/xml-synthetic/ (embedded): <c>c</c>, <c>a</c>,
    /// <c>d</c>, <c>f</c> and <c>X</c>. Not from a logger; for the offline dump and tests.
    /// <paramref name="live"/>: see <see cref="Live"/>.
    /// </summary>
    public static XmlMockTransport WithSamples(bool live = false)
    {
        static string Sample(string name)
        {
            using var stream = typeof(XmlMockTransport).Assembly.GetManifestResourceStream($"xml-synthetic/{name}")
                ?? throw new InvalidOperationException($"The sample {name} is not embedded.");
            return new StreamReader(stream, Encoding.UTF8).ReadToEnd();
        }
        var mock = new XmlMockTransport { ErrorsText = Sample("errors.xml") };
        mock.Files['c'] = Sample("conf.xml");
        mock.Files['a'] = Sample("tree.xml");
        mock.Files['d'] = Sample("changes.xml");
        mock.Files['f'] = Sample("files.xml");
        mock.Live = live;
        return mock;
    }

    public void Open(string productName = "Logger") => IsOpen = true;
    public void Close() => IsOpen = false;
    public void Dispose() => Close();

    /// <summary>Drops what the logger queued for the host; the logger's own state stays.</summary>
    public void Purge() => _toHost.Clear();

    public int ReadByte(TimeSpan timeout) => _toHost.Count > 0 ? _toHost.Dequeue() : -1;

    public void Write(ReadOnlySpan<byte> frame)
    {
        foreach (byte b in frame) Take(b);
    }

    /// <summary>What the logger sends when it gives a transfer up: 4 × CAN, 4 × backspace.</summary>
    private static readonly byte[] CancelBytes = [0x18, 0x18, 0x18, 0x18, 0x08, 0x08, 0x08, 0x08];

    private void Reply(params byte[] bytes)
    {
        foreach (byte b in bytes) _toHost.Enqueue(b);
    }

    private void Take(byte b)
    {
        switch (_state)
        {
            case State.Idle: TakeCommand((char)b); break;
            case State.WaitStart:
                if (b != XmodemCommandClient.CrcStart) break;
                if (CancelTransfers > 0)
                {
                    CancelTransfers--;
                    Reply(CancelBytes);
                    _state = State.Idle;
                }
                else SendBlock();
                break;
            case State.Sending: TakeSendReply(b); break;
            case State.WaitEotAck:
                if (b == XmodemCommandClient.Ack) _state = State.Idle;
                else if (b == XmodemCommandClient.Nak) Reply(XmodemCommandClient.Eot);
                break;
            case State.Receiving: TakeBlockByte(b); break;
            case State.WaitConfirm:
                if (b == XmodemCommandClient.Ack)
                {
                    Confirmed.Add(_confirming);
                    if (Live && _confirming == 'B') SetTreeValue("status/device/alarm/lobatt_detected", "f");
                    if (_confirming == 'D') EraseData('D');
                }
                _state = State.Idle;
                break;
        }
    }

    private void TakeCommand(char c)
    {
        Commands.Add(c);
        if (RefuseCommands > 0)
        {
            RefuseCommands--;
            Reply((byte)'E');
            return;
        }
        if (IgnoreCommands > 0)
        {
            IgnoreCommands--;
            return;
        }
        switch (c)
        {
            case 'c' or 'a' or 'd' or 'f' when Files.TryGetValue(Live && c == 'd' ? 'a' : c, out var text):
                for (; BusyReplies > 0; BusyReplies--) Reply((byte)'P');
                Reply((byte)'O');
                _blocks = Blocks(Encoding.UTF8.GetBytes(text));
                _next = 0;
                _state = State.WaitStart;
                break;
            case 's' or 'e':
                _receiving = c;
                Reply((byte)'O', XmodemCommandClient.CrcStart);
                _received.Clear();
                _block.Clear();
                _expected = 1;
                _state = State.Receiving;
                break;
            case 'R' or 'S':
                bool was = Recording;
                Recording = c == 'R';
                if (Live)
                {
                    if (Recording && !was) BeginRecording();
                    if (!Recording && was) EndRecording("PC");
                    SetTreeValue("status/logger/state", Recording ? "2" : "0");
                }
                Reply((byte)'O');
                break;
            case 'A' or 'B' or 'D':
                Reply((byte)'O');
                _confirming = c;
                _state = State.WaitConfirm;
                break;
            case 'X' or 'x':
                if (c == 'x') Reply((byte)'O'); // X comes at once, without it (firmware 1.4.2, which has no x)
                Reply(Encoding.UTF8.GetBytes(c == 'X' ? ErrorsText : StatusText));
                break;
            default:
                Reply((byte)'E');
                break;
        }
    }

    private static List<byte[]> Blocks(byte[] data)
    {
        var blocks = new List<byte[]>();
        int count = Math.Max(1, (data.Length + XmodemCommandClient.BlockData - 1) / XmodemCommandClient.BlockData);
        for (int n = 0; n < count; n++)
        {
            int at = n * XmodemCommandClient.BlockData;
            blocks.Add(XmodemCommandClient.Block((byte)(n + 1), data.AsSpan(at, Math.Min(XmodemCommandClient.BlockData, data.Length - at))));
        }
        return blocks;
    }

    private void SendBlock()
    {
        var block = (byte[])_blocks[_next].Clone();
        int number = _next + 1;
        if (CorruptBlock == number)
        {
            CorruptBlock = 0;
            block[^1] ^= 0xFF;
        }
        if (CutBlock == number)
        {
            CutBlock = 0;
            block = block[..(block.Length / 2)];
        }
        Reply(block);
        _state = State.Sending;
    }

    private void TakeSendReply(byte b)
    {
        if (b == XmodemCommandClient.Ack)
        {
            if (RepeatBlock == _next + 1)
            {
                RepeatBlock = 0;
                Reply(_blocks[_next]);
                return;
            }
            _next++;
            if (_next < _blocks.Count) SendBlock();
            else
            {
                Reply(XmodemCommandClient.Eot);
                _state = State.WaitEotAck;
            }
        }
        else if (b is XmodemCommandClient.Nak or XmodemCommandClient.CrcStart) SendBlock();
        else if (b == XmodemCommandClient.Can) _state = State.Idle;
    }

    private void TakeBlockByte(byte b)
    {
        if (_block.Count == 0 && b == XmodemCommandClient.Eot)
        {
            Reply(XmodemCommandClient.Ack);
            string payload = XmodemCommandClient.PayloadText([.. _received]);
            if (_receiving == 'e')
            {
                if (payload == "DELETE") EraseData('e');
            }
            else
            {
                TreeChanges.Add(payload);
                if (Live) ApplyChange(payload);
            }
            _state = State.Idle;
            return;
        }
        if (_block.Count == 0 && b != XmodemCommandClient.Soh) return; // noise before a block
        _block.Add(b);
        if (_block.Count < 133) return;

        var block = _block.ToArray();
        _block.Clear();
        if (RejectChange)
        {
            RejectChange = false;
            Reply(CancelBytes);
            _state = State.Idle;
            return;
        }
        if (NakBlock == block[1])
        {
            NakBlock = 0;
            Reply(XmodemCommandClient.Nak);
            return;
        }
        ushort crc = XmodemCrc16.Calc(block.AsSpan(3, XmodemCommandClient.BlockData));
        bool good = (byte)(block[1] + block[2]) == 0xFF && block[131] == crc >> 8 && block[132] == (crc & 0xFF);
        if (!good)
        {
            Reply(XmodemCommandClient.Nak);
            return;
        }
        if (block[1] == _expected)
        {
            _received.AddRange(block.AsSpan(3, XmodemCommandClient.BlockData).ToArray());
            _expected++;
        }
        Reply(XmodemCommandClient.Ack); // a repeated block is ACKed and dropped
    }

    // ---- live tree ----------------------------------------------------------------------------

    /// <summary>The var at <paramref name="path"/> in the tree, or null.</summary>
    private static XElement? FindVar(XElement root, string path)
    {
        XElement? at = root;
        var names = path.Split('/');
        for (int i = 0; i < names.Length && at is not null; i++)
            at = at.Elements(i == names.Length - 1 ? "var" : "node").FirstOrDefault(e => (string?)e.Attribute("name") == names[i]);
        return at;
    }

    /// <summary>The var's value: its text and parts, without its props and options.</summary>
    private static void SetValue(XElement var, IEnumerable<XNode> value)
    {
        foreach (var n in var.Nodes().Where(n => n is XText || n is XElement { Name.LocalName: not ("prop" or "i") }).ToList()) n.Remove();
        var.Add(value.Select(n => n is XElement e ? new XElement(e) : (XNode)new XText(((XText)n).Value)));
    }

    // ---- simulation ----

    /// <summary>The tree as it stands (<c>Files['a']</c>).</summary>
    public InfoTree Tree => InfoTree.Parse(Files.GetValueOrDefault('a', "<tploggerdata/>"));

    /// <summary>Sets tree values as an <c>s</c> change would, locked ones too (the logger's own values).</summary>
    public void SetValues(IEnumerable<(string Path, object Value)> values)
    {
        var tree = Tree;
        foreach (var (path, value) in values)
        {
            var v = tree[path];
            if (v is null || (value is int n && v.Text == n.ToString(CultureInfo.InvariantCulture))) continue;
            ApplyChange(tree.Change(path, value, evenIfLocked: true));
        }
    }

    /// <summary>
    /// The logger's time moves to <paramref name="time"/> (live): status/device/time, the live values
    /// and their MIN / MAX from <see cref="Measure"/>, and, while recording, the samples due by then
    /// (sample n at start + interval × (n − 1)), and free_records. A full memory stops the
    /// recording (<c>EOM</c>).
    /// </summary>
    public void AdvanceTo(DateTime time)
    {
        if (!Live) return;
        Time = time;
        var tree = Tree;
        var values = new List<(string, object)> { ("status/device/time", time) };
        bool humidity = tree["status/sensor1/value/aktual"] is not null;
        if (Measure is { } measure)
        {
            var (temp, hum) = measure(time);
            void Sensor(int n, double v)
            {
                int raw = (int)Math.Round(v * 1000);
                string At(string w) => $"status/sensor{n}/value/{w}";
                values.Add((At("aktual"), raw));
                values.Add((At("min"), Math.Min(raw, tree.Int(At("min")) ?? raw)));
                values.Add((At("max"), Math.Max(raw, tree.Int(At("max")) ?? raw)));
            }
            Sensor(0, temp);
            if (humidity && hum is { } h) Sensor(1, h);
        }
        if (Recordings is { } recordings)
        {
            Capacity ??= (tree.Int("devinfo/logger/reccnt") ?? 0) * PerRecord(tree);
            int before = Stored();
            if (Recording && recordings.Count > 0 && Measure is { } m)
            {
                var r = recordings[^1];
                var list = (List<int>)r.Values;
                int per = r.Channels.HasFlag(Channels.Humidity) ? 2 : 1;
                long due = (time - r.Start).Ticks / r.Interval.Ticks + 1;
                for (int n = list.Count / per; n < due && Stored() < Capacity; n++)
                {
                    var (temp, hum) = m(r.Start + r.Interval * n);
                    list.Add((int)Math.Round(temp * 1000));
                    if (per == 2) list.Add((int)Math.Round((hum ?? 0) * 1000));
                }
                if (Stored() >= Capacity)
                {
                    Recording = false;
                    EndRecording("EOM");
                    values.Add(("status/logger/state", 0));
                }
            }
            values.AddRange(RecordCounts(tree));
            if (Stored() != before || !Files.ContainsKey('f')) Files['f'] = DataFile.Xml(recordings);
        }
        SetValues(values);
    }

    /// <summary>The data file emptied (and, live, the recordings and counts with it).</summary>
    private void EraseData(char command)
    {
        Erased.Add(command);
        Recordings?.Clear();
        Files['f'] = DataFile.Xml(Recordings ?? []);
        if (Live && Recordings is not null && Capacity is not null) SetValues(RecordCounts(Tree));
    }

    private static int PerRecord(InfoTree tree) =>
        Math.Max(1, (tree.Int("devinfo/logger/recsize") ?? 1) / (tree["status/sensor1/value/aktual"] is null ? 1 : 2));

    /// <summary>reccnt: the memory's records, fixed; free_records: less those used, each recording in records of its own.</summary>
    private IEnumerable<(string, object)> RecordCounts(InfoTree tree)
    {
        int per = PerRecord(tree);
        int all = Capacity!.Value / per;
        int used = Recordings!.Sum(r => (r.SampleCount + per - 1) / per);
        return [("devinfo/logger/reccnt", all), ("status/logger/free_records", Math.Max(0, all - used))];
    }

    /// <summary>Samples in every recording.</summary>
    private int Stored() => Recordings?.Sum(r => r.SampleCount) ?? 0;

    /// <summary><c>R</c>: a new recording from the logger's time at its interval, as the computer started it.</summary>
    private void BeginRecording()
    {
        if (Recordings is not { } recordings) return;
        var tree = Tree;
        var start = tree.Time("status/device/time") ?? DateTime.MinValue;
        var channels = tree["status/sensor1/value/aktual"] is null ? Channels.Temperature : Channels.Temperature | Channels.Humidity;
        recordings.Add(new XmlRecording(recordings.Count + 1, channels, start,
            tree.Duration("config/logger/logduration") ?? TimeSpan.FromMinutes(1), "PC", "CONT", new List<int>()));
        AdvanceTo(start);
    }

    private void EndRecording(string ev)
    {
        if (Recordings is not { Count: > 0 } recordings) return;
        if (recordings[^1].StopEvent == "CONT") recordings[^1] = recordings[^1] with { StopEvent = ev };
        Files['f'] = DataFile.Xml(recordings);
    }

    private void SetTreeValue(string path, string text)
    {
        if (!Files.TryGetValue('a', out var xml)) return;
        var root = XElement.Parse(xml);
        if (FindVar(root, path) is not { } var) return;
        SetValue(var, [new XText(text)]);
        Files['a'] = root.ToString(SaveOptions.DisableFormatting);
    }

    /// <summary>Applies every var of an <c>s</c> payload that the tree has; others are ignored.</summary>
    private void ApplyChange(string payload)
    {
        if (!Files.TryGetValue('a', out var xml)) return;
        var root = XElement.Parse(xml);
        void Walk(XElement parent, string prefix)
        {
            foreach (var e in parent.Elements())
            {
                string path = prefix.Length == 0 ? (string?)e.Attribute("name") ?? "" : $"{prefix}/{(string?)e.Attribute("name")}";
                if (e.Name.LocalName == "node") Walk(e, path);
                else if (e.Name.LocalName == "var" && FindVar(root, path) is { } var) SetValue(var, e.Nodes());
            }
        }
        Walk(XElement.Parse(payload), "");
        Files['a'] = root.ToString(SaveOptions.DisableFormatting);
    }
}
