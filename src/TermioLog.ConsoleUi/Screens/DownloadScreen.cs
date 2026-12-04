using System.Collections.ObjectModel;
using System.Globalization;
using System.IO.Abstractions;
using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Application.Export;
using TermioLog.Hal.Model;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// The vendor app's "Logi" tab: download the stored samples with a progress bar, look through
/// them, save them as CSV.
/// </summary>
internal sealed class DownloadScreen : Screen
{
    private readonly Label _stored, _progressText, _summary;
    private readonly ProgressBar _progress;
    private readonly TextField _path;
    private readonly ObservableCollection<string> _rows = [];
    private readonly ListView _preview;
    private readonly Button _save;
    private bool _downloading;

    public DownloadScreen(Shell shell) : base(shell)
    {
        var f = new Ui.Form(this);
        _stored = f.Add("Stored", Ui.Value());
        f.Gap();
        f.Line(ButtonRow(ActionButton("_Download", DownloadAsync)));
        _progress = f.Add("Progress", new ProgressBar { Width = Dim.Fill(14), Height = 1 });
        _progressText = new Label { X = Pos.Right(_progress) + 1, Width = 13 };
        _progress.SuperView!.Add(_progressText);
        _summary = f.Add("Downloaded", Ui.Value());
        f.Gap();
        _path = f.Add("Save to", new TextField { Width = Dim.Fill(14) });
        var browse = new Button { Text = "_Browse...", X = Pos.Right(_path) + 1, Y = 0, ShadowStyle = ShadowStyles.None };
        browse.Accepting += (_, e) =>
        {
            e.Handled = true;
            Shell.Post(Browse);   // a modal run from inside the button's event does not show
        };
        _path.SuperView!.Add(browse);
        _save = ActionButton("_Save CSV", SaveAsync);
        _save.Enabled = false;
        f.Line(ButtonRow(_save, ActionButton("C_hart", () =>
        {
            Shell.Post(() => Shell.Navigate(typeof(ChartScreen)));
            return Task.CompletedTask;
        })));
        f.Gap();
        f.Line(new Label { Text = "    #  Time                  Temperature  Humidity" });
        _preview = new ListView { X = 0, Y = f.Row, Width = Dim.Fill(), Height = Dim.Fill() };
        _preview.SetSource(_rows);
        Add(_preview);
    }

    public override string ScreenName => "Download";

    public override async Task LoadAsync()
    {
        var (stored, config, info) = await Shell.Session.RunAsync(async (d, ct) =>
            (await d.ReadStoredSampleCountAsync(ct), await d.ReadLoggingConfigAsync(ct), d.Info));
        Shell.Post(() =>
        {
            _stored.Text = $"{Ui.Plural(stored, "sample")}, one every {config.Interval}"
                           + (stored > 0 && config.ScheduledStart is { } start ? $", from {start:yyyy-MM-dd HH:mm}" : "");
            if (string.IsNullOrWhiteSpace(_path.Text))
            {
                _serial = info.SerialNumber;
                _path.Text = Path.Combine(Environment.CurrentDirectory, DefaultFileName());
            }
        });
    }

    private async Task DownloadAsync()
    {
        if (_downloading) return;
        _downloading = true;
        try
        {
            Shell.Post(() =>
            {
                _save.Enabled = false;
                _progress.Fraction = 0;
                _progressText.Text = "starting...";
                _rows.Clear();
            });
            var samples = new List<Sample>();
            var progress = new InlineProgress(p => Shell.Post(() =>
            {
                _progress.Fraction = p.Total > 0 ? (float)p.Read / p.Total : 1;
                _progressText.Text = $"{p.Read}/{p.Total}";
            }));
            var download = await Shell.Session.RunAsync(async (d, ct) =>
            {
                await foreach (var s in d.DownloadAsync(progress, ct))
                    samples.Add(s);
                var config = await d.ReadLoggingConfigAsync(ct);
                var info = d.Info;
                // Start = first sample's timestamp, as in the CLI.
                var meta = new ExportMetadata(info.Name, info.SerialNumber, info.FirmwareVersion,
                    samples.Count > 0 ? samples[0].Timestamp : null, config.Interval, info.HasHumidity);
                return new Downloaded(samples, meta, await d.ReadThresholdsAsync(ct));
            });
            Shell.Post(() =>
            {
                Shell.LastDownload = download;
                ShowSamples(samples);
            });
        }
        finally
        {
            _downloading = false;
        }
    }

    private void ShowSamples(List<Sample> samples)
    {
        _progress.Fraction = 1;
        _progressText.Text = $"{samples.Count}/{samples.Count}";
        if (samples.Count == 0)
        {
            _summary.Text = "no samples stored";
            Ui.Color(_summary, ColorName16.BrightYellow);
        }
        else
        {
            _summary.Text = $"{Ui.Plural(samples.Count, "sample")}, {samples[0].Timestamp:yyyy-MM-dd HH:mm} .. {samples[^1].Timestamp:yyyy-MM-dd HH:mm}, "
                            + $"{samples.Min(s => s.Temperature):0.0} .. {samples.Max(s => s.Temperature):0.0} °C";
            Ui.Color(_summary, ColorName16.BrightGreen);
        }
        _rows.Clear();
        foreach (var s in samples)
            _rows.Add($"{s.Index,5}  {s.Timestamp:yyyy-MM-dd HH:mm:ss}  {s.Temperature,9:0.0} °C"
                      + (s.Humidity is { } h ? $"  {h,6:0.0} %" : ""));
        _save.Enabled = samples.Count > 0;
    }

    /// <summary>Pick the CSV file in a save dialog; the path field gets the result.</summary>
    private void Browse()
    {
        string current = ExpandHome(_path.Text.Trim());
        using var dialog = new SaveDialog
        {
            Title = "Save samples as CSV",
            AllowedTypes = [new AllowedType("CSV file", ".csv")],
            Path = string.IsNullOrEmpty(current) ? Environment.CurrentDirectory : current,
        };
        // The default places tree lists Desktop, Documents, volumes... at open; macOS can block
        // that (privacy prompt, sleeping network volume) and the dialog never shows. Offer only
        // folders that are safe to list.
        var fs = new FileSystem();
        dialog.Style.TreeRootGetter = () =>
        {
            var roots = new Dictionary<IDirectoryInfo, string>();
            void Root(string? dir, string name)
            {
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir) || roots.Keys.Any(k => k.FullName == dir)) return;
                roots[fs.DirectoryInfo.New(dir)] = name;
            }
            Root(Path.GetDirectoryName(current), "Save folder");
            Root(Environment.CurrentDirectory, "Current folder");
            Root(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Home");
            return roots;
        };
        Shell.App.Run(dialog);
        if (dialog.Canceled || string.IsNullOrWhiteSpace(dialog.FileName)) return;
        string chosen = ExpandHome(dialog.FileName.Trim());
        // A bare name typed over the path: put it in the folder the dialog opened in. The field
        // shows the full result, so the user sees where Save CSV will write.
        if (!Path.IsPathRooted(chosen))
            chosen = Path.Combine(Path.GetDirectoryName(current) is { Length: > 0 } dir ? dir : Environment.CurrentDirectory, chosen);
        // A folder (opened, then Save without a name): keep the suggested file name in it.
        if (Directory.Exists(chosen))
            chosen = Path.Combine(chosen, Path.GetFileName(current) is { Length: > 0 } name ? name : DefaultFileName());
        if (!chosen.EndsWith(".csv", StringComparison.OrdinalIgnoreCase)) chosen += ".csv";
        _path.Text = chosen;
    }

    private string? _serial;

    private string DefaultFileName() =>
        $"termiolog-{(string.IsNullOrWhiteSpace(_serial) ? "logger" : _serial)}-{DateTime.Now:yyyyMMdd-HHmm}.csv";

    private static string ExpandHome(string path) =>
        path.StartsWith('~') ? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) + path[1..] : path;

    private async Task SaveAsync()
    {
        if (await Shell.OnUiAsync(() => Shell.LastDownload) is not { Samples: { Count: > 0 } samples, Meta: var meta }) return;
        var file = new FileInfo(ExpandHome((await Shell.OnUiAsync(() => _path.Text)).Trim()));
        if (file.Exists && await Shell.AskAsync("Replace file?", $"{file.FullName} exists. Replace it?", "Replace", "Cancel") != 0)
            return;

        file.Directory?.Create();
        await using (var stream = file.Create())
            await new CsvSampleExporter().ExportAsync(meta, samples, stream);
        await Shell.InfoAsync("Saved", $"Wrote {Ui.Plural(samples.Count, "sample")} to\n{file.FullName}");
    }

    /// <summary>Reports on the caller's thread (no reordering, unlike <see cref="Progress{T}"/>).</summary>
    private sealed class InlineProgress(Action<DownloadProgress> report) : IProgress<DownloadProgress>
    {
        public void Report(DownloadProgress value) => report(value);
    }
}
