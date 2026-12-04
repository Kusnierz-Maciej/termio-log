using Terminal.Gui.App;
using TermioLog.Application.Export;
using TermioLog.Hal.Model;
using Terminal.Gui.Views;

namespace TermioLog.ConsoleUi;

/// <summary>
/// What screens need from the app: the device session, a way back onto the UI thread, dialogs,
/// and navigation. Device calls run on the thread pool; anything touching a view goes through
/// <see cref="Post"/>.
/// </summary>
internal sealed class Shell(IApplication app, DeviceSession session)
{
    public IApplication App => app;
    public DeviceSession Session => session;

    /// <summary>Set by the main window: switch to another screen (by type).</summary>
    public Action<Type> Navigate { get; set; } = _ => { };

    /// <summary>The last download in this session, for the chart. Set on the UI thread.</summary>
    public Downloaded? LastDownload { get; set; }

    /// <summary>Set by the main window: refresh the status line now.</summary>
    public Action RefreshStatus { get; set; } = () => { };

    /// <summary>Run on the UI thread. Dropped once the app has shut down (late background work).</summary>
    public void Post(Action action)
    {
        if (app.Initialized) app.Invoke(action);
    }

    /// <summary>Evaluate on the UI thread (e.g. read field texts) from background work.</summary>
    public Task<T> OnUiAsync<T>(Func<T> read)
    {
        var done = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        Post(() =>
        {
            try { done.SetResult(read()); }
            catch (Exception ex) { done.SetException(ex); }
        });
        return done.Task;
    }

    /// <summary>
    /// Fire-and-forget background work started from a UI event. Errors end up in a dialog; the
    /// caller does not await.
    /// </summary>
    public void Run(Func<Task> work) => _ = Task.Run(async () =>
    {
        try
        {
            await work().ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
        }
        catch (Exception ex)
        {
            await ErrorAsync(ex.Message).ConfigureAwait(false);
        }
    });

    /// <summary>A message box with buttons; returns the index pressed, or null for Esc.</summary>
    public Task<int?> AskAsync(string title, string message, params string[] buttons)
    {
        var done = new TaskCompletionSource<int?>(TaskCreationOptions.RunContinuationsAsynchronously);
        Post(() =>
        {
            try { done.SetResult(MessageBox.Query(app, title, message, buttons)); }
            catch (Exception ex) { done.SetException(ex); }
        });
        return done.Task;
    }

    public Task ErrorAsync(string message)
    {
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Post(() =>
        {
            MessageBox.ErrorQuery(app, "Error", message, "OK");
            done.SetResult();
        });
        return done.Task;
    }

    public Task InfoAsync(string title, string message) => AskAsync(title, message, "OK");
}

/// <summary>
/// Samples to chart: from the Download screen (with the logger's alarm limits), or from a CSV file
/// (<paramref name="File"/>; a CSV has no alarm limits, so <paramref name="Thresholds"/> is null).
/// </summary>
internal sealed record Downloaded(IReadOnlyList<Sample> Samples, ExportMetadata Meta, Thresholds? Thresholds, string? File = null);
