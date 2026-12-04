using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// One entry in the screen list: the right-hand pane. Values are read when the screen is shown
/// (and on F5). Edits stay on screen until <see cref="ApplyAsync"/> writes them, so the user can
/// change several fields and write them together, or <see cref="Revert"/> them.
/// </summary>
internal abstract class Screen : View
{
    protected Screen(Shell shell)
    {
        Shell = shell;
        Width = Dim.Fill();
        Height = Dim.Fill();
        CanFocus = true;
    }

    protected Shell Shell { get; }

    /// <summary>Shown in the screen list and as the pane title.</summary>
    public abstract string ScreenName { get; }

    /// <summary>Whether this screen has edits that are not written yet.</summary>
    public virtual bool IsDirty => false;

    /// <summary>Raised when <see cref="IsDirty"/> may have changed (on the UI thread).</summary>
    public event Action? DirtyChanged;

    protected void RaiseDirtyChanged() => DirtyChanged?.Invoke();

    /// <summary>Read the values from the logger. Called on show and F5; runs on the thread pool.</summary>
    public abstract Task LoadAsync();

    /// <summary>Write the edited values. Returns false if nothing was written (refused, cancelled).</summary>
    public virtual Task<bool> ApplyAsync() => Task.FromResult(true);

    /// <summary>Put the edited fields back to the values last read.</summary>
    public virtual void Revert()
    {
    }

    /// <summary>The screen became visible / hidden: start or stop polling.</summary>
    public virtual void OnShown()
    {
    }

    public virtual void OnHidden()
    {
    }

    /// <summary>A button that runs <paramref name="action"/> in the background (errors go to a dialog).</summary>
    protected Button ActionButton(string text, Func<Task> action)
    {
        var button = new Button { Text = text };
        button.Accepting += (_, e) =>
        {
            e.Handled = true;
            Shell.Run(action);
        };
        return button;
    }

    /// <summary>A row of buttons, left to right, one space apart.</summary>
    protected static View ButtonRow(params Button[] buttons)
    {
        var row = new View { Width = Dim.Fill(), Height = Dim.Auto(), CanFocus = true };
        foreach (var b in buttons)
            b.ShadowStyle = ShadowStyles.None;   // a shadow costs a second row
        for (int i = 1; i < buttons.Length; i++)
            buttons[i].X = Pos.Right(buttons[i - 1]) + 1;
        row.Add(buttons);
        return row;
    }

    /// <summary>Apply and Revert, for screens with edits.</summary>
    protected Button[] ApplyRevertButtons()
    {
        var apply = ActionButton("_Apply", async () => await ApplyAsync());
        var revert = new Button { Text = "Re_vert" };
        revert.Accepting += (_, e) =>
        {
            e.Handled = true;
            Revert();
        };
        return [apply, revert];
    }

    /// <summary>Run a timer while the screen is shown; stops with <see cref="StopTimer"/>.</summary>
    protected void StartTimer(TimeSpan every, Func<Task> tick)
    {
        StopTimer();
        bool busy = false;
        _timer = Shell.App.AddTimeout(every, () =>
        {
            if (busy) return true;
            busy = true;
            _ = Task.Run(async () =>
            {
                try { await tick(); }
                catch { /* the status line reports a lost connection */ }
                finally { busy = false; }
            });
            return true;
        });
    }

    protected void StopTimer()
    {
        if (_timer is not null) Shell.App.RemoveTimeout(_timer);
        _timer = null;
    }

    private object? _timer;
}
