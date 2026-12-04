using System.Drawing;
using System.Text;
using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Hal.Model;
using Attribute = Terminal.Gui.Drawing.Attribute;
using Color = Terminal.Gui.Drawing.Color;

namespace TermioLog.ConsoleUi.Screens;

/// <summary>
/// The vendor app's "Pokaż wykres": the temperature of the last download over time, scaled to the
/// pane, with the alarm thresholds as lines. Samples are averaged per column, so a full memory
/// (32,000 samples) draws as fast as a few.
/// </summary>
internal sealed class ChartScreen : Screen
{
    private const int MarginLeft = 7, MarginBottom = 2;

    private readonly Label _info, _legend;
    private readonly GraphView _graph;
    private readonly View _empty;
    private Downloaded? _shown;

    public ChartScreen(Shell shell) : base(shell)
    {
        _info = new Label { X = 0, Y = 0, Width = Dim.Fill() };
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

        Add(_info, _graph, _legend, _empty);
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
        var download = Shell.LastDownload;
        bool has = download is { Samples.Count: > 0 };
        _graph.Visible = has;
        _legend.Visible = has;
        _empty.Visible = !has;
        if (!has)
        {
            _info.Text = download is null
                ? "No samples yet: download them on the Download screen, then come back."
                : "The last download had no samples.";
            Ui.Color(_info, null);
            _shown = null;
            return;
        }

        var samples = download!.Samples;
        var t = download.Thresholds;
        float min = samples.Min(s => s.Temperature), max = samples.Max(s => s.Temperature);
        _info.Text = $"{Ui.Plural(samples.Count, "sample")}, {samples[0].Timestamp:yyyy-MM-dd HH:mm} .. {samples[^1].Timestamp:yyyy-MM-dd HH:mm}, "
                     + $"{min:0.0} .. {max:0.0} °C";
        Ui.Color(_info, max > t.TempMax || min < t.TempMin ? ColorName16.BrightYellow : null);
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
        float margin = Math.Max(2f, (hi - lo) / 2);
        bool showMax = d.Thresholds.TempMax <= hi + margin && d.Thresholds.TempMax >= lo - margin;
        bool showMin = d.Thresholds.TempMin >= lo - margin && d.Thresholds.TempMin <= hi + margin;
        if (showMax) { lo = Math.Min(lo, d.Thresholds.TempMax); hi = Math.Max(hi, d.Thresholds.TempMax); }
        if (showMin) { lo = Math.Min(lo, d.Thresholds.TempMin); hi = Math.Max(hi, d.Thresholds.TempMin); }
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
        if (showMax) _graph.Annotations.Add(Line(0, span, d.Thresholds.TempMax, ColorName16.BrightRed, background));
        if (showMin) _graph.Annotations.Add(Line(0, span, d.Thresholds.TempMin, ColorName16.BrightBlue, background));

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
                       + (showMax ? $"   ─ upper alarm {d.Thresholds.TempMax:0.0}" : "")
                       + (showMin ? $"   ─ lower alarm {d.Thresholds.TempMin:0.0}" : "")
                       + (!showMax || !showMin ? $"   (alarms {d.Thresholds.TempMin:0.0} .. {d.Thresholds.TempMax:0.0} °C; far ones not drawn)" : "");
        _graph.SetNeedsDraw();
    }

    private static PathAnnotation Line(float x0, float x1, float y, ColorName16 color, Color background) => new()
    {
        Points = [new PointF(x0, y), new PointF(x1, y)],
        LineRune = new Rune('─'),
        LineColor = new Attribute(new Color(color), background),
        BeforeSeries = true,
    };
}
