using System.Reflection;
using Terminal.Gui.App;
using TguiApplication = Terminal.Gui.App.Application;

namespace TermioLog.ConsoleUi;

internal static class Program
{
    private static async Task<int> Main(string[] args)
    {
        if (args.Contains("--help") || args.Contains("-h"))
        {
            System.Console.WriteLine("""
                termiolog-tui — interactive terminal app for the Termoprodukt Logger.

                Usage: termiolog-tui [--device <name>]

                  --device <name>  HID product name of the logger (default: Logger).
                  --version        Show the version.
                """);
            return 0;
        }
        if (args.Contains("--version"))
        {
            System.Console.WriteLine(typeof(Program).Assembly
                .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "unknown");
            return 0;
        }

        // --mock is not in --help, as in the CLI: a simulated logger for trying the app out.
        bool mock = args.Contains("--mock");
        int at = Array.IndexOf(args, "--device");
        string product = at >= 0 && at + 1 < args.Length ? args[at + 1] : "Logger";

        await using var session = new DeviceSession(mock, product);
        using IApplication app = TguiApplication.Create().Init();
        var shell = new Shell(app, session);
        using var window = new MainWindow(shell);
        app.Run(window);
        return 0;
    }
}
