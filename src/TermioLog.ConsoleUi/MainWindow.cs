using System.Collections.ObjectModel;
using Terminal.Gui.Drawing;
using Terminal.Gui.Input;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.ConsoleUi.Screens;

namespace TermioLog.ConsoleUi;

/// <summary>
/// Screen list on the left, the selected screen on the right, a device status line and the key
/// bar at the bottom.
/// </summary>
internal sealed class MainWindow : Window
{
    private static readonly TimeSpan StatusInterval = TimeSpan.FromSeconds(5);

    private readonly Shell _shell;
    private readonly Screen[] _screens;
    private readonly ObservableCollection<string> _names;
    private readonly ListView _list;
    private readonly FrameView _pane;
    private readonly Label _status;
    private int _current = -1;
    private bool _syncingList;
    private bool _statusBusy;

    public MainWindow(Shell shell)
    {
        _shell = shell;
        // No frame around the whole app: the screen list and pane have their own, and the status
        // line names the logger (MOCK for the simulated one).
        Title = shell.Session.IsMock ? "TermioLog (simulated logger)" : "TermioLog";
        BorderStyle = LineStyle.None;

        _screens =
        [
            new OverviewScreen(shell),
            new MeasurementsScreen(shell),
            new RecordingScreen(shell),
            new DownloadScreen(shell),
            new ChartScreen(shell),
            new DeviceScreen(shell),
            new CalibrationScreen(shell),
            new ConnectionScreen(shell),
        ];
        _names = new ObservableCollection<string>(_screens.Select(s => s.ScreenName));
        foreach (var screen in _screens)
            screen.DirtyChanged += UpdateNames;

        var left = new FrameView { Title = "Screens", X = 0, Y = 0, Width = 20, Height = Dim.Fill(2) };
        _list = new ListView { Width = Dim.Fill(), Height = Dim.Fill() };
        _list.SetSource(_names);
        _list.ValueChanged += (_, _) => OnListSelection();
        _list.Accepting += (_, e) =>
        {
            _pane!.SetFocus();
            e.Handled = true;
        };
        left.Add(_list);

        _pane = new FrameView { X = Pos.Right(left), Y = 0, Width = Dim.Fill(), Height = Dim.Fill(2) };

        _status = new Label { X = 0, Y = Pos.AnchorEnd(2), Width = Dim.Fill(), Text = "Connecting..." };

        var bar = new StatusBar(
        [
            new Shortcut(Key.F5, "Refresh", Refresh),
            new Shortcut(Key.S.WithCtrl, "Apply", Apply),
            new Shortcut(Key.Esc, "Back to list", () => _list.SetFocus()),
            new Shortcut(Key.F1, "Help", ShowHelp),
            new Shortcut(Key.Q.WithCtrl, "Quit", Quit),
        ]);

        Add(left, _pane, _status, bar);

        shell.Navigate = type => SelectScreen(Array.FindIndex(_screens, s => s.GetType() == type));
        shell.RefreshStatus = PollStatus;
        shell.Session.StateChanged += () => shell.Post(PollStatus);

        SelectScreen(0);
        shell.App.AddTimeout(StatusInterval, () =>
        {
            PollStatus();
            return true;
        });
        PollStatus();
    }

    private Screen? Current => _current >= 0 ? _screens[_current] : null;

    protected override bool OnKeyDown(Key key)
    {
        // Esc goes back to the screen list; it must not close the app.
        if (key == Key.Esc)
        {
            _list.SetFocus();
            return true;
        }
        return base.OnKeyDown(key);
    }

    private void OnListSelection()
    {
        if (_syncingList || _list.SelectedItem is not int index || index == _current || index < 0) return;
        var current = Current;
        if (current is not { IsDirty: true })
        {
            Show(index);
            return;
        }

        // Unsaved edits: stay on the screen until the user decides.
        SyncList();
        _shell.Run(async () =>
        {
            int? answer = await _shell.AskAsync("Unsaved changes",
                $"{current.ScreenName} has changes that are not written to the logger yet.",
                "Apply", "Discard", "Stay");
            if (answer == 0 && !await current.ApplyAsync()) return;
            if (answer is null or 2) return;
            _shell.Post(() =>
            {
                if (answer == 1) current.Revert();
                Show(index);
            });
        });
    }

    private void SelectScreen(int index)
    {
        if (index < 0) return;
        if (Current is { IsDirty: true })
        {
            // Navigation from a button (e.g. "Download first"): ask like a list move would.
            _syncingList = true;
            _list.SelectedItem = index;
            _syncingList = false;
            OnListSelection();
            return;
        }
        Show(index);
    }

    private void Show(int index)
    {
        if (Current is { } old)
        {
            old.OnHidden();
            _pane.Remove(old);
        }
        _current = index;
        var screen = _screens[index];
        _pane.Add(screen);
        SyncList();
        UpdateNames();
        screen.OnShown();
        Load(screen);
    }

    private void SyncList()
    {
        _syncingList = true;
        _list.SelectedItem = _current;
        _syncingList = false;
    }

    private void UpdateNames()
    {
        for (int i = 0; i < _screens.Length; i++)
        {
            string name = _screens[i].ScreenName + (_screens[i].IsDirty ? " *" : "");
            if (_names[i] != name) _names[i] = name;
        }
        if (Current is { } c)
            _pane.Title = c.ScreenName + (c.IsDirty ? " * (Ctrl+S to apply)" : "");
        SyncList();
    }

    private void Load(Screen screen) => _ = Task.Run(async () =>
    {
        try
        {
            await screen.LoadAsync();
        }
        catch (Exception ex)
        {
            // The status line already says when the logger is not connected; a dialog per
            // screen switch would only get in the way.
            _shell.Post(() => ShowStatusError(ex.Message));
        }
    });

    private void Refresh()
    {
        if (Current is not { } screen) return;
        if (screen.IsDirty)
        {
            _shell.Run(async () =>
            {
                if (await _shell.AskAsync("Refresh", "Read the values again and drop your unsaved changes?", "Refresh", "Cancel") != 0)
                    return;
                _shell.Post(() =>
                {
                    screen.Revert();
                    Load(screen);
                });
            });
            return;
        }
        Load(screen);
        PollStatus();
    }

    private void Apply()
    {
        if (Current is not { IsDirty: true } screen) return;
        _shell.Run(async () =>
        {
            if (await screen.ApplyAsync())
                _shell.Post(PollStatus);
        });
    }

    private void Quit()
    {
        var dirty = _screens.FirstOrDefault(s => s.IsDirty);
        if (dirty is null)
        {
            _shell.App.RequestStop();
            return;
        }
        _shell.Run(async () =>
        {
            if (await _shell.AskAsync("Quit", $"{dirty.ScreenName} has changes that are not written to the logger. Quit anyway?", "Quit", "Cancel") == 0)
                _shell.Post(() => _shell.App.RequestStop());
        });
    }

    private void ShowHelp() => _ = _shell.InfoAsync("Keys",
        """
        ↑ ↓        choose a screen
        Enter/Tab  go into the screen
        Esc        back to the screen list
        F5         read the values from the logger again
        Ctrl+S     write your changes (also the Apply button)
        Ctrl+Q     quit

        Changes are not written until you apply them; a * marks
        a screen with unsaved changes.
        """);

    /// <summary>Status line: name, live temperature, alarms, battery, recording — or why not connected.</summary>
    private void PollStatus()
    {
        if (_statusBusy) return;
        _statusBusy = true;
        _ = Task.Run(async () =>
        {
            try
            {
                var live = await _shell.Session.RunAsync((d, ct) => d.ReadLiveAsync(ct));
                string name = _shell.Session.Name is { Length: > 0 } n ? n : "Logger";
                string hum = live.Humidity is { } h ? $" · {h:0.0} %" : "";
                string alarms = live.WentAboveMax || live.WentBelowMin ? $" · alarm {Ui.Alarms(live)}" : "";
                string text = $"{name} · {live.Temperature:0.0} °C{hum}{alarms} · battery {live.BatteryPercent} % · {(live.IsLogging ? "recording" : "not recording")}";
                var color = live.WentAboveMax || live.WentBelowMin ? ColorName16.BrightYellow : ColorName16.BrightGreen;
                _shell.Post(() =>
                {
                    _status.Text = text;
                    Ui.Color(_status, color);
                });
            }
            catch (Exception ex)
            {
                _shell.Post(() => ShowStatusError(ex.Message));
            }
            finally
            {
                _statusBusy = false;
            }
        });
    }

    private void ShowStatusError(string message)
    {
        _status.Text = _shell.Session.IsConnected
            ? $"Error: {message}"
            : $"Not connected: {message}  Plug the logger in (on Apple Silicon through a USB hub); F5 retries.";
        Ui.Color(_status, ColorName16.BrightRed);
    }
}
