using TermioLog.Hal.Devices;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Registers;
using TermioLog.Hal.Transport;

namespace TermioLog.Hal.Tests;

/// <summary>
/// The mock acts on reg 0 for writes to the control registers 80–83, as the firmware does
/// (register-map.md, "Control registers"), so tests reach a start mode or a running recording
/// through the writes the HAL sends.
/// </summary>
public class MockTransportTests
{
    private static (ModbusClient modbus, MockTransport mock) NewMock(ushort reg0 = 0)
    {
        var mock = new MockTransport();
        mock[Reg.State] = reg0;
        return (new ModbusClient(mock), mock);
    }

    private static void Store(MockTransport mock, int count)
    {
        for (int i = 0; i < count; i++) mock.LogRecords.Add((0, 0));
        mock.SyncWriteIndexToRecords();
    }

    private static Task<int> WriteIndex(MockTransport mock)
        => new LoggerDevice(new ModbusClient(mock)).ReadStoredSampleCountAsync();

    [Fact]
    public void Start_mode_and_wrap_writes_set_the_low_byte_and_keep_the_arrows()
    {
        var (modbus, mock) = NewMock(0x0600);
        modbus.WriteSingleRegister(Reg.StartModeBit0, 0);
        modbus.WriteSingleRegister(Reg.StartModeBit1, 2);
        modbus.WriteSingleRegister(Reg.WrapAround, 1);
        Assert.Equal(0x060A, mock[Reg.State]);

        modbus.WriteSingleRegister(Reg.StartModeBit0, 1);
        modbus.WriteSingleRegister(Reg.StartModeBit1, 0);
        modbus.WriteSingleRegister(Reg.WrapAround, 0);
        Assert.Equal(0x0601, mock[Reg.State]);
    }

    [Fact]
    public async Task Start_from_computer_mode_clears_the_arrows_and_the_samples_stop_keeps_them()
    {
        var (modbus, mock) = NewMock(0x0609);   // from computer, overwrite, ↑ and ↓ latched
        Store(mock, 5);

        modbus.WriteSingleRegister(Reg.Logging, 1);
        Assert.Equal(0x000D, mock[Reg.State]);
        Assert.Empty(mock.LogRecords);
        Assert.Equal(0, await WriteIndex(mock));

        Store(mock, 3);
        modbus.WriteSingleRegister(Reg.Logging, 1);   // already running: nothing changes
        Assert.Equal(3, mock.LogRecords.Count);

        modbus.WriteSingleRegister(Reg.Logging, 0);
        Assert.Equal(0x0009, mock[Reg.State]);
        Assert.Equal(3, mock.LogRecords.Count);
    }

    [Theory]
    [InlineData((ushort)0x0600)]   // button
    [InlineData((ushort)0x0602)]   // scheduled
    public void Start_is_ignored_unless_in_from_computer_mode(ushort reg0)
    {
        var (modbus, mock) = NewMock(reg0);
        Store(mock, 5);
        modbus.WriteSingleRegister(Reg.Logging, 1);
        Assert.Equal(reg0, mock[Reg.State]);
        Assert.Equal(5, mock.LogRecords.Count);
    }
}
