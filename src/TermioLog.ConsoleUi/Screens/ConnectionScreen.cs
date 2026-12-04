using System.Collections.ObjectModel;
using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Hal.Diagnostics;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// The CLI's <c>test</c>: checks the USB link with short and long replies and says what to do
/// when it fails. Also reconnects after replugging.
/// </summary>
internal sealed class ConnectionScreen : Screen
{
    private readonly Label _state, _verdict, _advice;
    private readonly TextField _rounds;
    private readonly ObservableCollection<string> _rows = [];

    public ConnectionScreen(Shell shell) : base(shell)
    {
        var f = new Ui.Form(this);
        _state = f.Add("Connection", Ui.Value());
        f.Line(ButtonRow(ActionButton("Re_connect", ReconnectAsync)));
        f.Gap();
        _rounds = f.Add("Reads per size", new TextField { Width = 5, Text = "10" });
        f.Line(ButtonRow(ActionButton("_Run test", TestAsync)));
        f.Gap();
        var list = f.Line(new ListView { Width = Dim.Fill(), Height = 3 }, height: 3);
        list.SetSource(_rows);
        list.CanFocus = false;
        _verdict = f.Line(Ui.Value(""));
        _advice = f.Line(Ui.Value(""), height: 3);
        f.Gap();
        var help = f.Line(new Label
        {
            Width = Dim.Fill(),
            Text = "The test reads 1 register (7 bytes) and 29 registers (63 bytes) a few\n"
                 + "times. On Apple Silicon Macs a logger plugged in directly (or through a\n"
                 + "plain USB-C adapter) loses bytes of longer replies; a USB hub fixes it.",
        }, height: 3);
        help.Initialized += (_, _) => Ui.Color(help, ColorName16.Gray);
    }

    public override string ScreenName => "Connection";

    public override Task LoadAsync()
    {
        Shell.Post(ShowState);
        return Task.CompletedTask;
    }

    private void ShowState()
    {
        var session = Shell.Session;
        string what = session.IsMock ? "simulated logger" : $"\"{session.ProductName}\"";
        _state.Text = session.IsConnected
            ? $"connected to {what}{(session.Info is { } i ? $" ({i.Name}, serial {i.SerialNumber})" : "")}"
            : $"not connected to {what}{(session.LastError is { } e ? $": {e}" : "")}";
        Ui.Color(_state, session.IsConnected ? ColorName16.BrightGreen : ColorName16.BrightRed);
    }

    private async Task ReconnectAsync()
    {
        try
        {
            await Shell.Session.ReconnectAsync();
        }
        finally
        {
            Shell.Post(ShowState);
            Shell.Post(Shell.RefreshStatus);
        }
    }

    private async Task TestAsync()
    {
        string text = await Shell.OnUiAsync(() => _rounds.Text);
        if (!int.TryParse(text.Trim(), out int rounds) || rounds < 1 || rounds > 1000)
        {
            await Shell.ErrorAsync("Reads per size: a number from 1 to 1000.");
            return;
        }
        Shell.Post(() =>
        {
            _rows.Clear();
            _verdict.Text = "Testing...";
            Ui.Color(_verdict, null);
            _advice.Text = "";
        });

        LinkTestResult result;
        try
        {
            result = await Shell.Session.RunLinkTestAsync(rounds);
        }
        catch (Exception ex)
        {
            Shell.Post(() =>
            {
                _verdict.Text = $"FAIL — logger not found ({ex.Message})";
                Ui.Color(_verdict, ColorName16.BrightRed);
                _advice.Text = "Check the cable and that the logger is plugged in. If it is connected\n"
                             + "through a dock or hub, replug the dock: it can stop passing the logger on.";
            });
            return;
        }
        finally
        {
            // The test had the link to itself; connect again for the other screens.
            try { await Shell.Session.ReconnectAsync(); } catch { /* shown by ShowState */ }
            Shell.Post(ShowState);
        }

        Shell.Post(() => ShowResult(result));
        Shell.Post(Shell.RefreshStatus);
    }

    private void ShowResult(LinkTestResult result)
    {
        _rows.Clear();
        foreach (var step in result.Steps)
        {
            string label = $"{step.Registers} register{(step.Registers == 1 ? "" : "s")} ({step.ExpectedBytes} bytes)";
            string details;
            if (step.Ok == step.Attempts.Count)
            {
                details = $"avg {step.Attempts.Average(a => a.Elapsed.TotalMilliseconds):0} ms";
            }
            else
            {
                var parts = new List<string>();
                var partial = step.Attempts.Where(a => a.Outcome == ExchangeOutcome.Incomplete).ToList();
                if (step.NoReply > 0) parts.Add($"{step.NoReply} no reply");
                if (partial.Count > 0)
                    parts.Add($"{partial.Count} incomplete (got {partial.Min(a => a.BytesReceived)}–{partial.Max(a => a.BytesReceived)} of {step.ExpectedBytes} bytes)");
                details = string.Join(", ", parts);
            }
            _rows.Add($"{label,-24} {step.Ok,3}/{step.Attempts.Count,-3} ok   {details}");
        }

        (string verdict, string advice) = result.Verdict switch
        {
            LinkVerdict.Ok => ("OK — communication works.", ""),
            LinkVerdict.NoReply => ("FAIL — the logger does not answer.",
                "Unplug and replug the logger (and the dock or hub, if any). If another\n"
                + "program (the vendor app, a browser using WebHID) has it open, close it."),
            LinkVerdict.LosesBytes => ("FAIL — longer replies lose bytes.",
                "On Apple Silicon Macs this happens when the logger is plugged in directly\n"
                + "or through a plain USB-C adapter. Connect it through a USB hub instead."),
            _ => ("FAIL — some reads failed.",
                "Try another port or cable, or connect through a USB hub, then run the test again."),
        };
        _verdict.Text = verdict;
        Ui.Color(_verdict, result.Verdict == LinkVerdict.Ok ? ColorName16.BrightGreen : ColorName16.BrightRed);
        _advice.Text = advice;
    }
}
