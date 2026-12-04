using System.Globalization;
using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Hal.Model;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// The vendor app's "Rejestracja" tab: how a recording starts, how often it samples and what
/// happens when memory is full, with an estimate that follows the edits. Settings are locked while
/// recording: changing them under a running recording is not something the vendor app offers.
/// </summary>
internal sealed class RecordingScreen : Screen
{
    private readonly Label _status, _stored, _estimate, _note;
    private readonly OptionSelector<StartMode> _mode;
    private readonly TextField _at, _interval;
    private readonly OptionSelector<MemoryFullPolicy> _memoryFull;
    private LoggingConfig? _loaded;
    private int _storedCount, _maxSamples;
    private bool _loading;

    public RecordingScreen(Shell shell) : base(shell)
    {
        var f = new Ui.Form(this);
        _status = f.Add("Recording", Ui.Value());
        _stored = f.Add("Stored", Ui.Value());
        f.Gap();

        _mode = f.Add("Start mode", new OptionSelector<StartMode>
        {
            Orientation = Orientation.Horizontal,
            TabBehavior = TabBehavior.NoStop,   // arrows choose, Tab moves on
            Labels = ["Button", "From computer", "Scheduled"],
            Width = Dim.Fill(),
        });
        _at = f.Add("Start at", new TextField { Width = 21 });
        _interval = f.Add("Interval", new TextField { Width = 12 });
        _memoryFull = f.Add("Memory full", new OptionSelector<MemoryFullPolicy>
        {
            Orientation = Orientation.Horizontal,
            TabBehavior = TabBehavior.NoStop,   // arrows choose, Tab moves on
            Labels = ["Stop recording", "Overwrite oldest"],
            Width = Dim.Fill(),
        });
        f.Gap();
        _estimate = f.Add("Estimate", Ui.Value(), height: 2);
        _note = f.Line(Ui.Value(""), height: 2);
        f.Line(ButtonRow([
            .. ApplyRevertButtons(),
            ActionButton("_Start now", async () => { if (await DeviceActions.StartNowAsync(Shell)) await LoadAsync(); }),
            ActionButton("S_top", async () => { await DeviceActions.StopAsync(Shell); await LoadAsync(); }),
        ]));

        _mode.ValueChanged += (_, _) => Edited();
        _memoryFull.ValueChanged += (_, _) => Edited();
        _at.TextChanged += (_, _) => Edited();
        _interval.TextChanged += (_, _) => Edited();
    }

    public override string ScreenName => "Recording";

    public override bool IsDirty => _loaded is { } c && !c.IsLogging &&
        (_mode.Value != c.StartMode
         || _memoryFull.Value != c.MemoryFull
         || _interval.Text.Trim() != c.Interval.ToString()
         || (_mode.Value == StartMode.Scheduled && _at.Text.Trim() != AtText(c)));

    public override async Task LoadAsync()
    {
        var (config, stored, max) = await Shell.Session.RunAsync(async (d, ct) =>
        {
            var c = await d.ReadLoggingConfigAsync(ct);
            int n = await d.ReadStoredSampleCountAsync(ct);
            return (c, n, d.EstimateCapture(c, n).MaxSamples);
        });
        Shell.Post(() =>
        {
            _loading = true;
            _loaded = config;
            _storedCount = stored;
            _maxSamples = max;
            _status.Text = config.IsLogging ? $"yes, since {config.ScheduledStart:yyyy-MM-dd HH:mm:ss}" : "no";
            Ui.Color(_status, config.IsLogging ? ColorName16.BrightGreen : null);
            _stored.Text = $"{stored} of {max} samples";
            Revert();
            foreach (var v in new View[] { _mode, _at, _interval, _memoryFull })
                v.Enabled = !config.IsLogging;
            _loading = false;
            Edited();
        });
    }

    public override void Revert()
    {
        if (_loaded is not { } c) return;
        bool wasLoading = _loading;
        _loading = true;
        _mode.Value = c.StartMode;
        _memoryFull.Value = c.MemoryFull;
        _interval.Text = c.Interval.ToString();
        _at.Text = AtText(c);
        _loading = wasLoading;
        Edited();
    }

    /// <summary>The start time to show: the scheduled one, or tomorrow 08:00 as a starting point.</summary>
    private static string AtText(LoggingConfig c) =>
        (c.StartMode == StartMode.Scheduled && c.ScheduledStart is { } at ? at : DateTime.Today.AddDays(1).AddHours(8))
        .ToString(Ui.DateTimeFormat, CultureInfo.InvariantCulture);

    private void Edited()
    {
        if (_loading) return;
        _at.Enabled = _mode.Value == StartMode.Scheduled && _loaded is { IsLogging: false };
        UpdateEstimate();
        RaiseDirtyChanged();
    }

    private void UpdateEstimate()
    {
        if (_loaded is not { } c) return;
        if (c.IsLogging)
        {
            _note.Text = "Recording is running: stop it to change these settings.";
            Ui.Color(_note, ColorName16.BrightYellow);
        }
        else
        {
            _note.Text = "A new recording replaces the stored samples; you are asked first when there are any.";
            Ui.Color(_note, ColorName16.Gray);
        }

        if (!TryParseInterval(_interval.Text, out var interval))
        {
            _estimate.Text = "Interval: use hh:mm:ss, e.g. 00:05:00 (or d.hh:mm:ss).";
            Ui.Color(_estimate, ColorName16.BrightRed);
            return;
        }
        Ui.Color(_estimate, null);
        var full = interval * _maxSamples;
        string span = $"{_maxSamples} samples × {interval} = {Ui.Duration(full)}";
        if (_memoryFull.Value == MemoryFullPolicy.Overwrite)
            _estimate.Text = $"{span}, then it overwrites the oldest samples.";
        else if (_mode.Value == StartMode.Scheduled && TryParseAt(_at.Text, out var at))
            _estimate.Text = $"{span}.\nStarts {at:yyyy-MM-dd HH:mm}, memory full around {at + full:yyyy-MM-dd HH:mm}.";
        else
            _estimate.Text = $"{span}, then recording stops.";
    }

    public override async Task<bool> ApplyAsync()
    {
        var (dirty, mode, policy, intervalText, atText) = await Shell.OnUiAsync(() =>
            (IsDirty, _mode.Value, _memoryFull.Value, _interval.Text, _at.Text));
        if (!dirty || _loaded is not { } current || mode is not { } m || policy is not { } p) return false;

        if (!TryParseInterval(intervalText, out var interval))
        {
            await Shell.ErrorAsync($"\"{intervalText}\" is not an interval. Use hh:mm:ss, e.g. 00:05:00.");
            return false;
        }
        DateTime? at = null;
        if (m == StartMode.Scheduled)
        {
            if (!TryParseAt(atText, out var parsed))
            {
                await Shell.ErrorAsync($"\"{atText}\" is not a date and time. Use {Ui.DateTimeFormat}.");
                return false;
            }
            at = parsed;
        }

        bool startChanged = m != current.StartMode || (m == StartMode.Scheduled && at != current.ScheduledStart);
        // A scheduled start begins a new recording by itself, replacing what is stored.
        if (startChanged && at > DateTime.Now
            && !await DeviceActions.ConfirmReplaceStoredAsync(Shell, $"At {at:yyyy-MM-dd HH:mm:ss} the logger starts a new recording, which"))
            return false;

        await Shell.Session.RunAsync(async (d, ct) =>
        {
            if (interval != current.Interval) await d.SetIntervalAsync(interval, ct);
            if (p != current.MemoryFull) await d.SetMemoryFullPolicyAsync(p, ct);
            if (startChanged) await d.SetStartAsync(m, at, ct);
        });
        await LoadAsync();
        return true;
    }

    private static bool TryParseInterval(string text, out TimeSpan interval) =>
        TimeSpan.TryParse(text.Trim(), CultureInfo.InvariantCulture, out interval) && interval > TimeSpan.Zero;

    private static bool TryParseAt(string text, out DateTime at) =>
        DateTime.TryParseExact(text.Trim(), Ui.DateTimeFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out at);
}
