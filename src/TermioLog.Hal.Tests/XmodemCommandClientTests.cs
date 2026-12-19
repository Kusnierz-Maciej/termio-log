using System.Text;
using TermioLog.Hal.Transport;
using TermioLog.Hal.Xml;
using Xunit;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The XML line's command layer and XMODEM-CRC (docs/xml-protocol.md §§ 2–3) against the byte-level
/// mock logger. Nothing here is from hardware: the vectors follow the protocol description.
/// </summary>
public class XmodemCommandClientTests
{
    /// <summary>Three blocks' worth, with the line breaks LogSoft drops.</summary>
    private static readonly string Tree =
        "<tploggerdata>\r\n" + string.Concat(Enumerable.Range(1, 12).Select(i => $"  <var name=\"v{i}\" type=\"integer\">{i}</var>\r\n")) + "</tploggerdata>";

    private static (XmlMockTransport Mock, XmodemCommandClient Client) Open()
    {
        var mock = new XmlMockTransport();
        mock.Files['a'] = Tree;
        mock.Open();
        return (mock, new XmodemCommandClient(mock));
    }

    private static string Flat(string text) => text.Replace("\r", "").Replace("\n", "");

    [Fact]
    public void Crc_is_crc16_xmodem()
    {
        Assert.Equal(0x31C3, XmodemCrc16.Calc("123456789"u8));
        Assert.Equal(0, XmodemCrc16.Calc([]));
    }

    [Fact]
    public void A_block_is_soh_number_complement_padded_data_and_crc_high_first()
    {
        var block = XmodemCommandClient.Block(1, "Hi"u8);
        Assert.Equal(133, block.Length);
        Assert.Equal([0x01, 0x01, 0xFE, (byte)'H', (byte)'i', 0x00], block[..6]);
        ushort crc = XmodemCrc16.Calc(block.AsSpan(3, 128));
        Assert.Equal((byte)(crc >> 8), block[131]);
        Assert.Equal((byte)crc, block[132]);
        Assert.Equal(0x00, XmodemCommandClient.Block(255, [])[2]);
    }

    [Fact]
    public void A_file_comes_in_blocks_and_reads_back_without_control_bytes()
    {
        var (mock, client) = Open();
        var blocks = new List<int>();
        byte[] data = client.ReadFile('a', new SyncProgress(blocks.Add));
        Assert.Equal(0, data.Length % 128);
        Assert.Equal(Flat(Tree), XmodemCommandClient.PayloadText(data));
        Assert.True(Encoding.UTF8.GetByteCount(Tree) > 256);
        Assert.Equal([1, 2, 3], blocks.Take(3));
        Assert.Equal(['a'], mock.Commands);
    }

    [Fact]
    public void Busy_replies_are_waited_out()
    {
        var (mock, client) = Open();
        mock.BusyReplies = 5;
        Assert.Equal(Flat(Tree), XmodemCommandClient.PayloadText(client.ReadFile('a')));
    }

    [Fact]
    public void A_lost_command_is_sent_again()
    {
        var (mock, client) = Open();
        mock.IgnoreCommands = 2;
        Assert.Equal(Flat(Tree), XmodemCommandClient.PayloadText(client.ReadFile('a')));
        Assert.Equal(['a', 'a', 'a'], mock.Commands);
    }

    [Fact]
    public void No_reply_at_all_is_an_error_after_the_retries()
    {
        var (mock, client) = Open();
        mock.IgnoreCommands = 100;
        var ex = Assert.Throws<XmlProtocolException>(() => client.ReadFile('a'));
        Assert.Contains("No reply", ex.Message);
        Assert.Equal(11, mock.Commands.Count);
    }

    [Theory]
    [InlineData(1, 0, 0)]
    [InlineData(2, 0, 0)]
    [InlineData(0, 2, 0)]
    [InlineData(0, 0, 1)]
    [InlineData(0, 0, 3)]
    public void A_bad_cut_or_repeated_block_is_fixed_and_kept_once(int corrupt, int cut, int repeat)
    {
        var (mock, client) = Open();
        mock.CorruptBlock = corrupt;
        mock.CutBlock = cut;
        mock.RepeatBlock = repeat;
        Assert.Equal(Flat(Tree), XmodemCommandClient.PayloadText(client.ReadFile('a')));
    }

    [Fact]
    public void A_refused_command_is_an_error()
    {
        var (_, client) = Open();
        var ex = Assert.ThrowsAny<XmlProtocolException>(() => client.ReadFile('f')); // no data file in the mock: E
        Assert.Contains("refused", ex.Message);
    }

    [Fact]
    public void A_read_refused_for_a_moment_is_asked_again()
    {
        var (mock, client) = Open();
        mock.RefuseCommands = 2;
        Assert.Equal(Flat(Tree), XmodemCommandClient.PayloadText(client.ReadFile('a')));
        Assert.Equal(['a', 'a', 'a'], mock.Commands);
    }

    [Fact]
    public void A_refused_write_start_or_erase_is_not_repeated()
    {
        var (mock, client) = Open();
        foreach (Action act in new Action[] { () => client.SendTreeChange("<a/>"), () => client.Run('R'), () => client.RunConfirmed('A'), () => client.Erase(false) })
        {
            mock.RefuseCommands = 1;
            Assert.Throws<XmlCommandRefusedException>(act);
        }
        Assert.Equal(['s', 'R', 'A', 'e'], mock.Commands);
    }

    [Theory]
    [InlineData('D')]
    [InlineData('e')]
    [InlineData('v')]
    [InlineData('F')]
    [InlineData('U')]
    [InlineData('?')]
    [InlineData('r')]
    public void Forbidden_commands_are_never_sent(char command)
    {
        var (mock, _) = Open();
        var client = new XmodemCommandClient(mock);
        // Every general entry point refuses them (most by their own letter check first); only Erase sends D / e.
        Assert.ThrowsAny<Exception>(() => client.ReadFile(command));
        Assert.ThrowsAny<Exception>(() => client.Run(command));
        Assert.ThrowsAny<Exception>(() => client.RunConfirmed(command));
        Assert.ThrowsAny<Exception>(() => client.ReadText(command));
        Assert.Empty(mock.Commands);
        Assert.Contains(command, XmodemCommandClient.Forbidden);
    }

    [Fact]
    public void Erase_sends_e_with_DELETE_from_firmware_142_and_D_confirmed_with_ACK_before()
    {
        var (mock, client) = Open();
        mock.Files['f'] = "<files><file/></files>";
        client.Erase(beforeFirmware142: false);
        Assert.Equal(['e'], mock.Commands);
        Assert.Equal(['e'], mock.Erased);
        Assert.Empty(mock.TreeChanges); // DELETE is not a tree change

        client.Erase(beforeFirmware142: true);
        Assert.Equal(['e', 'D'], mock.Commands);
        Assert.Equal(['e', 'D'], mock.Erased);
        Assert.Empty(DataFile.Parse(mock.Files['f']));
    }

    [Fact]
    public void A_tree_change_goes_out_in_blocks()
    {
        var (mock, client) = Open();
        string change = "<tploggerdata><node name=\"config\"><node name=\"device\"><var name=\"name\">" + new string('x', 200) + "</var></node></node></tploggerdata>";
        mock.NakBlock = 2;
        client.SendTreeChange(change);
        Assert.Equal([change], mock.TreeChanges);
        Assert.Equal(['s'], mock.Commands);
    }

    [Fact]
    public void A_rejected_tree_change_is_an_error()
    {
        var (mock, client) = Open();
        mock.RejectChange = true;
        var ex = Assert.Throws<XmlProtocolException>(() => client.SendTreeChange("<tploggerdata/>"));
        Assert.Contains("rejected", ex.Message);
    }

    [Fact]
    public void Start_stop_and_the_confirmed_commands()
    {
        var (mock, client) = Open();
        client.Run('R');
        Assert.True(mock.Recording);
        client.Run('S');
        Assert.False(mock.Recording);
        client.RunConfirmed('A');
        client.RunConfirmed('B');
        Assert.Equal(['A', 'B'], mock.Confirmed);
        Assert.Throws<ArgumentException>(() => client.Run('A'));
        Assert.Throws<ArgumentException>(() => client.ReadFile('s'));
    }

    [Fact]
    public void Errors_and_status_are_plain_text()
    {
        var (mock, client) = Open();
        mock.ErrorsText = "<errors><module name=\"rtc\" type=\"flags\">1</module></errors>";
        Assert.Equal(mock.ErrorsText, client.ReadText('X'));
    }

    private sealed class SyncProgress(Action<int> report) : IProgress<int>
    {
        public void Report(int value) => report(value);
    }
}
