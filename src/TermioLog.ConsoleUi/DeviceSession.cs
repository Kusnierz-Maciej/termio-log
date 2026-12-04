using TermioLog.Application.Devices;
using TermioLog.Hal.Devices;
using TermioLog.Hal.Diagnostics;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Model;
using TermioLog.Hal.Transport;

namespace TermioLog.ConsoleUi;

/// <summary>
/// The TUI's one connection to the logger. The Modbus client is not thread-safe and several parts
/// of the UI poll (status bar, live screen), so every call goes through <see cref="RunAsync{T}"/>,
/// one at a time. Connects on first use and again after the link drops (unplugged, timeouts).
/// </summary>
internal sealed class DeviceSession(bool mock, string productName) : IAsyncDisposable
{
    private readonly SemaphoreSlim _gate = new(1, 1);
    private IHidTransport? _transport;
    private ILoggerDevice? _device;

    public bool IsMock => mock;
    public string ProductName => productName;
    public bool IsConnected => _device is not null;

    /// <summary>Identity of the connected logger; kept after a disconnect for display.</summary>
    public DeviceInfo? Info { get; private set; }

    /// <summary>The logger's name for display; follows a rename made in this session.</summary>
    public string? Name { get; set; }

    /// <summary>Why the last connect or call failed; null while connected.</summary>
    public string? LastError { get; private set; }

    /// <summary>Connected or disconnected. Raised on a background thread.</summary>
    public event Action? StateChanged;

    public async Task<T> RunAsync<T>(Func<ILoggerDevice, CancellationToken, Task<T>> op, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var device = await EnsureConnectedAsync(ct).ConfigureAwait(false);
            try
            {
                return await op(device, ct).ConfigureAwait(false);
            }
            catch (Exception ex) when (IsLinkFailure(ex))
            {
                Drop(ex.Message);
                throw;
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    public Task RunAsync(Func<ILoggerDevice, CancellationToken, Task> op, CancellationToken ct = default) =>
        RunAsync<bool>(async (d, c) => { await op(d, c).ConfigureAwait(false); return true; }, ct);

    /// <summary>Close and open again, e.g. after replugging the logger.</summary>
    public async Task ReconnectAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            Drop(null);
            await EnsureConnectedAsync(ct).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Run the link test on the raw transport. The device connection is closed for the test (the
    /// test needs the link to itself) and opens again on the next call.
    /// </summary>
    public async Task<LinkTestResult> RunLinkTestAsync(int rounds, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            Drop(null);
            var transport = mock ? (_transport ??= DeviceConnection.CreateTransport(true)) : DeviceConnection.CreateTransport(false);
            try
            {
                if (!transport.IsOpen) transport.Open(productName);
                return await Task.Run(() => LinkTest.Run(transport, rounds, ct: ct), ct).ConfigureAwait(false);
            }
            finally
            {
                if (!mock) transport.Dispose();
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<ILoggerDevice> EnsureConnectedAsync(CancellationToken ct)
    {
        if (_device is not null) return _device;
        try
        {
            // The mock keeps its transport (and so its state) across reconnects.
            _transport ??= DeviceConnection.CreateTransport(mock);
            _device = await LoggerDeviceFactory.CreateAsync(_transport, productName, ct).ConfigureAwait(false);
            Info = _device.Info;
            Name = Info.Value.Name;
            LastError = null;
            StateChanged?.Invoke();
            return _device;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            Drop(ex.Message);
            throw;
        }
    }

    private void Drop(string? error)
    {
        bool wasConnected = _device is not null;
        _device = null;
        if (!mock)
        {
            _transport?.Dispose();
            _transport = null;
        }
        LastError = error;
        if (wasConnected || error is not null) StateChanged?.Invoke();
    }

    /// <summary>
    /// Errors that mean the link is gone or garbled — reconnect next time. Refusals such as
    /// "stop recording first" leave the connection alone.
    /// </summary>
    private static bool IsLinkFailure(Exception ex) =>
        ex is ModbusException or IOException or ObjectDisposedException or TimeoutException;

    public async ValueTask DisposeAsync()
    {
        await _gate.WaitAsync().ConfigureAwait(false);
        // The UI may be gone already: nobody to tell about the disconnect.
        StateChanged = null;
        Drop(null);
        _transport?.Dispose();
        _gate.Dispose();
    }
}
