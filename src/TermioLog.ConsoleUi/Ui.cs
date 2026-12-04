using System.Globalization;
using System.IO.Abstractions;
using Terminal.Gui.Drawing;
using Terminal.Gui.ViewBase;
using Terminal.Gui.Views;
using TermioLog.Hal.Model;
using Attribute = Terminal.Gui.Drawing.Attribute;

namespace TermioLog.ConsoleUi;

/// <summary>Small helpers shared by the screens: colours, formatting and form layout.</summary>
internal static class Ui
{
    public const string DateTimeFormat = "yyyy-MM-dd HH:mm:ss";

    /// <summary>
    /// Culture for date/time views: ISO dates and a 24-hour clock whatever the computer's region
    /// (Terminal.Gui's editors and calendar otherwise follow it, e.g. 12/05/2026 09:30 AM).
    /// </summary>
    public static readonly CultureInfo DateCulture = MakeDateCulture();

    private static CultureInfo MakeDateCulture()
    {
        var culture = (CultureInfo)CultureInfo.InvariantCulture.Clone();
        culture.DateTimeFormat.ShortDatePattern = "yyyy-MM-dd";
        culture.DateTimeFormat.DateSeparator = "-";   // the date field skips it while typing
        culture.DateTimeFormat.LongTimePattern = "HH:mm:ss";
        culture.DateTimeFormat.ShortTimePattern = "HH:mm";
        return culture;
    }

    /// <summary>Column where values start in a form (after the labels).</summary>
    public const int ValueColumn = 16;

    /// <summary>
    /// Colour a view's text, keeping the background of the theme. Null goes back to the theme's colour.
    /// </summary>
    public static void Color(View view, ColorName16? color)
    {
        if (color is null)
        {
            view.SetScheme(null);
            return;
        }
        var baseScheme = view.SuperView?.GetScheme() ?? view.GetScheme();
        var normal = baseScheme.Normal;
        view.SetScheme(new Scheme(baseScheme)
        {
            Normal = new Attribute(new Color(color.Value), normal.Background, normal.Style),
        });
    }

    /// <summary>Red above the upper alarm, blue below the lower, green in range.</summary>
    public static ColorName16 TemperatureColor(float value, Thresholds? t) =>
        t is not { } th ? ColorName16.White
        : value > th.TempMax ? ColorName16.BrightRed
        : value < th.TempMin ? ColorName16.BrightBlue
        : ColorName16.BrightGreen;

    public static ColorName16 BatteryColor(int percent) =>
        percent < 20 ? ColorName16.BrightRed : percent < 50 ? ColorName16.BrightYellow : ColorName16.BrightGreen;

    public static string Alarms(LiveReading r) => (r.WentAboveMax, r.WentBelowMin) switch
    {
        (true, true) => "↑ above max and ↓ below min",
        (true, false) => "↑ above max",
        (false, true) => "↓ below min",
        _ => "none",
    };

    public static string Mode(StartMode mode) => mode switch
    {
        StartMode.Button => "Button",
        StartMode.FromComputer => "From computer",
        StartMode.Scheduled => "Scheduled",
        _ => mode.ToString(),
    };

    public static string Duration(TimeSpan ts) =>
        ts.TotalDays >= 1 ? $"{(int)ts.TotalDays} d {ts.Hours} h"
        : ts.TotalHours >= 1 ? $"{(int)ts.TotalHours} h {ts.Minutes} min"
        : ts.TotalMinutes >= 1 ? $"{(int)ts.TotalMinutes} min {ts.Seconds} s"
        : $"{(int)ts.TotalSeconds} s";

    /// <summary>A number typed by the user: dot or comma decimal; empty is null.</summary>
    public static bool TryParseNumber(string? text, out float? value)
    {
        value = null;
        text = text?.Trim().Replace(',', '.');
        if (string.IsNullOrEmpty(text)) return true;
        if (!float.TryParse(text, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float v))
            return false;
        value = v;
        return true;
    }

    public static string Number(float? value) =>
        value is { } v ? v.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) : "";

    public static string Plural(int n, string word) => $"{n} {word}{(n == 1 ? "" : "s")}";

    /// <summary>
    /// Builds a form top to bottom: a dim label on the left, the value view at
    /// <see cref="ValueColumn"/>. Returns the row the next view goes on.
    /// </summary>
    public sealed class Form(View host, int top = 0)
    {
        public int Row { get; private set; } = top;

        /// <summary>
        /// A labelled row. The label and value share a row view (<c>value.SuperView</c>), so hiding
        /// that hides both.
        /// </summary>
        public T Add<T>(string label, T value, int height = 1) where T : View
        {
            var row = new View { X = 0, Y = Row, Width = Dim.Fill(), Height = height };
            var l = new Label { Text = label, X = 0, Y = 0 };
            value.X = ValueColumn;
            value.Y = 0;
            row.Add(l, value);
            // v2 only focuses a view whose containers can focus too.
            row.CanFocus = value.CanFocus;
            host.Add(row);
            Color(l, ColorName16.Gray);
            Row += height;
            return value;
        }

        /// <summary>A view spanning the whole width (heading, note, button row).</summary>
        public T Line<T>(T view, int height = 1) where T : View
        {
            view.X = 0;
            view.Y = Row;
            host.Add(view);
            Row += height;
            return view;
        }

        public void Gap(int rows = 1) => Row += rows;
    }

    public static Label Value(string text = "-") => new() { Text = text, Width = Dim.Fill() };

    /// <summary>
    /// Limit a file dialog's places tree to folders that are safe to list. The default tree lists
    /// Desktop, Documents, volumes... when the dialog opens; macOS can block that (privacy prompt,
    /// sleeping network volume) and the dialog never shows.
    /// </summary>
    public static void SafePlaces(FileDialog dialog, string? near)
    {
        var fs = new FileSystem();
        dialog.Style.TreeRootGetter = () =>
        {
            var roots = new Dictionary<IDirectoryInfo, string>();
            void Root(string? dir, string name)
            {
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir) || roots.Keys.Any(k => k.FullName == dir)) return;
                roots[fs.DirectoryInfo.New(dir)] = name;
            }
            Root(near, "File folder");
            Root(Environment.CurrentDirectory, "Current folder");
            Root(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Home");
            return roots;
        };
    }

    /// <summary>A leading ~ means the home folder, as in a shell.</summary>
    public static string ExpandHome(string path) =>
        path.StartsWith('~') ? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) + path[1..] : path;
}
