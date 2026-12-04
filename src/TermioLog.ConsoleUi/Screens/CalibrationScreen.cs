using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// Calibration corrections (regs 300/301) — the vendor app's hidden "Korekta" tab. Always shown
/// here, with a warning: the logger keeps no copy of the previous value, so the user should note
/// it before writing. Writes show old → new and ask, as <c>calibrate save</c> does.
/// </summary>
internal sealed class CalibrationScreen : Screen
{
    private readonly Label _currentTemp, _currentHum;
    private readonly TextField _newTemp, _newHum;
    private readonly CheckBox _unset;
    private Calibration? _loaded;
    private bool _hasHumidity, _loading;

    public CalibrationScreen(Shell shell) : base(shell)
    {
        var f = new Ui.Form(this);
        var warning = f.Line(new Label
        {
            Width = Dim.Fill(),
            Text = "Service setting, normally set once at production. Write down the current\n"
                 + "values before you change them: the logger keeps no other copy, so your note\n"
                 + "is the only way back.",
        }, height: 3);
        f.Gap();
        f.Line(new Label { Text = "Current" });
        _currentTemp = f.Add("Temperature", Ui.Value());
        _currentHum = f.Add("Humidity", Ui.Value());
        f.Gap();
        f.Line(new Label { Text = "New value" });
        _newTemp = f.Add("Temperature", new TextField { Width = 8 });
        _newTemp.SuperView!.Add(Hint(_newTemp, $"°C   {Codec.CorrectionMin}..{Codec.CorrectionMax}; leave empty to keep"));
        _newHum = f.Add("Humidity", new TextField { Width = 8 });
        _newHum.SuperView!.Add(Hint(_newHum, "%RH"));
        _unset = f.Add("", new CheckBox { Text = "Return to \"not set\", as from the factory" });
        f.Gap();
        f.Line(ButtonRow(ApplyRevertButtons()));

        _newTemp.TextChanged += (_, _) => Edited();
        _newHum.TextChanged += (_, _) => Edited();
        _unset.ValueChanged += (_, _) => Edited();
        Initialized += (_, _) => Ui.Color(warning, ColorName16.BrightYellow);
    }

    public override string ScreenName => "Calibration";

    public override bool IsDirty =>
        _newTemp.Text.Trim().Length > 0 || (_hasHumidity && _newHum.Text.Trim().Length > 0) || _unset.Value == CheckState.Checked;

    public override async Task LoadAsync()
    {
        var (calibration, hasHum) = await Shell.Session.RunAsync(async (d, ct) =>
            (await d.ReadCalibrationAsync(ct), d.Info.HasHumidity));
        Shell.Post(() =>
        {
            _loaded = calibration;
            _hasHumidity = hasHum;
            _currentTemp.Text = Describe(calibration.TempOffset, calibration.TempRaw, "°C");
            _currentHum.Text = Describe(calibration.HumOffset, calibration.HumRaw, "%RH");
            _currentHum.SuperView!.Visible = hasHum;
            _newHum.SuperView!.Visible = hasHum;
            RaiseDirtyChanged();
        });
    }

    public override void Revert()
    {
        _loading = true;
        _newTemp.Text = "";
        _newHum.Text = "";
        _unset.Value = CheckState.UnChecked;
        _loading = false;
        Edited();
    }

    public override async Task<bool> ApplyAsync()
    {
        var (dirty, tempText, humText, unset) = await Shell.OnUiAsync(() =>
            (IsDirty, _newTemp.Text, _hasHumidity ? _newHum.Text : "", _unset.Value == CheckState.Checked));
        if (!dirty || _loaded is not { } current) return false;

        if (!Ui.TryParseNumber(tempText, out var temp) || !Ui.TryParseNumber(humText, out var hum))
        {
            await Shell.ErrorAsync("Corrections are numbers, e.g. -0.5 or 1.2.");
            return false;
        }
        if (unset && (temp is not null || hum is not null))
        {
            await Shell.ErrorAsync("Either type new values or return to \"not set\", not both.");
            return false;
        }

        string plan;
        try
        {
            plan = unset
                ? $"Temperature  {Describe(current.TempOffset, current.TempRaw, "°C")}  →  not set (raw 0x{Codec.EncodeCorrectionNotSet(current.TempRaw ?? 0):X4})"
                  + (_hasHumidity ? $"\nHumidity     {Describe(current.HumOffset, current.HumRaw, "%RH")}  →  not set" : "")
                : string.Join("\n", new[]
                {
                    temp is { } t ? $"Temperature  {Describe(current.TempOffset, current.TempRaw, "°C")}  →  {Describe(t, Codec.EncodeCorrection(current.TempRaw ?? 0, t), "°C")}" : null,
                    hum is { } h ? $"Humidity     {Describe(current.HumOffset, current.HumRaw, "%RH")}  →  {Describe(h, Codec.EncodeCorrection(current.HumRaw ?? 0, h), "%RH")}" : null,
                }.Where(l => l is not null));
        }
        catch (ArgumentOutOfRangeException)
        {
            await Shell.ErrorAsync($"Corrections go from {Codec.CorrectionMin} to {Codec.CorrectionMax}.");
            return false;
        }

        if (await Shell.AskAsync("Write calibration?",
                $"{plan}\n\nHave you noted the current values? The logger keeps no other copy.",
                "Write", "Cancel") != 0)
            return false;

        await Shell.Session.RunAsync((d, ct) => unset
            ? d.UnsetCalibrationAsync(ct)
            : d.SetCalibrationAsync(new Calibration(temp, hum), ct));
        Shell.Post(Revert);
        await LoadAsync();
        return true;
    }

    private void Edited()
    {
        if (!_loading) RaiseDirtyChanged();
    }

    private static string Describe(float? value, ushort? raw, string unit) =>
        (value is { } v ? $"{v.ToString("+0.0;-0.0;0.0", System.Globalization.CultureInfo.InvariantCulture)} {unit}" : "not set")
        + (raw is { } r ? $"  (raw 0x{r:X4})" : "");

    private static Label Hint(View field, string text)
    {
        var label = new Label { Text = text, X = Pos.Right(field) + 1, Y = 0 };
        label.Initialized += (_, _) => Ui.Color(label, ColorName16.Gray);
        return label;
    }
}
