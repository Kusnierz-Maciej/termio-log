using Spectre.Console;

namespace TermioLog.Console;

/// <summary>
/// Shared Spectre.Console output: colours, key/value grids and confirmation prompts. Spectre drops
/// colours and animation by itself when output is redirected, so scripts still get plain text.
/// Single-value reads (<c>clock get</c>, <c>name get</c>, <c>interval get</c>) stay plain
/// <see cref="System.Console.WriteLine(string)"/> on purpose: they are meant for scripts.
/// </summary>
internal static class Ui
{
    public static IAnsiConsole Out => AnsiConsole.Console;

    /// <summary>Errors go to stderr, so a redirected stdout stays clean.</summary>
    public static readonly IAnsiConsole Err = AnsiConsole.Create(new AnsiConsoleSettings
    {
        Out = new AnsiConsoleOutput(System.Console.Error),
    });

    /// <summary>Whether progress bars, spinners and live views can animate.</summary>
    public static bool Interactive => Out.Profile.Capabilities.Interactive;

    public static void Success(string text) => Out.MarkupLine($"[green]{Markup.Escape(text)}[/]");
    public static void Warn(string text) => Out.MarkupLine($"[yellow]{Markup.Escape(text)}[/]");
    public static void Error(string text) => Err.MarkupLine($"[red]Error:[/] {Markup.Escape(text)}");

    /// <summary>A borderless two-column grid: dim labels, values as given (already markup).</summary>
    public static void KeyValues(params (string Key, string ValueMarkup)[] rows)
    {
        var grid = new Grid().AddColumn(new GridColumn().PadRight(2)).AddColumn();
        foreach (var (key, value) in rows)
            grid.AddRow(new Markup($"[grey]{Markup.Escape(key)}[/]"), new Markup(value));
        Out.Write(grid);
    }

    /// <summary>Plain text as markup-safe value for <see cref="KeyValues"/>.</summary>
    public static string V(object? value) => Markup.Escape(value?.ToString() ?? "-");

    /// <summary>
    /// Ask a yes/no question, default No. <paramref name="yes"/> (the <c>--yes</c> option) skips it.
    /// Without a terminal to ask on, refuses instead of guessing.
    /// </summary>
    public static bool Confirm(string question, bool yes)
    {
        if (yes) return true;
        if (System.Console.IsInputRedirected || !Interactive)
            throw new InvalidOperationException("No terminal to confirm on; pass --yes to go ahead.");
        return Out.Confirm(Markup.Escape(question), defaultValue: false);
    }

    /// <summary>The <c>--yes</c> / <c>-y</c> option for commands that ask before acting.</summary>
    public static System.CommandLine.Option<bool> YesOption() =>
        new("--yes", "-y") { Description = "Don't ask for confirmation." };
}
