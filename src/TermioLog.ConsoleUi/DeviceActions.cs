using TermioLog.ConsoleUi.Screens;
using TermioLog.Hal.Model;

namespace TermioLog.ConsoleUi;

/// <summary>
/// Actions offered on more than one screen (Overview and Recording), with the same safety rules
/// as the CLI: a new recording replaces the stored samples, so ask first.
/// </summary>
internal static class DeviceActions
{
    /// <summary>Start recording now (switching to From computer if needed). False if not started.</summary>
    public static async Task<bool> StartNowAsync(Shell shell)
    {
        if (!await ConfirmReplaceStoredAsync(shell, "Starting a new recording")) return false;

        var previous = await shell.Session.RunAsync((d, ct) => d.StartLoggingNowAsync(ct));
        bool started = false;
        for (int i = 0; i < 6 && !started; i++)
        {
            await Task.Delay(500);
            started = (await shell.Session.RunAsync((d, ct) => d.ReadLoggingConfigAsync(ct))).IsLogging;
        }
        string mode = previous == StartMode.FromComputer ? "" : $"\nStart mode switched from {Ui.Mode(previous)} to From computer.";
        await shell.InfoAsync("Start now", started
            ? $"Recording started.{mode}"
            : $"The logger did not report recording after 3 s. Check the screen again in a moment.{mode}");
        shell.Post(shell.RefreshStatus);
        return true;
    }

    public static async Task StopAsync(Shell shell)
    {
        await shell.Session.RunAsync((d, ct) => d.StopLoggingNowAsync(ct));
        shell.Post(shell.RefreshStatus);
    }

    public static async Task SyncClockAsync(Shell shell) =>
        await shell.Session.RunAsync((d, ct) => d.SetClockAsync(DateTime.Now, ct));

    public static async Task ResetAlarmsAsync(Shell shell)
    {
        await shell.Session.RunAsync((d, ct) => d.ResetAlarmsAsync(ct));
        shell.Post(shell.RefreshStatus);
    }

    /// <summary>
    /// When samples are stored, say that <paramref name="what"/> replaces them and offer to
    /// download first. True to go ahead.
    /// </summary>
    public static async Task<bool> ConfirmReplaceStoredAsync(Shell shell, string what)
    {
        int stored = await shell.Session.RunAsync((d, ct) => d.ReadStoredSampleCountAsync(ct));
        if (stored == 0) return true;
        int? answer = await shell.AskAsync("Replace stored samples?",
            $"{what} replaces the {Ui.Plural(stored, "sample")} stored on the logger.\nDownload them first to keep them.",
            "Download first", "Continue", "Cancel");
        if (answer == 0) shell.Post(() => shell.Navigate(typeof(DownloadScreen)));
        return answer == 1;
    }
}
