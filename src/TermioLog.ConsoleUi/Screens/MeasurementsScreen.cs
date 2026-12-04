using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Hal.Model;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// The vendor app's "Pomiary" tab: the live reading every second, and the alarm thresholds
/// (locked while recording, as in the vendor app).
/// </summary>
internal sealed class MeasurementsScreen : Screen
{
    private readonly Label _temp, _hum, _alarms, _range, _updated, _lockNote;
    private readonly TextField _tMin, _tMax, _hMin, _hMax;
    private readonly View _humRow;
    private Thresholds? _loaded;
    private bool _hasHumidity, _locked, _loading;
    private float? _seenMin, _seenMax;
    private DateTime _seenSince;

    public MeasurementsScreen(Shell shell) : base(shell)
    {
        var f = new Ui.Form(this);
        _temp = f.Add("Temperature", Ui.Value());
        _hum = f.Add("Humidity", Ui.Value());
        _alarms = f.Add("Alarms", Ui.Value());
        _range = f.Add("Seen", Ui.Value());
        _updated = f.Add("Updated", Ui.Value());
        f.Line(ButtonRow(ActionButton("_Reset alarms", async () =>
        {
            await DeviceActions.ResetAlarmsAsync(Shell);
            await PollAsync();
        })));
        f.Gap();

        f.Line(new Label { Text = "Alarm thresholds" });
        f.Gap();
        _tMin = NumberField();
        _tMax = NumberField();
        f.Add("Temperature", Pair(_tMin, _tMax, "°C"));
        _hMin = NumberField();
        _hMax = NumberField();
        _humRow = f.Add("Humidity", Pair(_hMin, _hMax, "%RH"));
        _lockNote = f.Line(Ui.Value(""));
        f.Gap();
        f.Line(ButtonRow(ApplyRevertButtons()));
        _seenSince = DateTime.Now;
    }

    public override string ScreenName => "Measurements";

    public override bool IsDirty => _loaded is { } t && !_locked &&
        (_tMin.Text != Ui.Number(t.TempMin) || _tMax.Text != Ui.Number(t.TempMax)
         || (_hasHumidity && (_hMin.Text != Ui.Number(t.HumMin) || _hMax.Text != Ui.Number(t.HumMax))));

    public override void OnShown() => StartTimer(TimeSpan.FromSeconds(1), PollAsync);

    public override void OnHidden() => StopTimer();

    public override async Task LoadAsync()
    {
        var (thresholds, config, hasHum) = await Shell.Session.RunAsync(async (d, ct) =>
            (await d.ReadThresholdsAsync(ct), await d.ReadLoggingConfigAsync(ct), d.Info.HasHumidity));
        Shell.Post(() =>
        {
            _loading = true;
            _loaded = thresholds;
            _hasHumidity = hasHum;
            _locked = config.IsLogging;
            _tMin.Text = Ui.Number(thresholds.TempMin);
            _tMax.Text = Ui.Number(thresholds.TempMax);
            _hMin.Text = Ui.Number(thresholds.HumMin);
            _hMax.Text = Ui.Number(thresholds.HumMax);
            _humRow.SuperView!.Visible = hasHum;
            foreach (var field in new[] { _tMin, _tMax, _hMin, _hMax })
                field.ReadOnly = _locked;
            _lockNote.Text = _locked
                ? "Recording is running: stop it to change the thresholds (the vendor app locks them too)."
                : $"Temperature {ThresholdLimits.TempMin}..{ThresholdLimits.TempMax} °C. Ctrl+S or Apply writes them.";
            Ui.Color(_lockNote, _locked ? ColorName16.BrightYellow : ColorName16.Gray);
            _loading = false;
            RaiseDirtyChanged();
        });
        await PollAsync();
    }

    private async Task PollAsync()
    {
        var live = await Shell.Session.RunAsync((d, ct) => d.ReadLiveAsync(ct));
        Shell.Post(() => ShowLive(live));
    }

    private void ShowLive(LiveReading r)
    {
        _temp.Text = $"{r.Temperature:0.0} °C";
        Ui.Color(_temp, Ui.TemperatureColor(r.Temperature, _loaded));
        _hum.Text = r.Humidity is { } h ? $"{h:0.0} %" : "not on this model";
        bool alarm = r.WentAboveMax || r.WentBelowMin;
        _alarms.Text = Ui.Alarms(r) + (alarm ? "  (latched)" : "");
        Ui.Color(_alarms, alarm ? ColorName16.BrightRed : ColorName16.BrightGreen);

        _seenMin = Math.Min(_seenMin ?? r.Temperature, r.Temperature);
        _seenMax = Math.Max(_seenMax ?? r.Temperature, r.Temperature);
        _range.Text = $"{_seenMin:0.0} .. {_seenMax:0.0} °C over the last {Ui.Duration(DateTime.Now - _seenSince)}";
        _updated.Text = $"{DateTime.Now:HH:mm:ss} (every second while this screen is open)";
    }

    public override async Task<bool> ApplyAsync()
    {
        var (dirty, texts) = await Shell.OnUiAsync(() => (IsDirty, new[] { _tMin.Text, _tMax.Text, _hMin.Text, _hMax.Text }));
        if (_loaded is not { } current || !dirty) return false;

        var values = new float?[4];
        for (int i = 0; i < 4; i++)
        {
            if (!Ui.TryParseNumber(texts[i], out values[i]))
            {
                await Shell.ErrorAsync($"\"{texts[i]}\" is not a number.");
                return false;
            }
        }
        if (values[0] is null || values[1] is null)
        {
            await Shell.ErrorAsync("Give both temperature thresholds.");
            return false;
        }
        var wanted = new Thresholds(values[0]!.Value, values[1]!.Value,
            _hasHumidity ? values[2] : current.HumMin, _hasHumidity ? values[3] : current.HumMax);

        await Shell.Session.RunAsync((d, ct) => d.SetThresholdsAsync(wanted, ct));
        await LoadAsync();
        return true;
    }

    public override void Revert()
    {
        if (_loaded is not { } t) return;
        _tMin.Text = Ui.Number(t.TempMin);
        _tMax.Text = Ui.Number(t.TempMax);
        _hMin.Text = Ui.Number(t.HumMin);
        _hMax.Text = Ui.Number(t.HumMax);
        RaiseDirtyChanged();
    }

    private TextField NumberField()
    {
        var field = new TextField { Width = 8 };
        field.TextChanged += (_, _) =>
        {
            if (!_loading) RaiseDirtyChanged();
        };
        return field;
    }

    /// <summary>"min [   ]  max [   ] unit" on one line.</summary>
    private static View Pair(TextField min, TextField max, string unit)
    {
        var row = new View { Width = Dim.Fill(), Height = 1, CanFocus = true };
        var minLabel = new Label { Text = "min" };
        min.X = Pos.Right(minLabel) + 1;
        var maxLabel = new Label { Text = "max", X = Pos.Right(min) + 3 };
        max.X = Pos.Right(maxLabel) + 1;
        var unitLabel = new Label { Text = unit, X = Pos.Right(max) + 1 };
        row.Add(minLabel, min, maxLabel, max, unitLabel);
        return row;
    }
}
