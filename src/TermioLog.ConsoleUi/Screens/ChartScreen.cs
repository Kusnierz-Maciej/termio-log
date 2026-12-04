using System.Drawing;
using System.Text;
using Terminal.Gui.App;
using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Application.Export;
using TermioLog.Hal.Model;
using Attribute = Terminal.Gui.Drawing.Attribute;
using Color = Terminal.Gui.Drawing.Color;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// The vendor app's "Pokaż wykres": the temperature of the last download over time, scaled to the
/// pane, with the alarm thresholds as lines. Samples are averaged per column, so a full memory
/// (32,000 samples) draws as fast as a few. Open CSV... charts a saved file instead (no alarm
/// lines: the file has none); a newer download, or Last download, goes back to the logger's data.
/// </summary>
internal sealed class ChartScreen : Screen
{
    private const int MarginLeft = 7, MarginBottom = 2;

    private readonly Label _info, _legend;
    private readonly GraphView _graph;
    private readonly View _empty;
    private readonly Button _lastDownload;
    private Downloaded? _shown;

    /// <summary>A CSV file being shown, and the download that was current when it was opened.</summary>
    private Downloaded? _opened;
    private Downloaded? _openedOver;
    private string? _folder;

    public ChartScreen(Shell shell) : base(shell)
    {
        _info = new Label { X = 0, Y = 0, Width = Dim.Fill() };
        var open = new Button { Text = "_Open CSV..." };
        open.Accepting += (_, e) =>
        {
            e.Handled = true;
            Shell.Post(Open);   // a modal run from inside the button's event does not show
        };
        _lastDownload = new Button { Text = "_Last download", Enabled = false };
        _lastDownload.Accepting += (_, e) =>
        {
            e.Handled = true;
            _opened = null;
            Show();
        };
        var buttons = ButtonRow(open, _lastDownload);
        buttons.Y = 1;
        _graph = new GraphView
        {
            X = 0, Y = 2, Width = Dim.Fill(), Height = Dim.Fill(1),
            MarginLeft = MarginLeft, MarginBottom = MarginBottom,
        };
        _legend = new Label { X = 0, Y = Pos.AnchorEnd(1), Width = Dim.Fill() };
        _graph.ViewportChanged += (_, _) => Fit();

        _empty = new View { X = 0, Y = 2, Width = Dim.Fill(), Height = Dim.Auto(), CanFocus = true };
        var go = ActionButton("Go to _Download", () =>
        {
            Shell.Post(() => Shell.Navigate(typeof(DownloadScreen)));
            return Task.CompletedTask;
        });
        _empty.Add(ButtonRow(go));

        Add(_info, buttons, _graph, _legend, _empty);
    }

    public override string ScreenName => "Chart";

    public override void OnShown() => Show();

    /// <summary>Nothing to read from the logger: the chart draws the last download.</summary>
    public override Task LoadAsync()
    {
        Shell.Post(Show);
        return Task.CompletedTask;
    }

    private void Show()
    {
        // A download made after the file was opened is newer data: show that.
        if (_opened is not null && !ReferenceEquals(Shell.LastDownload, _openedOver))
            _opened = null;
        _lastDownload.Enabled = _opened is not null;

        var download = _opened ?? Shell.LastDownload;
        bool has = download is { Samples.Count: > 0 };
        _graph.Visible = has;
        _legend.Visible = has;
        _empty.Visible = !has;
        if (!has)
        {
            _info.Text = download is null
                ? "No samples yet: download them on the Download screen, or open a saved CSV."
                : download.File is { } f ? $"{Path.GetFileName(f)} has no samples." : "The last download had no samples.";
            Ui.Color(_info, null);
            _shown = null;
            return;
        }

        var samples = download!.Samples;
        var t = download.Thresholds;
        float min = samples.Min(s => s.Temperature), max = samples.Max(s => s.Temperature);
        string source = download.File is { } file ? Path.GetFileName(file) : "Last download";
        _info.Text = $"{source}: {Ui.Plural(samples.Count, "sample")}, {samples[0].Timestamp:yyyy-MM-dd HH:mm} .. {samples[^1].Timestamp:yyyy-MM-dd HH:mm}, "
                     + $"{min:0.0} .. {max:0.0} °C";
        Ui.Color(_info, t is { } limits && (max > limits.TempMax || min < limits.TempMin) ? ColorName16.BrightYellow : null);
        _shown = download;
        Fit();
    }

    /// <summary>Scale graph space to the pane: x = minutes since the first sample, y = °C.</summary>
    private void Fit()
    {
        if (_shown is not { } d || !_graph.Visible) return;
        int width = _graph.Viewport.Width - MarginLeft, height = _graph.Viewport.Height - MarginBottom;
        if (width < 4 || height < 3) return;

        var samples = d.Samples;
        var t0 = samples[0].Timestamp;
        float span = Math.Max(1f, (float)(samples[^1].Timestamp - t0).TotalMinutes);
        float lo = samples.Min(s => s.Temperature), hi = samples.Max(s => s.Temperature);

        // Show a threshold only when it is near the data; -99 or 200 would flatten the line.
        bool hasLimits = d.Thresholds.HasValue;
        var t = d.Thresholds.GetValueOrDefault();
        float margin = Math.Max(2f, (hi - lo) / 2);
        bool showMax = hasLimits && t.TempMax <= hi + margin && t.TempMax >= lo - margin;
        bool showMin = hasLimits && t.TempMin >= lo - margin && t.TempMin <= hi + margin;
        if (showMax) { lo = Math.Min(lo, t.TempMax); hi = Math.Max(hi, t.TempMax); }
        if (showMin) { lo = Math.Min(lo, t.TempMin); hi = Math.Max(hi, t.TempMin); }
        float pad = Math.Max(0.5f, (hi - lo) * 0.05f);
        lo -= pad;
        hi += pad;

        _graph.CellSize = new PointF(span / (width - 1), (hi - lo) / (height - 1));
        _graph.ScrollOffset = new PointF(0, lo);

        string timeFormat = span > 2 * 24 * 60 ? "MM-dd HH:mm" : "HH:mm";
        _graph.AxisX.Increment = span / Math.Max(1, width / (timeFormat.Length + 3));
        _graph.AxisX.ShowLabelsEvery = 1;
        _graph.AxisX.LabelGetter = v => t0.AddMinutes(v.Value).ToString(timeFormat);
        _graph.AxisX.Text = "";
        _graph.AxisY.Increment = (hi - lo) / Math.Max(1, height / 2);
        _graph.AxisY.ShowLabelsEvery = 1;
        _graph.AxisY.LabelGetter = v => v.Value.ToString("0.0");
        _graph.AxisY.Text = "°C";

        var background = _graph.GetScheme().Normal.Background;
        _graph.Annotations.Clear();
        if (showMax) _graph.Annotations.Add(Line(0, span, t.TempMax, ColorName16.BrightRed, background));
        if (showMin) _graph.Annotations.Add(Line(0, span, t.TempMin, ColorName16.BrightBlue, background));

        // One averaged point per column.
        var points = new List<PointF>();
        float perColumn = span / (width - 1);
        foreach (var bucket in samples.GroupBy(s => (int)((s.Timestamp - t0).TotalMinutes / perColumn)))
            points.Add(new PointF(bucket.Key * perColumn, bucket.Average(s => s.Temperature)));
        if (points.Count == 1) points.Add(new PointF(span, points[0].Y));
        _graph.Annotations.Add(new PathAnnotation
        {
            Points = points,
            LineRune = new Rune('•'),
            LineColor = new Attribute(new Color(ColorName16.BrightGreen), background),
        });

        _legend.Text = "• temperature"
                       + (!hasLimits ? "   (no alarm limits: a CSV file does not record them)"
                           : (showMax ? $"   ─ upper alarm {t.TempMax:0.0}" : "")
                             + (showMin ? $"   ─ lower alarm {t.TempMin:0.0}" : "")
                             + (!showMax || !showMin ? $"   (alarms {t.TempMin:0.0} .. {t.TempMax:0.0} °C; far ones not drawn)" : ""));
        _graph.SetNeedsDraw();
    }

    /// <summary>Pick a CSV file, read it off the UI thread, then chart it.</summary>
    private void Open()
    {
        using var dialog = new OpenDialog
        {
            Title = "Open a saved CSV",
            OpenMode = OpenMode.File,
            AllowsMultipleSelection = false,
            AllowedTypes = [new AllowedType("CSV file", ".csv")],
            Path = (_folder ?? Environment.CurrentDirectory) + Path.DirectorySeparatorChar,
        };
        Ui.SafePlaces(dialog, _folder);
        Shell.App.Run(dialog);
        if (dialog.Canceled) return;
        string? chosen = dialog.FilePaths.FirstOrDefault() ?? dialog.Path;
        if (string.IsNullOrWhiteSpace(chosen)) return;
        string path = Path.GetFullPath(Ui.ExpandHome(chosen.Trim()));
        _folder = Path.GetDirectoryName(path);

        Shell.Run(async () =>
        {
            CsvSampleReader.Result read;
            try
            {
                await using var stream = File.OpenRead(path);
                read = await CsvSampleReader.ReadAsync(stream);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or FormatException)
            {
                await Shell.ErrorAsync($"Cannot chart {Path.GetFileName(path)}:\n{ex.Message}");
                return;
            }
            Shell.Post(() =>
            {
                _opened = new Downloaded(read.Samples, read.Metadata, null, path);
                _openedOver = Shell.LastDownload;
                Show();
            });
        });
    }

    private static PathAnnotation Line(float x0, float x1, float y, ColorName16 color, Color background) => new()
    {
        Points = [new PointF(x0, y), new PointF(x1, y)],
        LineRune = new Rune('─'),
        LineColor = new Attribute(new Color(color), background),
        BeforeSeries = true,
    };
}
