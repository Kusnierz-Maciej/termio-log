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
    private readonly DateEditor _atDate;
    private readonly TimeEditor _atTime;
    private readonly Button _calendar;
    private readonly TextField _interval;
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
        // Date and time fields take digits only, so a start time cannot be malformed; the
        // calendar is for picking a day with the mouse.
        _atDate = f.Add("Start at", new DateEditor { Format = Ui.DateCulture.DateTimeFormat, Width = 11 });
        _atTime = new TimeEditor { Format = Ui.DateCulture.DateTimeFormat, X = Pos.Right(_atDate) + 1, Width = 9 };
        _calendar = new Button { Text = "_Calendar...", X = Pos.Right(_atTime) + 1, ShadowStyle = ShadowStyles.None };
        _calendar.Accepting += (_, e) =>
        {
            e.Handled = true;
            Shell.Post(PickDate);   // a modal run from inside the button's event does not show
        };
        _atDate.SuperView!.Add(_atTime, _calendar);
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
        _atDate.ValueChanged += (_, _) => Edited();
        _atTime.ValueChanged += (_, _) => Edited();
        _interval.TextChanged += (_, _) => Edited();
    }

    public override string ScreenName => "Recording";

    public override bool IsDirty => _loaded is { } c && !c.IsLogging &&
        (_mode.Value != c.StartMode
         || _memoryFull.Value != c.MemoryFull
         || _interval.Text.Trim() != c.Interval.ToString()
         || (_mode.Value == StartMode.Scheduled && At != DefaultAt(c)));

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
            foreach (var v in new View[] { _mode, _interval, _memoryFull })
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
        var at = DefaultAt(c);
        _atDate.Value = at.Date;
        _atTime.Value = at.TimeOfDay;
        _loading = wasLoading;
        Edited();
    }

    /// <summary>The start time to show: the scheduled one, or tomorrow 08:00 as a starting point.</summary>
    private static DateTime DefaultAt(LoggingConfig c) =>
        c.StartMode == StartMode.Scheduled && c.ScheduledStart is { } at ? at : DateTime.Today.AddDays(1).AddHours(8);

    /// <summary>The start time in the fields.</summary>
    private DateTime At => _atDate.Value.Date + _atTime.Value;

    /// <summary>
    /// Pick the start in a dialog: a calendar for the day, hour and minute spinners (▼ ▲ or the
    /// arrow keys; minutes in steps of 5). The seconds stay; exact minutes can be typed in the
    /// time field.
    /// </summary>
    private void PickDate()
    {
        var picker = new DatePicker { X = 0, Y = 0, Culture = Ui.DateCulture, Value = _atDate.Value.Date };
        var time = _atTime.Value;
        var timeLabel = new Label { Text = "Time", X = 1, Y = Pos.Bottom(picker) + 1 };
        var hour = Spinner(time.Hours, 24, 1, Pos.Right(timeLabel) + 2, timeLabel.Y);
        var colon = new Label { Text = ":", X = Pos.Right(hour), Y = timeLabel.Y };
        var minute = Spinner(time.Minutes, 60, 5, Pos.Right(colon), timeLabel.Y);

        var ok = new Button { Text = "OK", IsDefault = true };
        var cancel = new Button { Text = "Cancel" };
        using var dialog = new Dialog { Title = "Start day and time" };
        dialog.Add(picker, timeLabel, hour, colon, minute);
        dialog.AddButton(cancel);
        dialog.AddButton(ok);
        bool chosen = false;
        ok.Accepting += (_, e) =>
        {
            e.Handled = true;
            chosen = true;
            Shell.App.RequestStop(dialog);
        };
        cancel.Accepting += (_, e) =>
        {
            e.Handled = true;
            Shell.App.RequestStop(dialog);
        };
        Shell.App.Run(dialog);
        if (!chosen) return;
        _atDate.Value = picker.Value.Date;
        _atTime.Value = new TimeSpan(hour.Value, minute.Value, time.Seconds);
    }

    /// <summary>A two-digit up/down number that wraps around (23 → 00, 55 → 00).</summary>
    private static NumericUpDown<int> Spinner(int value, int modulo, int step, Pos x, Pos y)
    {
        var spinner = new NumericUpDown<int> { Value = value, Increment = step, Format = "{0:00}", X = x, Y = y };
        spinner.ValueChanging += (_, e) => e.NewValue = ((e.NewValue % modulo) + modulo) % modulo;
        return spinner;
    }

    private void Edited()
    {
        if (_loading) return;
        bool scheduled = _mode.Value == StartMode.Scheduled && _loaded is { IsLogging: false };
        _atDate.Enabled = _atTime.Enabled = _calendar.Enabled = scheduled;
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
        else if (_mode.Value == StartMode.Scheduled && At is var at)
            _estimate.Text = $"{span}.\nStarts {at:yyyy-MM-dd HH:mm}, memory full around {at + full:yyyy-MM-dd HH:mm}.";
        else
            _estimate.Text = $"{span}, then recording stops.";
    }

    public override async Task<bool> ApplyAsync()
    {
        var (dirty, mode, policy, intervalText, atValue) = await Shell.OnUiAsync(() =>
            (IsDirty, _mode.Value, _memoryFull.Value, _interval.Text, At));
        if (!dirty || _loaded is not { } current || mode is not { } m || policy is not { } p) return false;

        if (!TryParseInterval(intervalText, out var interval))
        {
            await Shell.ErrorAsync($"\"{intervalText}\" is not an interval. Use hh:mm:ss, e.g. 00:05:00.");
            return false;
        }
        DateTime? at = m == StartMode.Scheduled ? atValue : null;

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
}
