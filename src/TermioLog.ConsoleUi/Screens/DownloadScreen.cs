using System.Collections.ObjectModel;
using System.Globalization;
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
        _path = f.Add("Save to", new TextField { Width = Dim.Fill() });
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
                string id = string.IsNullOrWhiteSpace(info.SerialNumber) ? "logger" : info.SerialNumber;
                _path.Text = Path.Combine(Environment.CurrentDirectory, $"termiolog-{id}-{DateTime.Now:yyyyMMdd-HHmm}.csv");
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

    private async Task SaveAsync()
    {
        if (await Shell.OnUiAsync(() => Shell.LastDownload) is not { Samples: { Count: > 0 } samples, Meta: var meta }) return;
        string raw = (await Shell.OnUiAsync(() => _path.Text)).Trim();
        if (raw.StartsWith('~'))
            raw = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) + raw[1..];
        var file = new FileInfo(raw);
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
