using System.Globalization;
using System.Text;
using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// The vendor app's "Urządzenie" tab: name, clock and identity. The name is an edit (Apply);
/// the clock buttons act straight away, since a clock value cannot wait for Apply.
/// </summary>
internal sealed class DeviceScreen : Screen
{
    /// <summary>The name block is 22 registers: 44 bytes of UTF-8 (longer names are cut).</summary>
    private const int NameBytes = 44;

    private readonly TextField _name, _setTo;
    private readonly Label _nameHint, _loggerClock, _computerClock, _serial, _type, _firmware, _produced, _activated, _humidity;
    private string? _loadedName;
    private TimeSpan? _drift;
    private bool _loading;

    public DeviceScreen(Shell shell) : base(shell)
    {
        var f = new Ui.Form(this);
        _name = f.Add("Name", new TextField { Width = 46 });
        _nameHint = f.Add("", Ui.Value(""));
        f.Line(ButtonRow(ApplyRevertButtons()));
        f.Gap();

        _loggerClock = f.Add("Logger clock", Ui.Value());
        _computerClock = f.Add("This computer", Ui.Value());
        f.Line(ButtonRow(ActionButton("Sync to _computer", async () =>
        {
            await DeviceActions.SyncClockAsync(Shell);
            await LoadAsync();
        })));
        _setTo = f.Add("Set clock to", new TextField { Width = 21 });
        var setButton = ActionButton("Se_t", SetClockAsync);
        setButton.X = Ui.ValueColumn + 22;
        setButton.Y = 0;
        setButton.ShadowStyle = ShadowStyles.None;
        _setTo.SuperView!.Add(setButton);
        f.Gap();

        _serial = f.Add("Serial", Ui.Value());
        _type = f.Add("Type", Ui.Value());
        _firmware = f.Add("Firmware", Ui.Value());
        _produced = f.Add("Produced", Ui.Value());
        _activated = f.Add("Activated", Ui.Value());
        _humidity = f.Add("Humidity", Ui.Value());

        _name.TextChanged += (_, _) =>
        {
            if (_loading) return;
            UpdateNameHint();
            RaiseDirtyChanged();
        };
    }

    public override string ScreenName => "Device";

    public override bool IsDirty => _loadedName is not null && _name.Text != _loadedName;

    public override void OnShown() => StartTimer(TimeSpan.FromSeconds(1), () =>
    {
        Shell.Post(UpdateClocks);
        return Task.CompletedTask;
    });

    public override void OnHidden() => StopTimer();

    public override async Task LoadAsync()
    {
        var (name, clock, info) = await Shell.Session.RunAsync(async (d, ct) =>
            (await d.ReadNameAsync(ct), await d.ReadClockAsync(ct), d.Info));
        var drift = clock - DateTime.Now;
        Shell.Post(() =>
        {
            _loading = true;
            _loadedName = name;
            _name.Text = name;
            _loading = false;
            UpdateNameHint();
            _drift = drift;
            if (string.IsNullOrWhiteSpace(_setTo.Text))
                _setTo.Text = DateTime.Now.ToString(Ui.DateTimeFormat, CultureInfo.InvariantCulture);
            UpdateClocks();

            _serial.Text = info.SerialNumber;
            _type.Text = $"0x{info.DeviceType:X4}";
            _firmware.Text = info.FirmwareVersion.ToString(CultureInfo.InvariantCulture);
            _produced.Text = info.ProductionDate is { } p ? $"{p:yyyy-MM-dd}" : "-";
            _activated.Text = info.IsActivated ? $"yes{(info.ActivationDate is { } a ? $", {a:yyyy-MM-dd}" : "")}" : "no";
            _humidity.Text = info.HasHumidity ? "temperature and humidity" : "temperature only";
            RaiseDirtyChanged();
        });
    }

    public override void Revert()
    {
        if (_loadedName is null) return;
        _name.Text = _loadedName;
        UpdateNameHint();
        RaiseDirtyChanged();
    }

    public override async Task<bool> ApplyAsync()
    {
        var (dirty, name) = await Shell.OnUiAsync(() => (IsDirty, _name.Text));
        if (!dirty) return false;
        if (Encoding.UTF8.GetByteCount(name) > NameBytes)
        {
            await Shell.ErrorAsync($"The name is too long: the logger keeps {NameBytes} bytes (letters like ą or ł take two).");
            return false;
        }
        await Shell.Session.RunAsync((d, ct) => d.SetNameAsync(name, ct));
        Shell.Session.Name = name;
        await LoadAsync();
        Shell.Post(Shell.RefreshStatus);
        return true;
    }

    private async Task SetClockAsync()
    {
        string text = (await Shell.OnUiAsync(() => _setTo.Text)).Trim();
        if (!DateTime.TryParseExact(text, Ui.DateTimeFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out var value))
        {
            await Shell.ErrorAsync($"\"{text}\" is not a date and time. Use {Ui.DateTimeFormat}.");
            return;
        }
        await Shell.Session.RunAsync((d, ct) => d.SetClockAsync(value, ct));
        await LoadAsync();
    }

    private void UpdateNameHint()
    {
        int bytes = Encoding.UTF8.GetByteCount(_name.Text);
        _nameHint.Text = $"{bytes} of {NameBytes} bytes";
        Ui.Color(_nameHint, bytes > NameBytes ? ColorName16.BrightRed : ColorName16.Gray);
    }

    /// <summary>The logger clock runs on from the last read, so it ticks without polling.</summary>
    private void UpdateClocks()
    {
        var now = DateTime.Now;
        _computerClock.Text = $"{now:yyyy-MM-dd HH:mm:ss}";
        if (_drift is not { } drift) return;
        double seconds = drift.TotalSeconds;
        _loggerClock.Text = $"{now + drift:yyyy-MM-dd HH:mm:ss}  "
            + (Math.Abs(seconds) < 3 ? "(matches)" : $"({Ui.Duration(TimeSpan.FromSeconds(Math.Abs(seconds)))} {(seconds < 0 ? "behind" : "ahead")})");
        Ui.Color(_loggerClock, Math.Abs(seconds) < 60 ? ColorName16.BrightGreen : ColorName16.BrightYellow);
    }
}
