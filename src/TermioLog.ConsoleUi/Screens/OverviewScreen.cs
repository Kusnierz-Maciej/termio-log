using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Hal.Model;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>Everything at a glance, plus the everyday actions. Refreshes every 5 s while shown.</summary>
internal sealed class OverviewScreen : Screen
{
    private readonly Label _name, _temp, _hum, _alarms, _recording, _mode, _stored, _ends, _battery, _clock;
    private readonly ProgressBar _fill;

    public OverviewScreen(Shell shell) : base(shell)
    {
        var f = new Ui.Form(this);
        _name = f.Add("Name", Ui.Value());
        _temp = f.Add("Temperature", Ui.Value());
        _hum = f.Add("Humidity", Ui.Value());
        _alarms = f.Add("Alarms", Ui.Value());
        f.Gap();
        _recording = f.Add("Recording", Ui.Value());
        _mode = f.Add("Start mode", Ui.Value());
        _stored = f.Add("Stored", Ui.Value());
        _fill = f.Add("Memory", new ProgressBar { Width = 30, Height = 1 });
        _ends = f.Add("Memory full", Ui.Value());
        f.Gap();
        _battery = f.Add("Battery", Ui.Value());
        _clock = f.Add("Clock", Ui.Value());
        f.Gap();

        f.Line(ButtonRow(
            ActionButton("_Start now", async () => { if (await DeviceActions.StartNowAsync(Shell)) await LoadAsync(); }),
            ActionButton("S_top", async () => { await DeviceActions.StopAsync(Shell); await LoadAsync(); }),
            ActionButton("Sync _clock", async () => { await DeviceActions.SyncClockAsync(Shell); await LoadAsync(); }),
            ActionButton("_Reset alarms", async () => { await DeviceActions.ResetAlarmsAsync(Shell); await LoadAsync(); })));
    }

    public override string ScreenName => "Overview";

    public override void OnShown() => StartTimer(TimeSpan.FromSeconds(5), LoadAsync);

    public override void OnHidden() => StopTimer();

    public override async Task LoadAsync()
    {
        var s = await Shell.Session.RunAsync(async (d, ct) =>
            {
                var live = await d.ReadLiveAsync(ct);
                var config = await d.ReadLoggingConfigAsync(ct);
                var thresholds = await d.ReadThresholdsAsync(ct);
                int stored = await d.ReadStoredSampleCountAsync(ct);
                var clock = await d.ReadClockAsync(ct);
                return new Snapshot(d.Info, live, config, thresholds, d.EstimateCapture(config, stored), clock, clock - DateTime.Now);
            });
        Shell.Post(() => Show(s));
    }

    private sealed record Snapshot(DeviceInfo Info, LiveReading Live, LoggingConfig Config, Thresholds Thresholds,
        CaptureEstimate Capacity, DateTime Clock, TimeSpan Drift);

    private void Show(Snapshot s)
    {
        _name.Text = s.Info.Name;
        _temp.Text = $"{s.Live.Temperature:0.0} °C   (alarm below {s.Thresholds.TempMin:0.0} or above {s.Thresholds.TempMax:0.0} °C)";
        Ui.Color(_temp, Ui.TemperatureColor(s.Live.Temperature, s.Thresholds));
        _hum.Text = s.Live.Humidity is { } h ? $"{h:0.0} %" : "not on this model";
        _alarms.Text = Ui.Alarms(s.Live) + (s.Live.WentAboveMax || s.Live.WentBelowMin ? "  (latched)" : "");
        Ui.Color(_alarms, s.Live.WentAboveMax || s.Live.WentBelowMin ? Terminal.Gui.Drawing.ColorName16.BrightRed : Terminal.Gui.Drawing.ColorName16.BrightGreen);

        _recording.Text = s.Config.IsLogging
            ? $"yes, since {s.Config.ScheduledStart:yyyy-MM-dd HH:mm}, every {s.Config.Interval}"
            : "no";
        Ui.Color(_recording, s.Config.IsLogging ? Terminal.Gui.Drawing.ColorName16.BrightGreen : null);
        _mode.Text = Ui.Mode(s.Config.StartMode)
            + (s.Config.StartMode == StartMode.Scheduled && !s.Config.IsLogging && s.Config.ScheduledStart is { } at
                ? $" at {at:yyyy-MM-dd HH:mm:ss}{(at < DateTime.Now ? " (in the past)" : "")}" : "");
        var c = s.Capacity;
        _stored.Text = $"{c.StoredSamples} of {c.MaxSamples} samples ({100.0 * c.StoredSamples / Math.Max(1, c.MaxSamples):0.#} %)";
        _fill.Fraction = c.MaxSamples > 0 ? (float)c.StoredSamples / c.MaxSamples : 0;
        _ends.Text = c.IsContinuous
            ? "overwrites the oldest samples"
            : s.Config.IsLogging && c.EstimatedEnd is { } end
                ? $"stops around {end:yyyy-MM-dd HH:mm}"
                : $"stops after {Ui.Duration(c.FullDuration)} of recording";

        _battery.Text = $"{s.Live.BatteryPercent} %";
        Ui.Color(_battery, Ui.BatteryColor(s.Live.BatteryPercent));
        double drift = s.Drift.TotalSeconds;
        _clock.Text = $"{s.Clock:yyyy-MM-dd HH:mm:ss}  " + (Math.Abs(drift) < 3 ? "(matches this computer)"
            : $"({Ui.Duration(TimeSpan.FromSeconds(Math.Abs(drift)))} {(drift < 0 ? "behind" : "ahead of")} this computer)");
        Ui.Color(_clock, Math.Abs(drift) < 60 ? null : Terminal.Gui.Drawing.ColorName16.BrightYellow);
    }
}
